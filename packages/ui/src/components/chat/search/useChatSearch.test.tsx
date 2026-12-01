import { describe, expect, test } from 'bun:test';

import type { MessageSearchHit, SearchPage } from '@pialo/contracts';

import type { SessionSearchResult } from '@/lib/search/sessionSearchApi';
import { createChatSearchController } from '@/hooks/useChatSearch';

const hit = (entryId: string): MessageSearchHit => ({
  role: 'user',
  snippet: `needle ${entryId}`,
  timestamp: 1,
  source: { kind: 'parent' },
  target: { kind: 'session', sessionId: 'session', directory: '/repo', entryId },
});

const page = (items: MessageSearchHit[], overrides: Partial<SearchPage<MessageSearchHit>> = {}): SearchPage<MessageSearchHit> => ({
  coverage: { state: 'complete' },
  items,
  total: items.length,
  nextCursor: null,
  ...overrides,
});

const ok = (items: MessageSearchHit[], overrides: Partial<SearchPage<MessageSearchHit>> = {}): SessionSearchResult<MessageSearchHit> => ({
  status: 'ok',
  page: page(items, overrides),
});

const timers = () => {
  let nextId = 0;
  const pending = new Map<number, () => void>();
  return {
    pending,
    clock: {
      schedule: (callback: () => void, delay: number) => {
        const id = ++nextId;
        pending.set(id, callback);
        void delay;
        return () => { pending.delete(id); };
      },
    },
    fire: async () => {
      const first = pending.entries().next().value;
      if (!first) throw new Error('No scheduled search');
      pending.delete(first[0]);
      first[1]();
      await new Promise<void>((resolve) => queueMicrotask(resolve));
      await new Promise<void>((resolve) => queueMicrotask(resolve));
    },
  };
};

describe('chat search controller', () => {
  test('debounces the single-session query and navigates message hits', async () => {
    const clock = timers();
    const navigated: string[] = [];
    const calls: unknown[] = [];
    const controller = createChatSearchController({
      clock: clock.clock,
      searchSessionMessages: async (sessionId, request) => {
        calls.push({ sessionId, request });
        return ok([hit('one'), hit('two')]);
      },
      onNavigate: (message) => {
        navigated.push(message.target.kind === 'session' ? message.target.entryId : '');
        return true;
      },
    });
    controller.setSession('session', '/repo');
    controller.open();
    controller.setQuery('needle');
    expect(clock.pending.size).toBe(1);
    await clock.fire();
    expect(calls).toHaveLength(1);
    expect(controller.getState().hits.map((message) => message.target.entryId)).toEqual(['one', 'two']);
    expect(controller.getState().index).toBe(0);
    expect(navigated).toEqual(['one']);

    await controller.next();
    expect(controller.getState().index).toBe(1);
    await controller.next();
    expect(controller.getState().index).toBe(0);
    await controller.previous();
    expect(controller.getState().index).toBe(1);
    controller.dispose();
  });

  test('loads the next page before wrapping past the last hit', async () => {
    const clock = timers();
    const cursors: Array<string | undefined> = [];
    const controller = createChatSearchController({
      clock: clock.clock,
      searchSessionMessages: async (_sessionId, request) => {
        cursors.push(request.cursor);
        return request.cursor
          ? ok([hit('two')])
          : ok([hit('one')], { nextCursor: 'next' });
      },
      onNavigate: () => true,
    });
    controller.setSession('session', '/repo');
    controller.open();
    controller.setQuery('needle');
    await clock.fire();
    await controller.next();
    expect(cursors).toEqual([undefined, 'next']);
    expect(controller.getState().hits.map((message) => message.target.entryId)).toEqual(['one', 'two']);
    expect(controller.getState().index).toBe(1);
    controller.dispose();
  });

  test('drops a late response after the session changed', async () => {
    const clock = timers();
    let resolveOld: (result: SessionSearchResult<MessageSearchHit>) => void = () => {};
    const old = new Promise<SessionSearchResult<MessageSearchHit>>((resolve) => { resolveOld = resolve; });
    let calls = 0;
    const controller = createChatSearchController({
      clock: clock.clock,
      searchSessionMessages: async () => {
        calls += 1;
        return calls === 1 ? old : ok([hit('new')]);
      },
      onNavigate: () => true,
    });
    controller.setSession('old', '/old');
    controller.open();
    controller.setQuery('needle');
    await clock.fire();
    controller.setSession('new', '/new');
    resolveOld(ok([hit('old')]));
    await new Promise<void>((resolve) => queueMicrotask(resolve));
    expect(controller.getState().hits.map((message) => message.target.entryId)).not.toContain('old');
    controller.dispose();
  });

  test('reports partial coverage and a missing target distinctly', async () => {
    const clock = timers();
    const partial = createChatSearchController({
      clock: clock.clock,
      searchSessionMessages: async () => ok([hit('one')], { coverage: { state: 'partial', reason: 'read-failed' }, total: null }),
      onNavigate: () => true,
    });
    partial.setSession('session', '/repo');
    partial.open();
    partial.setQuery('needle');
    await clock.fire();
    expect(partial.getState().status).toBe('partial');
    partial.dispose();

    const missing = createChatSearchController({
      clock: clock.clock,
      searchSessionMessages: async () => ok([hit('gone')]),
      onNavigate: () => false,
    });
    missing.setSession('session', '/repo');
    missing.open();
    missing.setQuery('needle');
    await clock.fire();
    expect(missing.getState().status).toBe('target-unavailable');
    missing.dispose();
  });
});
