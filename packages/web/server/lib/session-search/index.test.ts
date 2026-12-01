import { describe, expect, test } from 'vitest';

import type {
  ConversationSearchGroupRequest,
  ConversationSearchHit,
  ConversationSearchRootsRequest,
  MessageSearchHit,
  SearchPage,
  SessionMessageSearchRequest,
} from '@pialo/contracts';

import type { ExtractedMessage } from './extract.js';
import {
  SearchCursorExpiredError,
  SearchTargetUnavailableError,
  SearchUnavailableError,
  createSessionSearchIndex,
  type SessionSearchDependencies,
  type SearchSessionSource,
} from './index.js';

type SearchIndex = ReturnType<typeof createSessionSearchIndex>;

const rootsPageOf = async (index: SearchIndex, request: ConversationSearchRootsRequest): Promise<SearchPage<ConversationSearchHit>> => (
  // SAFETY: a roots request returns a page of conversation hits; the index routes by mode.
  await index.searchConversations(request) as SearchPage<ConversationSearchHit>
);

const groupPageOf = async (index: SearchIndex, request: ConversationSearchGroupRequest): Promise<SearchPage<MessageSearchHit>> => (
  // SAFETY: a group-messages request returns a page of message hits; the index routes by mode.
  await index.searchConversations(request) as SearchPage<MessageSearchHit>
);

const sessionPageOf = (index: SearchIndex, sessionId: string, request: SessionMessageSearchRequest): Promise<SearchPage<MessageSearchHit>> => (
  index.searchSessionMessages(sessionId, request)
);

const withCursor = <T extends { cursor?: string }>(request: T, cursor: string | undefined): T => (
  cursor === undefined ? request : { ...request, cursor }
);

const source = (sessionId: string, overrides: Partial<SearchSessionSource> = {}): SearchSessionSource => ({
  sessionId,
  directory: `/repo/${sessionId}`,
  title: sessionId,
  archived: false,
  updatedAt: 1,
  parentSessionId: null,
  kind: 'session',
  ownerSessionId: null,
  ownerDirectory: null,
  version: 'v1',
  ...overrides,
});

const message = (entryId: string, text: string, timestamp = 1, role: 'user' | 'assistant' = 'user'): ExtractedMessage => ({
  entryId,
  role,
  text,
  timestamp,
});

interface HarnessOptions {
  partial?: boolean;
  listFailure?: boolean;
  budgetBytes?: number;
  waitMs?: number;
  gate?: Promise<void>;
  sleep?: (ms: number) => Promise<void>;
}

function harness(
  sources: SearchSessionSource[],
  transcripts: Map<string, ExtractedMessage[]>,
  options: HarnessOptions = {},
) {
  const reads: string[] = [];
  const state = {
    sources: [...sources],
    versions: new Map(sources.map((item) => [item.sessionId, item.version])),
    reads,
    activeReads: 0,
    maxActiveReads: 0,
    listCalls: 0,
    partial: options.partial === true,
    listFailure: options.listFailure === true,
  };
  let startResolve: () => void = () => {};
  let drainResolve: () => void = () => {};
  const started = new Promise<void>((resolve) => { startResolve = resolve; });
  const drained = new Promise<void>((resolve) => { drainResolve = resolve; });
  const deps: SessionSearchDependencies = {
    listSources: async (input: { lifecycle: string }) => {
      state.listCalls += 1;
      if (state.listFailure) return { ok: false, sources: [] };
      const items = state.sources
        .filter((item) => (item.archived ? 'archived' : 'active') === input.lifecycle)
        .map((item) => ({ ...item, version: state.versions.get(item.sessionId) ?? item.version }));
      return state.partial
        ? { ok: true, sources: items, partial: 'read-failed' as const }
        : { ok: true, sources: items };
    },
    readSource: async (item: SearchSessionSource) => {
      state.reads.push(item.sessionId);
      if (state.reads.length === 2) startResolve();
      state.activeReads += 1;
      state.maxActiveReads = Math.max(state.maxActiveReads, state.activeReads);
      try {
        if (options.gate) await options.gate;
        const stored = transcripts.get(item.sessionId);
        if (!stored) return null;
        const messages = item.kind === 'subagent' && stored[0]?.role === 'user' ? stored.slice(1) : stored;
        return { messages, version: state.versions.get(item.sessionId) ?? item.version };
      } finally {
        state.activeReads -= 1;
        if (state.activeReads === 0 && state.reads.length >= state.sources.length) drainResolve();
      }
    },
    findSource: async (sessionId: string) => {
      const found = state.sources.find((item) => item.sessionId === sessionId);
      return found ? { ...found, version: state.versions.get(sessionId) ?? found.version } : null;
    },
  };
  if (options.budgetBytes !== undefined) deps.budgetBytes = options.budgetBytes;
  if (options.waitMs !== undefined) deps.waitMs = options.waitMs;
  if (options.sleep) deps.sleep = options.sleep;
  const index = createSessionSearchIndex(deps);
  return { index, state, deps, started, drained };
}

