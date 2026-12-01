import type {
  ConversationSearchHit,
  ConversationSearchRequest,
  ConversationSearchScope,
  MessageSearchHit,
  MessageSearchSource,
  SearchCoverage,
  SearchLifecycle,
  SearchMessageRole,
  SearchPage,
  SessionMessageSearchRequest,
} from '@pialo/contracts';
import { z } from 'zod';

import {
  CONVERSATION_SEARCH_PAGE,
  GROUP_MESSAGE_SEARCH_PAGE,
  SESSION_MESSAGE_SEARCH_PAGE,
  normalizeSearchQuery,
  parseSearchTerms,
} from '@pialo/contracts';

import { messageMatchesTerms, snippetOf, type ExtractedMessage } from './extract.js';

const DEFAULT_WAIT_MS = 150;
const DEFAULT_BUDGET_BYTES = 64 * 1024 * 1024;
const DEFAULT_MAX_CONCURRENT_READS = 2;
const MESSAGE_OVERHEAD_BYTES = 64;

export class SearchUnavailableError extends Error {
  readonly code = 'SEARCH_UNAVAILABLE';
}

export class SearchTargetUnavailableError extends Error {
  readonly code = 'SEARCH_TARGET_UNAVAILABLE';
}

export class SearchCursorExpiredError extends Error {
  readonly code = 'SEARCH_CURSOR_EXPIRED';
}

export interface SearchSessionSource {
  sessionId: string;
  directory: string | null;
  title: string | null;
  archived: boolean;
  updatedAt: number | null;
  parentSessionId: string | null;
  kind: 'session' | 'subagent';
  ownerSessionId: string | null;
  ownerDirectory: string | null;
  version: string;
  projectId?: string;
  agentRole?: string;
}

export interface SourceReadResult {
  messages: ExtractedMessage[];
  version: string;
}

export interface SourceListResult {
  ok: boolean;
  sources: SearchSessionSource[];
  partial?: 'read-failed';
}

export interface SourceListInput {
  scope: ConversationSearchScope;
  lifecycle: SearchLifecycle;
  signal?: AbortSignal | undefined;
}

export interface SessionSearchDependencies {
  listSources: (input: SourceListInput) => Promise<SourceListResult>;
  findSource: (sessionId: string, directory?: string, signal?: AbortSignal | undefined) => Promise<SearchSessionSource | null>;
  readSource: (source: SearchSessionSource, signal?: AbortSignal | undefined) => Promise<SourceReadResult | null>;
  sleep?: (ms: number) => Promise<void>;
  budgetBytes?: number;
  waitMs?: number;
  maxConcurrentReads?: number;
}

interface CachedSource {
  version: string;
  messages: ExtractedMessage[];
  bytes: number;
}
interface RangeSnapshot {
  sources: SearchSessionSource[];
  generation: string;
  partial: boolean;
}

const scopeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('all') }),
  z.object({ kind: z.literal('project'), projectId: z.string().min(1) }),
  z.object({ kind: z.literal('other') }),
]);

const cursorBaseSchema = z.object({
  v: z.literal(1),
  query: z.string(),
  generation: z.string(),
  offset: z.number().int().nonnegative(),
  role: z.enum(['any', 'user', 'assistant']),
});

const cursorSchema = z.discriminatedUnion('mode', [
  cursorBaseSchema.extend({ mode: z.literal('roots'), scope: scopeSchema, lifecycle: z.enum(['active', 'archived']) }),
  cursorBaseSchema.extend({
    mode: z.literal('group-messages'),
    scope: scopeSchema,
    lifecycle: z.enum(['active', 'archived']),
    rootSessionId: z.string().min(1),
    group: z.enum(['parent', 'children']),
  }),
  cursorBaseSchema.extend({ mode: z.literal('session'), sessionId: z.string().min(1), directory: z.string().optional() }),
]);

type Cursor = z.infer<typeof cursorSchema>;
type SessionCursor = Extract<Cursor, { mode: 'session' }>;

interface RangeRequest {
  scope: ConversationSearchScope;
  lifecycle: SearchLifecycle;
  role: SearchMessageRole;
}

interface RootHit {
  hit: ConversationSearchHit;
  bestTimestamp: number;
}

function hashText(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

function decodeCursor(cursor: string): Cursor {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    return cursorSchema.parse(parsed);
  } catch {
    throw new SearchCursorExpiredError('The search cursor is invalid');
  }
}

