import express from 'express';
import { z } from 'zod';

import type {
  ConversationSearchGroupRequest,
  ConversationSearchHit,
  ConversationSearchRequest,
  ConversationSearchRootsRequest,
  MessageSearchHit,
  SearchPage,
  SessionMessageSearchRequest,
} from '@pialo/contracts';
import { SEARCH_QUERY_MAX_CODE_POINTS } from '@pialo/contracts';

import type { Application, Response } from '../shared/http-contracts.js';
import {
  SearchCursorExpiredError,
  SearchTargetUnavailableError,
  SearchUnavailableError,
  createSessionSearchIndex,
} from './index.js';

const parseJsonBody = express.json({ limit: '256kb' });
const SESSION_PAGE_MAX = 200;
const SEARCH_PAGE_MAX = 100;

const querySchema = z.string().trim().refine(
  (value) => Array.from(value).length <= SEARCH_QUERY_MAX_CODE_POINTS,
  { message: `query must be at most ${SEARCH_QUERY_MAX_CODE_POINTS} code points` },
);
const scopeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('all') }),
  z.object({ kind: z.literal('project'), projectId: z.string().min(1).max(256) }),
  z.object({ kind: z.literal('other') }),
]);
const roleSchema = z.enum(['any', 'user', 'assistant']);
const cursorSchema = z.string().min(1).max(4096);
const limitSchema = (max: number) => z.number().int().min(1).max(max);

const rootsSchema = z.object({
  mode: z.literal('roots'),
  query: querySchema,
  scope: scopeSchema,
  lifecycle: z.enum(['active', 'archived']),
  role: roleSchema.default('any'),
  cursor: cursorSchema.optional(),
  limit: limitSchema(SEARCH_PAGE_MAX).optional(),
}).strict();

const groupSchema = z.object({
  mode: z.literal('group-messages'),
  query: querySchema,
  scope: scopeSchema,
  lifecycle: z.enum(['active', 'archived']),
  role: roleSchema.default('any'),
  rootSessionId: z.string().min(1).max(256),
  group: z.enum(['parent', 'children']),
  cursor: cursorSchema.optional(),
  limit: limitSchema(SEARCH_PAGE_MAX).optional(),
}).strict();

const conversationsSchema = z.discriminatedUnion('mode', [rootsSchema, groupSchema]);
const sessionMessagesSchema = z.object({
  query: querySchema,
  directory: z.string().min(1).max(4096).optional(),
  role: roleSchema.default('any'),
  cursor: cursorSchema.optional(),
  limit: limitSchema(SESSION_PAGE_MAX).optional(),
}).strict();
const sessionIdSchema = z.string().min(1).max(256);

type ParsedConversations = z.infer<typeof conversationsSchema>;
type ParsedSessionMessages = z.infer<typeof sessionMessagesSchema>;

function conversationRequestOf(value: ParsedConversations): ConversationSearchRequest {
  if (value.mode === 'roots') {
    const request: ConversationSearchRootsRequest = {
      mode: 'roots',
      query: value.query,
      scope: value.scope,
      lifecycle: value.lifecycle,
      role: value.role,
    };
    if (value.cursor !== undefined) request.cursor = value.cursor;
    if (value.limit !== undefined) request.limit = value.limit;
    return request;
  }
  const request: ConversationSearchGroupRequest = {
    mode: 'group-messages',
    query: value.query,
    scope: value.scope,
    lifecycle: value.lifecycle,
    role: value.role,
    rootSessionId: value.rootSessionId,
    group: value.group,
  };
  if (value.cursor !== undefined) request.cursor = value.cursor;
  if (value.limit !== undefined) request.limit = value.limit;
  return request;
}

function sessionRequestOf(value: ParsedSessionMessages): SessionMessageSearchRequest {
  const request: SessionMessageSearchRequest = {
    query: value.query,
    role: value.role,
  };
  if (value.directory !== undefined) request.directory = value.directory;
  if (value.cursor !== undefined) request.cursor = value.cursor;
  if (value.limit !== undefined) request.limit = value.limit;
  return request;
}

type SessionSearchIndex = ReturnType<typeof createSessionSearchIndex>;

export interface SessionSearchRoutesDependencies {
  sessionSearchIndex: Pick<SessionSearchIndex, 'searchConversations' | 'searchSessionMessages'>;
}

interface SearchErrorResponse {
  error: { code: string; message: string };
}

type SearchResponse =
  | SearchPage<ConversationSearchHit>
  | SearchPage<MessageSearchHit>
  | SearchErrorResponse;

function send(res: Response, status: number, payload: SearchResponse): void {
  res.setHeader('Cache-Control', 'private, no-store');
  res.status(status).json(payload);
}

function failure(code: string, message: string): SearchErrorResponse {
  return { error: { code, message } };
}

export function registerSessionSearchRoutes(app: Application, dependencies: SessionSearchRoutesDependencies): void {
  const { sessionSearchIndex } = dependencies;

  const handleError = (res: Response, error: Error): void => {
    if (res.headersSent) return;
    if (error instanceof SearchTargetUnavailableError) {
      send(res, 404, failure('SEARCH_TARGET_UNAVAILABLE', error.message));
      return;
    }
    if (error instanceof SearchCursorExpiredError) {
      send(res, 409, failure('SEARCH_CURSOR_EXPIRED', error.message));
      return;
    }
    if (error instanceof SearchUnavailableError) {
      send(res, 503, failure('SEARCH_UNAVAILABLE', error.message));
      return;
    }
    send(res, 500, failure('SEARCH_FAILED', error.message));
  };

  app.post('/api/pialo/search/conversations', parseJsonBody, async (req, res) => {
    const parsed = conversationsSchema.safeParse(req.body);
    if (!parsed.success) {
      send(res, 400, failure('SEARCH_INVALID_REQUEST', parsed.error.issues.map((issue) => issue.message).join('; ')));
      return;
    }
    const controller = new AbortController();
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });
    try {
      const page = await sessionSearchIndex.searchConversations(conversationRequestOf(parsed.data), controller.signal);
      if (controller.signal.aborted) return;
      send(res, 200, page);
    } catch (error) {
      if (controller.signal.aborted) return;
      handleError(res, error instanceof Error ? error : new Error('The search failed'));
    }
  });

  app.post('/api/pialo/search/sessions/:sessionId/messages', parseJsonBody, async (req, res) => {
    const sessionId = sessionIdSchema.safeParse(req.params.sessionId);
    const parsed = sessionMessagesSchema.safeParse(req.body);
    if (!sessionId.success || !parsed.success) {
      send(res, 400, failure('SEARCH_INVALID_REQUEST', 'sessionId and query must be valid'));
      return;
    }
    const controller = new AbortController();
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });
    const input = sessionRequestOf(parsed.data);
    try {
      const page = await sessionSearchIndex.searchSessionMessages(sessionId.data, input, controller.signal);
      if (controller.signal.aborted) return;
      send(res, 200, page);
    } catch (error) {
      if (controller.signal.aborted) return;
      handleError(res, error instanceof Error ? error : new Error('The search failed'));
    }
  });
}