const rootRequest = (overrides: Partial<ConversationSearchRootsRequest> = {}): ConversationSearchRootsRequest => ({
  mode: 'roots',
  query: 'needle',
  scope: { kind: 'all' },
  lifecycle: 'active',
  role: 'any',
  ...overrides,
});

const groupRequest = (rootSessionId: string, group: 'parent' | 'children', overrides: Partial<ConversationSearchGroupRequest> = {}): ConversationSearchGroupRequest => ({
  mode: 'group-messages',
  query: 'needle',
  scope: { kind: 'all' },
  lifecycle: 'active',
  role: 'any',
  rootSessionId,
  group,
  ...overrides,
});

const sessionRequest = (overrides: Partial<SessionMessageSearchRequest> = {}): SessionMessageSearchRequest => ({
  query: 'needle',
  ...overrides,
});

const hitsOf = (page: SearchPage<ConversationSearchHit>): ConversationSearchHit[] => page.items;
const messageHitsOf = (page: SearchPage<MessageSearchHit>): MessageSearchHit[] => page.items;

describe('roots search', () => {
  test('pages active and archived roots independently without duplicates or omissions', async () => {
    const sources = [
      source('a', { updatedAt: 5 }),
      source('b', { updatedAt: 4 }),
      source('c', { updatedAt: 3 }),
      source('d', { archived: true, updatedAt: 2 }),
      source('e', { archived: true, updatedAt: 1 }),
    ];
    const transcripts = new Map(sources.map((item) => [item.sessionId, [message(`${item.sessionId}-1`, 'needle')]]));
    const { index } = harness(sources, transcripts);

    for (const lifecycle of ['active', 'archived'] as const) {
      const seen: string[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 5; page += 1) {
        const result = await rootsPageOf(index, withCursor(rootRequest({ lifecycle, limit: 2 }), cursor));
        seen.push(...hitsOf(result).map((hit) => hit.root.sessionId));
        cursor = result.nextCursor ?? undefined;
        if (!cursor) break;
      }
      expect(seen).toEqual(lifecycle === 'active' ? ['a', 'b', 'c'] : ['d', 'e']);
    }
  });

  test('returns a root whose only matches live in ownWork and subagent children', async () => {
    const sources = [
      source('root'),
      source('own', { parentSessionId: 'root', updatedAt: 2 }),
      source('sub', {
        parentSessionId: 'root',
        kind: 'subagent',
        ownerSessionId: 'root',
        ownerDirectory: '/repo/root',
        updatedAt: 3,
      }),
    ];
    const transcripts = new Map([
      ['root', [message('r1', 'nothing here')]],
      ['own', [message('o1', 'needle from own work', 2)]],
      ['sub', [message('s0', 'role prompt needle'), message('s1', 'needle from subagent', 3)]],
    ]);
    const { index } = harness(sources, transcripts);
    const page = await rootsPageOf(index, rootRequest());
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.root.sessionId).toBe('root');
    expect(page.items[0]?.bestParentMatch).toBeNull();
    expect(page.items[0]?.childMatchTotal).toBe(2);
    expect(page.items[0]?.hasChildMatches).toBe(true);
  });

  test('drops orphans and parent cycles instead of looping or inventing a root', async () => {
    const sources = [
      source('orphan', { parentSessionId: 'missing' }),
      source('cycle-a', { parentSessionId: 'cycle-b' }),
      source('cycle-b', { parentSessionId: 'cycle-a' }),
    ];
    const transcripts = new Map(sources.map((item) => [item.sessionId, [message(`${item.sessionId}-1`, 'needle')]]));
    const { index } = harness(sources, transcripts);
    const page = await rootsPageOf(index, rootRequest());
    expect(page.items).toEqual([]);
  });

  test('reports a partial read without discarding other roots and keeps totals unknown', async () => {
    const sources = [source('ok', { updatedAt: 2 }), source('broken', { updatedAt: 1 })];
    const transcripts = new Map([['ok', [message('o1', 'needle')]]]);
    const { index } = harness(sources, transcripts);
    const page = await rootsPageOf(index, rootRequest());
    expect(page.items.map((hit) => hit.root.sessionId)).toEqual(['ok']);
    expect(page.coverage).toEqual({ state: 'partial', reason: 'read-failed' });
    expect(page.total).toBeNull();
  });

  test('reports a partial enumeration and an unavailable source list distinctly', async () => {
    const transcripts = new Map([['ok', [message('o1', 'needle')]]]);
    const partial = harness([source('ok')], transcripts, { partial: true });
    expect((await rootsPageOf(partial.index, rootRequest())).coverage).toEqual({ state: 'partial', reason: 'read-failed' });

    const failed = harness([source('ok')], transcripts, { listFailure: true });
    await expect(rootsPageOf(failed.index, rootRequest())).rejects.toBeInstanceOf(SearchUnavailableError);
  });

  test('stops indexing at the memory budget but keeps already indexed roots pageable', async () => {
    const sources = [source('big', { updatedAt: 2 }), source('small', { updatedAt: 1 })];
    const transcripts = new Map([
      ['big', Array.from({ length: 40 }, (_, index) => message(`b${index}`, `needle ${'x'.repeat(2048)}`, index))],
      ['small', [message('s1', 'needle small')]],
    ]);
    const { index } = harness(sources, transcripts, { budgetBytes: 16_000 });
    const page = await rootsPageOf(index, rootRequest());
    expect(page.coverage).toEqual({ state: 'partial', reason: 'budget' });
    expect(page.total).toBeNull();
    expect(page.items.length).toBeGreaterThan(0);
  });
});