function pageLimit(requested: number | undefined, page: { defaultLimit: number; maxLimit: number }): number {
  if (requested === undefined) return page.defaultLimit;
  return Math.max(1, Math.min(requested, page.maxLimit));
}

function coverageOf(partial: boolean, failed: boolean, budget: boolean): SearchCoverage {
  if (budget) return { state: 'partial', reason: 'budget' };
  if (partial || failed) return { state: 'partial', reason: 'read-failed' };
  return { state: 'complete' };
}

function estimateBytes(messages: readonly ExtractedMessage[]): number {
  let bytes = 0;
  for (const message of messages) bytes += Buffer.byteLength(message.text, 'utf8') + MESSAGE_OVERHEAD_BYTES;
  return bytes;
}

function rootOf(source: SearchSessionSource, byId: ReadonlyMap<string, SearchSessionSource>): SearchSessionSource | null {
  const visited = new Set<string>();
  let current = source;
  while (current.parentSessionId !== null) {
    if (visited.has(current.sessionId)) return null;
    visited.add(current.sessionId);
    const parent = byId.get(current.parentSessionId);
    if (!parent) return null;
    current = parent;
  }
  return current;
}

function sourceKindOf(source: SearchSessionSource): MessageSearchSource['kind'] {
  if (source.kind === 'subagent') return 'subagent';
  return source.parentSessionId === null ? 'parent' : 'ownWork';
}

function sourceOf(source: SearchSessionSource): MessageSearchSource {
  const value: MessageSearchSource = { kind: sourceKindOf(source) };
  if (source.title) value.title = source.title;
  if (source.agentRole) value.agentRole = source.agentRole;
  return value;
}

function targetOf(source: SearchSessionSource, entryId: string): MessageSearchHit['target'] | null {
  if (source.kind === 'subagent') {
    if (!source.ownerSessionId || !source.ownerDirectory) return null;
    return {
      kind: 'subagent',
      ownerSessionId: source.ownerSessionId,
      ownerDirectory: source.ownerDirectory,
      childSessionId: source.sessionId,
      entryId,
    };
  }
  if (!source.directory) return null;
  return { kind: 'session', sessionId: source.sessionId, directory: source.directory, entryId };
}

function hitOf(message: ExtractedMessage, source: SearchSessionSource, terms: readonly string[]): MessageSearchHit | null {
  const target = targetOf(source, message.entryId);
  if (!target) return null;
  const snippet = snippetOf(message.text, terms);
  if (snippet === null) return null;
  return {
    role: message.role,
    snippet,
    timestamp: message.timestamp,
    source: sourceOf(source),
    target,
  };
}

function sessionCursorOf(
  query: string,
  role: SearchMessageRole,
  sessionId: string,
  directory: string | undefined,
  version: string,
  offset: number,
): SessionCursor {
  const cursor: SessionCursor = {
    v: 1,
    mode: 'session',
    query,
    generation: hashText(version),
    offset,
    role,
    sessionId,
  };
  if (directory !== undefined) cursor.directory = directory;
  return cursor;
}

