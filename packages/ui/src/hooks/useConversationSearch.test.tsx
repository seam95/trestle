import { describe, expect, test } from 'bun:test';

import type {
  ConversationSearchHit,
  ConversationSearchRequest,
  MessageSearchHit,
  SearchPage,
} from '@pialo/contracts';

import type { ConversationMetadata } from '@/lib/search/conversationSearch';
import type { SessionSearchResult } from '@/lib/search/sessionSearchApi';
import {
  createConversationSearchController,
  type ConversationSearchGroup,
  type ConversationSearchOptions,
} from './useConversationSearch';

const flush = async () => { await new Promise<void>((resolve) => queueMicrotask(resolve)); };

const metadata = (sessionId: string, overrides: Partial<ConversationMetadata> = {}): ConversationMetadata => ({
  sessionId,
  title: sessionId,
  projectLabel: null,
  worktreeLabel: null,
  directory: `/repo/${sessionId}`,
  archived: false,
  updatedAt: 1,
  ...overrides,
});

const messageHit = (sessionId: string, role: 'user' | 'assistant' = 'user'): MessageSearchHit => ({
  role,
  snippet: `needle in ${sessionId}`,
  timestamp: 1,
  source: { kind: 'parent' },
  target: { kind: 'session', sessionId, directory: `/repo/${sessionId}`, entryId: `${sessionId}-1` },
});

const hit = (sessionId: string, overrides: Partial<ConversationSearchHit> = {}): ConversationSearchHit => ({
  root: { sessionId, directory: `/repo/${sessionId}`, title: sessionId },
  archived: false,
  updatedAt: 1,
  bestParentMatch: messageHit(sessionId),
  parentMatchTotal: 1,
  childMatchTotal: 0,
  hasChildMatches: false,
  ...overrides,
});

const page = (items: ConversationSearchHit[], overrides: Partial<SearchPage<ConversationSearchHit>> = {}): SearchPage<ConversationSearchHit> => ({
  coverage: { state: 'complete' },
  items,
  total: items.length,
  nextCursor: null,
  ...overrides,
});

const ok = (items: ConversationSearchHit[], overrides: Partial<SearchPage<ConversationSearchHit>> = {}): SessionSearchResult<ConversationSearchHit> => ({
  status: 'ok',
  page: page(items, overrides),
});

const options = (overrides: Partial<ConversationSearchOptions> = {}): ConversationSearchOptions => ({
  enabled: true,
  query: 'needle',
  filter: 'everything',
  scope: { kind: 'all' },
  lifecycles: ['active', 'archived'],
  metadataItems: [],
  ...overrides,
});

const timers = () => {
  let nextId = 0;
  const pending = new Map<number, { callback: () => void; delay: number }>();
  return {
    pending,
    clock: {
      schedule: (callback: () => void, delay: number) => {
        const id = ++nextId;
        pending.set(id, { callback, delay });
        return () => { pending.delete(id); };
      },
    },
    fire: async () => {
      const first = pending.entries().next().value;
      if (!first) throw new Error('No scheduled work');
      pending.delete(first[0]);
      first[1].callback();
      await flush();
    },
    delay: () => [...pending.values()][0]?.delay,
  };
};

const groupRows = (group: ConversationSearchGroup) => group.rows;