describe('group messages', () => {
  test('pages more than one page of child hits from ownWork and subagent sources', async () => {
    const sources = [
      source('root'),
      source('own', { parentSessionId: 'root', updatedAt: 2 }),
      source('sub', { parentSessionId: 'root', kind: 'subagent', ownerSessionId: 'root', ownerDirectory: '/repo/root' }),
    ];
    const transcripts = new Map([
      ['root', [message('r1', 'needle root')]],
      ['own', Array.from({ length: 6 }, (_, index) => message(`o${index}`, 'needle own', index + 1))],
      ['sub', [
        message('s-prompt', 'role prompt'),
        ...Array.from({ length: 6 }, (_, index) => message(`s${index}`, 'needle sub', index + 1)),
      ]],
    ]);
    const { index } = harness(sources, transcripts);
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 6; page += 1) {
      const result = await groupPageOf(index, withCursor(groupRequest('root', 'children', { limit: 4 }), cursor));
      seen.push(...messageHitsOf(result).map((hit) => hit.target.kind === 'subagent' ? hit.target.childSessionId + ':' + hit.target.entryId : hit.target.sessionId + ':' + hit.target.entryId));
      cursor = result.nextCursor ?? undefined;
      if (!cursor) break;
    }
    expect(seen).toHaveLength(12);
    expect(new Set(seen).size).toBe(12);
  });

  test('rejects an unknown or out-of-range root', async () => {
    const { index } = harness([source('root')], new Map());
    await expect(groupPageOf(index, groupRequest('missing', 'parent'))).rejects.toBeInstanceOf(SearchTargetUnavailableError);
  });

  test('filters by role', async () => {
    const sources = [source('root')];
    const transcripts = new Map([['root', [
      message('u1', 'needle user', 1, 'user'),
      message('a1', 'needle assistant', 2, 'assistant'),
    ]]]);
    const { index } = harness(sources, transcripts);
    const page = await groupPageOf(index, groupRequest('root', 'parent', { role: 'assistant' }));
    expect(page.items.map((hit) => hit.role)).toEqual(['assistant']);
  });
});