export function createSessionSearchIndex(dependencies: SessionSearchDependencies) {
  const budgetBytes = dependencies.budgetBytes ?? DEFAULT_BUDGET_BYTES;
  const waitMs = dependencies.waitMs ?? DEFAULT_WAIT_MS;
  const maxConcurrentReads = Math.max(1, dependencies.maxConcurrentReads ?? DEFAULT_MAX_CONCURRENT_READS);
  const sleep = dependencies.sleep ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); }));

  const cache = new Map<string, CachedSource>();
  const failedReads = new Set<string>();
  const pending = new Map<string, SearchSessionSource>();
  let cachedBytes = 0;
  let budgetLimited = false;
  let refreshPromise: Promise<void> | null = null;

  const cacheSource = (source: SearchSessionSource, result: SourceReadResult): void => {
    const bytes = estimateBytes(result.messages);
    if (cachedBytes + bytes > budgetBytes) {
      budgetLimited = true;
      return;
    }
    const previous = cache.get(source.sessionId);
    if (previous) cachedBytes -= previous.bytes;
    cache.set(source.sessionId, {
      version: result.version,
      messages: result.messages,
      bytes,
    });
    cachedBytes += bytes;
    failedReads.delete(source.sessionId);
  };

  const drainPending = async (): Promise<void> => {
    const queue = [...pending.values()].sort((left, right) => (right.updatedAt ?? 0) - (left.updatedAt ?? 0));
    pending.clear();
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < queue.length) {
        const source = queue[next];
        next += 1;
        if (!source) continue;
        const result = await dependencies.readSource(source).catch(() => null);
        if (result === null) {
          failedReads.add(source.sessionId);
          continue;
        }
        cacheSource(source, result);
        await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
      }
    };
    await Promise.all(Array.from({ length: maxConcurrentReads }, worker));
  };

  const ensureIndexed = (sources: readonly SearchSessionSource[]): Promise<void> | null => {
    for (const source of sources) {
      const cached = cache.get(source.sessionId);
      if (!cached || cached.version !== source.version || failedReads.has(source.sessionId)) pending.set(source.sessionId, source);
    }
    if (pending.size > 0 && refreshPromise === null) {
      refreshPromise = drainPending().finally(() => {
        refreshPromise = null;
        pending.clear();
      });
    }
    return refreshPromise;
  };

  const snapshotOf = async (request: RangeRequest, signal?: AbortSignal): Promise<RangeSnapshot> => {
    const listed = await dependencies.listSources({
      scope: request.scope,
      lifecycle: request.lifecycle,
      signal,
    });
    signal?.throwIfAborted();
    if (!listed.ok) throw new SearchUnavailableError('The session sources are unavailable');
    const sources = [...listed.sources].sort((left, right) => left.sessionId.localeCompare(right.sessionId));
    const generation = hashText(sources.map((source) => [
      source.sessionId,
      source.version,
      source.archived ? '1' : '0',
      source.updatedAt ?? '',
      source.parentSessionId ?? '',
      source.kind,
      source.ownerSessionId ?? '',
      source.ownerDirectory ?? '',
    ].join('|')).join('\n'));
    return { sources, generation, partial: listed.partial === 'read-failed' };
  };

  const cachedMessages = (source: SearchSessionSource): readonly ExtractedMessage[] => cache.get(source.sessionId)?.messages ?? [];

  const matchingMessages = (source: SearchSessionSource, terms: readonly string[], role: SearchMessageRole): ExtractedMessage[] => (
    cachedMessages(source).filter((message) => (
      (role === 'any' || message.role === role) && messageMatchesTerms(message.text, terms)
    ))
  );

  const rootsPage = async (input: Extract<ConversationSearchRequest, { mode: 'roots' }>, signal?: AbortSignal): Promise<SearchPage<ConversationSearchHit>> => {
    const query = normalizeSearchQuery(input.query);
    const terms = parseSearchTerms(query);
    if (terms.length === 0) return { coverage: { state: 'complete' }, items: [], total: 0, nextCursor: null };
    const snapshot = await snapshotOf(input, signal);
    const limit = pageLimit(input.limit, CONVERSATION_SEARCH_PAGE);
    const cursor = input.cursor === undefined ? null : decodeCursor(input.cursor);
    if (cursor !== null) {
      if (cursor.mode !== 'roots' || cursor.query !== query || cursor.generation !== snapshot.generation
        || JSON.stringify(cursor.scope) !== JSON.stringify(input.scope) || cursor.lifecycle !== input.lifecycle
        || cursor.role !== input.role) {
        throw new SearchCursorExpiredError('The search range changed');
      }
    }
    const refresh = ensureIndexed(snapshot.sources);
    let building = false;
    if (refresh !== null) {
      const outcome = await Promise.race([
        refresh.then(() => 'done' as const),
        sleep(waitMs).then(() => 'timeout' as const),
      ]);
      building = outcome === 'timeout';
    }
    signal?.throwIfAborted();

    const byId = new Map(snapshot.sources.map((source) => [source.sessionId, source]));
    const groups = new Map<string, { root: SearchSessionSource; parent: ExtractedMessage[]; children: Array<{ message: ExtractedMessage; source: SearchSessionSource }> }>();
    let processed = 0;
    for (const source of snapshot.sources) {
      processed += 1;
      if (processed % 4 === 0) {
        await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
        signal?.throwIfAborted();
      }
      const root = rootOf(source, byId);
      if (!root) continue;
      const group = groups.get(root.sessionId) ?? { root, parent: [], children: [] };
      groups.set(root.sessionId, group);
      if (source.sessionId === root.sessionId) {
        group.parent.push(...matchingMessages(source, terms, input.role));
      } else {
        const matches = matchingMessages(source, terms, input.role);
        for (const message of matches) group.children.push({ message, source });
      }
    }

    const results: RootHit[] = [];
    for (const group of groups.values()) {
      const parentHits = group.parent
        .map((message) => ({ message, hit: hitOf(message, group.root, terms) }))
        .filter((entry): entry is { message: ExtractedMessage; hit: MessageSearchHit } => entry.hit !== null)
        .sort((left, right) => (right.message.timestamp ?? 0) - (left.message.timestamp ?? 0));
      const childHits = group.children
        .map(({ message, source }) => ({ message, hit: hitOf(message, source, terms) }))
        .filter((entry): entry is { message: ExtractedMessage; hit: MessageSearchHit } => entry.hit !== null)
        .sort((left, right) => (right.message.timestamp ?? 0) - (left.message.timestamp ?? 0));
      if (parentHits.length === 0 && childHits.length === 0) continue;
      const timestamps = [...parentHits, ...childHits].map((entry) => entry.message.timestamp ?? 0);
      const hit: ConversationSearchHit = {
        root: {
          sessionId: group.root.sessionId,
          directory: group.root.directory,
          title: group.root.title,
        },
        archived: group.root.archived,
        updatedAt: group.root.updatedAt,
        bestParentMatch: parentHits[0]?.hit ?? null,
        parentMatchTotal: parentHits.length,
        childMatchTotal: childHits.length,
        hasChildMatches: childHits.length > 0,
      };
      results.push({ hit, bestTimestamp: timestamps.length === 0 ? 0 : Math.max(...timestamps) });
    }
    results.sort((left, right) => (
      right.bestTimestamp - left.bestTimestamp || left.hit.root.sessionId.localeCompare(right.hit.root.sessionId)
    ));

    const offset = cursor?.offset ?? 0;
    const items = results.slice(offset, offset + limit).map((entry) => entry.hit);
    const failed = snapshot.sources.some((source) => failedReads.has(source.sessionId));
    const coverage = building ? { state: 'building' as const } : coverageOf(snapshot.partial, failed, budgetLimited);
    const complete = coverage.state === 'complete';
    const nextOffset = offset + items.length;
    return {
      coverage,
      items,
      total: complete ? results.length : null,
      nextCursor: nextOffset < results.length
        ? encodeCursor({
            v: 1,
            mode: 'roots',
            query,
            generation: snapshot.generation,
            offset: nextOffset,
            scope: input.scope,
            lifecycle: input.lifecycle,
            role: input.role,
          })
        : null,
    };
  };

  const groupPage = async (input: Extract<ConversationSearchRequest, { mode: 'group-messages' }>, signal?: AbortSignal): Promise<SearchPage<MessageSearchHit>> => {
    const query = normalizeSearchQuery(input.query);
    const terms = parseSearchTerms(query);
    const snapshot = await snapshotOf(input, signal);
    const byId = new Map(snapshot.sources.map((source) => [source.sessionId, source]));
    const root = byId.get(input.rootSessionId);
    if (!root || rootOf(root, byId)?.sessionId !== root.sessionId) throw new SearchTargetUnavailableError('The root session is unavailable');
    if (terms.length === 0) return { coverage: { state: 'complete' }, items: [], total: 0, nextCursor: null };
    const limit = pageLimit(input.limit, GROUP_MESSAGE_SEARCH_PAGE);
    const cursor = input.cursor === undefined ? null : decodeCursor(input.cursor);
    if (cursor !== null && (
      cursor.mode !== 'group-messages' || cursor.query !== query || cursor.generation !== snapshot.generation
      || JSON.stringify(cursor.scope) !== JSON.stringify(input.scope) || cursor.lifecycle !== input.lifecycle
      || cursor.role !== input.role || cursor.rootSessionId !== input.rootSessionId || cursor.group !== input.group
    )) {
      throw new SearchCursorExpiredError('The search range changed');
    }
    const refresh = ensureIndexed(snapshot.sources);
    let building = false;
    if (refresh !== null) {
      const outcome = await Promise.race([
        refresh.then(() => 'done' as const),
        sleep(waitMs).then(() => 'timeout' as const),
      ]);
      building = outcome === 'timeout';
    }
    signal?.throwIfAborted();

    const matches: Array<{ hit: MessageSearchHit; rank: number }> = [];
    let processed = 0;
    for (const source of snapshot.sources) {
      processed += 1;
      if (processed % 4 === 0) {
        await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
        signal?.throwIfAborted();
      }
      if (source.sessionId === root.sessionId) {
        if (input.group !== 'parent') continue;
      } else if (rootOf(source, byId)?.sessionId !== root.sessionId || input.group !== 'children') {
        continue;
      }
      for (const message of matchingMessages(source, terms, input.role)) {
        const hit = hitOf(message, source, terms);
        if (!hit) continue;
        matches.push({ hit, rank: sourceKindOf(source) === 'parent' ? 0 : sourceKindOf(source) === 'ownWork' ? 1 : 2 });
      }
    }
    matches.sort((left, right) => (
      (right.hit.timestamp ?? 0) - (left.hit.timestamp ?? 0)
      || left.rank - right.rank
      || left.hit.target.entryId.localeCompare(right.hit.target.entryId)
    ));
    const offset = cursor?.offset ?? 0;
    const items = matches.slice(offset, offset + limit).map((entry) => entry.hit);
    const failed = snapshot.sources.some((source) => failedReads.has(source.sessionId));
    const coverage = building ? { state: 'building' as const } : coverageOf(snapshot.partial, failed, budgetLimited);
    const nextOffset = offset + items.length;
    return {
      coverage,
      items,
      total: coverage.state === 'complete' ? matches.length : null,
      nextCursor: nextOffset < matches.length
        ? encodeCursor({
            v: 1,
            mode: 'group-messages',
            query,
            generation: snapshot.generation,
            offset: nextOffset,
            scope: input.scope,
            lifecycle: input.lifecycle,
            role: input.role,
            rootSessionId: input.rootSessionId,
            group: input.group,
          })
        : null,
    };
  };

  const searchSessionMessages = async (
    sessionId: string,
    input: SessionMessageSearchRequest,
    signal?: AbortSignal,
  ): Promise<SearchPage<MessageSearchHit>> => {
    const query = normalizeSearchQuery(input.query);
    const terms = parseSearchTerms(query);
    const role = input.role ?? 'any';
    const source = await dependencies.findSource(sessionId, input.directory, signal);
    signal?.throwIfAborted();
    if (!source) throw new SearchTargetUnavailableError('The session is unavailable');
    if (terms.length === 0) return { coverage: { state: 'complete' }, items: [], total: 0, nextCursor: null };
    const result = await dependencies.readSource(source, signal);
    signal?.throwIfAborted();
    const limit = pageLimit(input.limit, SESSION_MESSAGE_SEARCH_PAGE);
    if (result === null) return { coverage: { state: 'partial', reason: 'read-failed' }, items: [], total: null, nextCursor: null };
    const cursor = input.cursor === undefined ? null : decodeCursor(input.cursor);
    if (cursor !== null && (
      cursor.mode !== 'session' || cursor.query !== query || cursor.sessionId !== sessionId
      || cursor.role !== role || cursor.generation !== hashText(result.version)
      || cursor.directory !== input.directory
    )) {
      throw new SearchCursorExpiredError('The search range changed');
    }
    const matches = result.messages
      .filter((message) => (role === 'any' || message.role === role) && messageMatchesTerms(message.text, terms))
      .map((message) => hitOf(message, source, terms))
      .filter((hit): hit is MessageSearchHit => hit !== null);
    const offset = cursor?.offset ?? 0;
    const items = matches.slice(offset, offset + limit);
    const nextOffset = offset + items.length;
    return {
      coverage: { state: 'complete' },
      items,
      total: matches.length,
      nextCursor: nextOffset < matches.length
        ? encodeCursor(sessionCursorOf(query, role, sessionId, input.directory, result.version, nextOffset))
        : null,
    };
  };

  return {
    searchConversations: async (
      input: ConversationSearchRequest,
      signal?: AbortSignal,
    ): Promise<SearchPage<ConversationSearchHit> | SearchPage<MessageSearchHit>> => (
      input.mode === 'roots' ? rootsPage(input, signal) : groupPage(input, signal)
    ),
    searchSessionMessages,
  };
}