describe('useConversationSearch controller', () => {
  test('does not request bodies for an empty query, titles only or a complete session id', async () => {
    const calls: ConversationSearchRequest[] = [];
    const controller = createConversationSearchController({
      searchConversations: async (request) => { calls.push(request); return ok([]); },
    });
    controller.update(options({ query: '', metadataItems: [metadata('recent')] }));
    expect(calls).toHaveLength(0);
    expect(groupRows(controller.getState().active).map((row) => row.sessionId)).toEqual(['recent']);

    controller.update(options({ query: 'needle', filter: 'titles' }));
    expect(calls).toHaveLength(0);
    controller.update(options({ query: '019a8f5c-7b1e-7c3a-9f0e-1a2b3c4d5e6f' }));
    expect(calls).toHaveLength(0);
    controller.dispose();
  });

  test('debounces body requests by 150 ms and asks each lifecycle independently', async () => {
    const clock = timers();
    const calls: ConversationSearchRequest[] = [];
    const controller = createConversationSearchController({
      clock: clock.clock,
      searchConversations: async (request) => { calls.push(request); return ok([]); },
    });
    controller.update(options());
    expect(clock.delay()).toBe(150);
    await clock.fire();
    expect(calls.map((request) => request.mode === 'roots' ? request.lifecycle : request.mode).sort()).toEqual(['active', 'archived']);
    controller.dispose();
  });

  test('merges a local title hit with the server message hit from the same root', async () => {
    const clock = timers();
    const controller = createConversationSearchController({
      clock: clock.clock,
      searchConversations: async (request) => (request.mode === 'roots' && request.lifecycle === 'active' ? ok([hit('a')]) : ok([])),
    });
    controller.update(options({ metadataItems: [metadata('a', { title: 'Needle project' })] }));
    await clock.fire();
    const rows = groupRows(controller.getState().active);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.title).toBe('Needle project');
    expect(rows[0]?.titleRanges).toEqual([[0, 6]]);
    expect(rows[0]?.message?.snippet).toBe('needle in a');
    controller.dispose();
  });

  test('keeps a title-only hit that has no message result in the range', async () => {
    const clock = timers();
    const controller = createConversationSearchController({
      clock: clock.clock,
      searchConversations: async () => ok([]),
    });
    controller.update(options({ metadataItems: [metadata('title-only', { title: 'Needle docs' })] }));
    await clock.fire();
    expect(groupRows(controller.getState().active).map((row) => row.sessionId)).toEqual(['title-only']);
    controller.dispose();
  });

  test('shows only the selected role when the filter narrows the author', async () => {
    const clock = timers();
    const controller = createConversationSearchController({
      clock: clock.clock,
      searchConversations: async (request) => (request.mode === 'roots' && request.lifecycle === 'active'
        ? ok([hit('a'), hit('b')])
        : ok([])),
    });
    controller.update(options({ filter: 'assistant', metadataItems: [metadata('local', { title: 'needle title' })] }));
    await clock.fire();
    const rows = groupRows(controller.getState().active);
    expect(rows.map((row) => row.sessionId)).toEqual(['a', 'b']);
    expect(rows.every((row) => row.message?.role === 'user')).toBe(true);
    controller.dispose();
  });

  test('drops a late response after the query changed', async () => {
    const clock = timers();
    let resolveFirst: (result: SessionSearchResult<ConversationSearchHit>) => void = () => {};
    const first = new Promise<SessionSearchResult<ConversationSearchHit>>((resolve) => { resolveFirst = resolve; });
    let calls = 0;
    const controller = createConversationSearchController({
      clock: clock.clock,
      searchConversations: async () => {
        calls += 1;
        return calls <= 2 ? first : ok([hit('second')]);
      },
    });
    controller.update(options({ query: 'first' }));
    await clock.fire();
    controller.update(options({ query: 'second' }));
    await clock.fire();
    resolveFirst(ok([hit('first')]));
    await flush();
    await flush();
    const rows = groupRows(controller.getState().active);
    expect(rows.map((row) => row.sessionId)).not.toContain('first');
    controller.dispose();
  });

  test('drops a late response after the runtime changed', async () => {
    const clock = timers();
    let runtimeKey = 'one';
    let resolvePending: (result: SessionSearchResult<ConversationSearchHit>) => void = () => {};
    const pending = new Promise<SessionSearchResult<ConversationSearchHit>>((resolve) => { resolvePending = resolve; });
    const controller = createConversationSearchController({
      clock: clock.clock,
      runtimeKey: () => runtimeKey,
      searchConversations: async () => pending,
    });
    controller.update(options());
    await clock.fire();
    runtimeKey = 'two';
    resolvePending(ok([hit('stale-runtime')]));
    await flush();
    await flush();
    expect(groupRows(controller.getState().active).map((row) => row.sessionId)).not.toContain('stale-runtime');
    controller.dispose();
  });

  test('rechecks a building index at most four times', async () => {
    const clock = timers();
    let calls = 0;
    const controller = createConversationSearchController({
      clock: clock.clock,
      searchConversations: async () => { calls += 1; return ok([], { coverage: { state: 'building' }, total: null }); },
    });
    controller.update(options());
    await clock.fire();
    for (let attempt = 0; attempt < 4; attempt += 1) {
      expect(clock.delay()).toBe(500);
      await clock.fire();
    }
    expect(calls).toBe(10);
    expect(clock.pending.size).toBe(0);
    expect(controller.getState().active.status).toBe('building');
    controller.dispose();
  });

  test('reports a partial index and a target failure differently', async () => {
    const clock = timers();
    const partial = createConversationSearchController({
      clock: clock.clock,
      searchConversations: async () => ok([], { coverage: { state: 'partial', reason: 'budget' }, total: null }),
    });
    partial.update(options());
    await clock.fire();
    expect(partial.getState().active.status).toBe('partial');
    partial.dispose();

    const target = createConversationSearchController({
      clock: clock.clock,
      searchConversations: async () => ({ status: 'target-unavailable' }),
    });
    target.update(options());
    await clock.fire();
    expect(target.getState().active.status).toBe('target-unavailable');
    expect(target.getState().archived.status).toBe('target-unavailable');
    target.dispose();
  });

  test('appends the next page and keeps the rows when a cursor expires', async () => {
    const clock = timers();
    let staleNext = false;
    const controller = createConversationSearchController({
      clock: clock.clock,
      searchConversations: async (request) => {
        if (request.mode !== 'roots') return ok([]);
        if (request.lifecycle !== 'active') return ok([]);
        if (!request.cursor) return ok([hit('a')], { nextCursor: 'next' });
        if (staleNext) { staleNext = false; return { status: 'stale' }; }
        return ok([hit('b')]);
      },
    });
    controller.update(options());
    await clock.fire();
    expect(groupRows(controller.getState().active).map((row) => row.sessionId)).toEqual(['a']);

    staleNext = true;
    await controller.loadMore('active');
    expect(controller.getState().active.status).toBe('stale');
    expect(groupRows(controller.getState().active).map((row) => row.sessionId)).toEqual(['a']);
    expect(controller.getState().active.nextCursor).toBe('next');
    controller.dispose();
  });

  test('refresh starts again from the first page', async () => {
    const clock = timers();
    const cursors: Array<string | undefined> = [];
    const controller = createConversationSearchController({
      clock: clock.clock,
      searchConversations: async (request) => {
        if (request.mode !== 'roots') return ok([]);
        cursors.push(request.cursor);
        return ok(request.cursor ? [hit('b')] : [hit('a')], request.cursor ? {} : { nextCursor: 'next' });
      },
    });
    controller.update(options());
    await clock.fire();
    controller.refresh();
    await flush();
    await flush();
    expect(cursors).toContain(undefined);
    expect(groupRows(controller.getState().active).map((row) => row.sessionId)).toEqual(['a']);
    controller.dispose();
  });
});
