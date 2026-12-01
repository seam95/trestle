import { z } from 'zod';

import type {
  ConversationSearchGroupRequest,
  ConversationSearchHit,
  ConversationSearchRequest,
  MessageSearchHit,
  SearchPage,
  SessionMessageSearchRequest,
} from '@pialo/contracts';
import { runtimeFetch, type RuntimeFetchOptions } from '@/lib/runtime-fetch';

export type SessionSearchFetch = (input: string, init: RuntimeFetchOptions) => Promise<Response>;

const coverageSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('complete') }),
  z.object({ state: z.literal('building') }),
  z.object({ state: z.literal('partial'), reason: z.enum(['read-failed', 'budget']) }),
]);
const messageTargetSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('session'),
    sessionId: z.string(),
    directory: z.string(),
    entryId: z.string(),
  }),
  z.object({
    kind: z.literal('subagent'),
    ownerSessionId: z.string(),
    ownerDirectory: z.string(),
    childSessionId: z.string(),
    entryId: z.string(),
  }),
]);
const messageSourceSchema = z.object({
  kind: z.enum(['parent', 'ownWork', 'subagent']),
  title: z.string().optional(),
  agentRole: z.string().optional(),
});
const messageHitSchema = z.object({
  role: z.enum(['user', 'assistant']),
  snippet: z.string(),
  timestamp: z.number().nullable(),
  source: messageSourceSchema,
  target: messageTargetSchema,
});
const conversationHitSchema = z.object({
  root: z.object({
    sessionId: z.string(),
    directory: z.string().nullable(),
    title: z.string().nullable(),
  }),
  archived: z.boolean(),
  updatedAt: z.number().nullable(),
  bestParentMatch: messageHitSchema.nullable(),
  parentMatchTotal: z.number().nullable(),
  childMatchTotal: z.number().nullable(),
  hasChildMatches: z.boolean(),
});
const conversationPageSchema = z.object({
  coverage: coverageSchema,
  items: z.array(conversationHitSchema),
  total: z.number().nullable(),
  nextCursor: z.string().nullable(),
});
const messagePageSchema = z.object({
  coverage: coverageSchema,
  items: z.array(messageHitSchema),
  total: z.number().nullable(),
  nextCursor: z.string().nullable(),
});
const errorBodySchema = z.object({ error: z.object({ code: z.string(), message: z.string().optional() }) });

export type SessionSearchStatus =
  | 'ok'
  | 'unsupported'
  | 'stale'
  | 'target-unavailable'
  | 'unavailable'
  | 'error';

export type SessionSearchResult<T> =
  | { status: 'ok'; page: SearchPage<T> }
  | { status: Exclude<SessionSearchStatus, 'ok'> };

async function errorCodeOf(response: Response): Promise<string | null> {
  try {
    const parsed = errorBodySchema.safeParse(await response.json());
    return parsed.success ? parsed.data.error.code : null;
  } catch {
    return null;
  }
}

async function failureOf(response: Response): Promise<Exclude<SessionSearchStatus, 'ok'> | null> {
  if (response.ok) return null;
  const code = await errorCodeOf(response);
  if (code === 'SEARCH_TARGET_UNAVAILABLE') return 'target-unavailable';
  if (code === 'SEARCH_CURSOR_EXPIRED') return 'stale';
  if (code === 'SEARCH_UNAVAILABLE') return 'unavailable';
  if (response.status === 501) return 'unsupported';
  if (code === null && (response.status === 404 || response.status === 405)) return 'unsupported';
  return 'error';
}

async function conversationsOf(
  fetchImpl: SessionSearchFetch,
  request: ConversationSearchRequest,
  signal?: AbortSignal,
): Promise<SessionSearchResult<ConversationSearchHit>> {
  let response: Response;
  try {
    const init: RuntimeFetchOptions = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    };
    if (signal !== undefined) init.signal = signal;
    response = await fetchImpl('/api/pialo/search/conversations', init);
  } catch {
    return { status: 'error' };
  }
  const failure = await failureOf(response);
  if (failure !== null) return { status: failure };
  try {
    const parsed = conversationPageSchema.safeParse(await response.json());
    if (!parsed.success) return { status: 'error' };
    return { status: 'ok', page: parsed.data };
  } catch {
    return { status: 'error' };
  }
}

async function groupMessagesOf(
  fetchImpl: SessionSearchFetch,
  request: ConversationSearchGroupRequest,
  signal?: AbortSignal,
): Promise<SessionSearchResult<MessageSearchHit>> {
  let response: Response;
  try {
    const init: RuntimeFetchOptions = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    };
    if (signal !== undefined) init.signal = signal;
    response = await fetchImpl('/api/pialo/search/conversations', init);
  } catch {
    return { status: 'error' };
  }
  const failure = await failureOf(response);
  if (failure !== null) return { status: failure };
  try {
    const parsed = messagePageSchema.safeParse(await response.json());
    if (!parsed.success) return { status: 'error' };
    return { status: 'ok', page: parsed.data };
  } catch {
    return { status: 'error' };
  }
}

async function sessionMessagesOf(
  fetchImpl: SessionSearchFetch,
  sessionId: string,
  request: SessionMessageSearchRequest,
  signal?: AbortSignal,
): Promise<SessionSearchResult<MessageSearchHit>> {
  let response: Response;
  try {
    const init: RuntimeFetchOptions = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    };
    if (signal !== undefined) init.signal = signal;
    response = await fetchImpl(`/api/pialo/search/sessions/${encodeURIComponent(sessionId)}/messages`, init);
  } catch {
    return { status: 'error' };
  }
  const failure = await failureOf(response);
  if (failure !== null) return { status: failure };
  try {
    const parsed = messagePageSchema.safeParse(await response.json());
    if (!parsed.success) return { status: 'error' };
    return { status: 'ok', page: parsed.data };
  } catch {
    return { status: 'error' };
  }
}

export function createSessionSearchApi(fetchImpl: SessionSearchFetch = runtimeFetch) {
  return {
    searchConversations: (request: ConversationSearchRequest, signal?: AbortSignal) => conversationsOf(fetchImpl, request, signal),
    searchGroupMessages: (request: ConversationSearchGroupRequest, signal?: AbortSignal) => groupMessagesOf(fetchImpl, request, signal),
    searchSessionMessages: (sessionId: string, request: SessionMessageSearchRequest, signal?: AbortSignal) => sessionMessagesOf(fetchImpl, sessionId, request, signal),
  };
}

const defaultApi = createSessionSearchApi();

export const searchConversations = defaultApi.searchConversations;
export const searchGroupMessages = defaultApi.searchGroupMessages;
export const searchSessionMessages = defaultApi.searchSessionMessages;