describe('single session search', () => {
  test('pages more than 500 messages in branch order without duplicates or omissions', async () => {
    const messages = Array.from({ length: 501 }, (_, index) => message(`e${index}`, `needle ${index}`, index));
    const { index } = harness([source('one')], new Map([['one', messages]]));
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 5; page += 1) {
      const result = await sessionPageOf(index, 'one', withCursor(sessionRequest({ limit: 200 }), cursor));
      seen.push(...result.items.map((hit) => hit.target.kind === 'session' ? hit.target.entryId : ''));
      cursor = result.nextCursor ?? undefined;
      if (!cursor) break;
    }
    expect(seen).toHaveLength(501);
    expect(seen[0]).toBe('e0');
    expect(seen[500]).toBe('e500');
    expect(new Set(seen).size).toBe(501);
  });

  test('keeps paging a single session when the global budget is exhausted', async () => {
    const messages = Array.from({ length: 30 }, (_, index) => message(`e${index}`, `needle ${'x'.repeat(1024)} ${index}`, index));
    const { index } = harness([source('one')], new Map([['one', messages]]), { budgetBytes: 8_000 });
    const first = await sessionPageOf(index, 'one', sessionRequest({ limit: 10 }));
    expect(first.items).toHaveLength(10);
    expect(first.nextCursor).not.toBeNull();
    expect(first.coverage).toEqual({ state: 'complete' });
  });

  test('reports an unavailable target and a partial read distinctly', async () => {
    const { index } = harness([source('one')], new Map());
    await expect(sessionPageOf(index, 'missing', sessionRequest())).rejects.toBeInstanceOf(SearchTargetUnavailableError);
    const page = await sessionPageOf(index, 'one', sessionRequest());
    expect(page.coverage).toEqual({ state: 'partial', reason: 'read-failed' });
    expect(page.total).toBeNull();
  });
});

describe('cursors and refresh', () => {
  test('expires a cursor when the range content changes and keeps it for an unchanged refresh', async () => {
    const sources = [source('a'), source('b')];
    const transcripts = new Map(sources.map((item) => [item.sessionId, [message(`${item.sessionId}-1`, 'needle')]]));
    const { index, state } = harness(sources, transcripts);
    const first = await rootsPageOf(index, rootRequest({ limit: 1 }));
    expect(first.nextCursor).not.toBeNull();
    const cursor = first.nextCursor ?? '';

    const unchanged = await rootsPageOf(index, rootRequest({ limit: 1, cursor }));
    expect(unchanged.items).toHaveLength(1);

    state.versions.set('b', 'v2');
    await expect(rootsPageOf(index, rootRequest({ limit: 1, cursor }))).rejects.toBeInstanceOf(SearchCursorExpiredError);
  });

  test('reports building after the wait budget while one shared refresh finishes later', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const sources = [source('a'), source('b'), source('c')];
    const transcripts = new Map(sources.map((item) => [item.sessionId, [message(`${item.sessionId}-1`, 'needle')]]));
    const { index, state, drained } = harness(sources, transcripts, { gate, waitMs: 2 });
    const early = await rootsPageOf(index, rootRequest());
    expect(early.coverage).toEqual({ state: 'building' });
    expect(early.total).toBeNull();

    release();
    await drained;
    const late = await rootsPageOf(index, rootRequest());
    expect(late.coverage).toEqual({ state: 'complete' });
    expect(state.reads).toHaveLength(3);
  });

  test('waits at most the default 150 ms for a cold index', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const sleeps: number[] = [];
    const sources = [source('a')];
    const transcripts = new Map([['a', [message('a1', 'needle')]]]);
    const { index } = harness(sources, transcripts, {
      gate,
      sleep: async (ms) => { sleeps.push(ms); },
    });
    const page = await rootsPageOf(index, rootRequest());
    expect(page.coverage).toEqual({ state: 'building' });
    expect(sleeps).toEqual([150]);
    release();
  });

  test('two concurrent queries share one refresh and read at most two sources at once', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const sources = Array.from({ length: 8 }, (_, index) => source(`s${index}`, { updatedAt: index }));
    const transcripts = new Map(sources.map((item) => [item.sessionId, [message(`${item.sessionId}-1`, 'needle')]]));
    const { index, state, started, drained } = harness(sources, transcripts, { gate, waitMs: 1 });
    const first = rootsPageOf(index, rootRequest());
    const second = rootsPageOf(index, rootRequest());
    await started;
    release();
    await Promise.all([first, second]);
    await drained;
    expect(state.reads).toHaveLength(8);
    expect(state.maxActiveReads).toBeLessThanOrEqual(2);
  });
});
