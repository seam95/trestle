import { afterEach, describe, expect, test } from 'bun:test';

import type { SearchMessageTarget } from '@pialo/contracts';

import { switchRuntimeEndpoint } from '@/lib/runtime-switch';
import { createSearchNavigator } from './searchNavigation';
import {
  peekSubagentFocus,
  releaseSubagentFocus,
  requestSubagentFocus,
} from './subagentFocus';

afterEach(() => {
  releaseSubagentFocus();
});

describe('search navigation', () => {
  test('opens an ownWork hit with its own directory and entry id', async () => {
    const calls: Array<{ sessionId: string; options: unknown }> = [];
    const navigator = createSearchNavigator({
      openSession: async (sessionId, options) => { calls.push({ sessionId, options }); },
      requestSubagentFocus: () => {},
    });
    const target: SearchMessageTarget = { kind: 'session', sessionId: 'own-work-b', directory: '/worktree-b', entryId: 'entry-1' };

    await navigator.openSearchTarget(target, ' needle ');

    expect(calls).toEqual([{ sessionId: 'own-work-b', options: { directory: '/worktree-b', messageId: 'entry-1' } }]);
  });

  test('opens a subagent hit through its direct owner and publishes the child target', async () => {
    const events: unknown[] = [];
    const navigator = createSearchNavigator({
      openSession: async (sessionId, options) => { events.push({ sessionId, options }); },
      requestSubagentFocus: (input) => { events.push(input); },
      openSubagentTab: (directory, ownerSessionId, childSessionId) => {
        events.push({ directory, ownerSessionId, childSessionId });
      },
    });
    const target: SearchMessageTarget = {
      kind: 'subagent',
      ownerSessionId: 'owner-b',
      ownerDirectory: '/worktree-b',
      childSessionId: 'child-c',
      entryId: 'entry-2',
    };

    await navigator.openSearchTarget(target, 'needle');

    expect(events).toEqual([
      { sessionId: 'owner-b', options: { directory: '/worktree-b' } },
      { directory: '/worktree-b', ownerSessionId: 'owner-b', childSessionId: 'child-c' },
      {
        ownerSessionId: 'owner-b',
        ownerDirectory: '/worktree-b',
        childSessionId: 'child-c',
        entryId: 'entry-2',
        query: 'needle',
      },
    ]);
  });

  test('a focus request from another runtime cannot reach the current window', () => {
    switchRuntimeEndpoint({ apiBaseUrl: 'http://one.test', runtimeKey: 'one' });
    requestSubagentFocus({
      ownerSessionId: 'owner',
      ownerDirectory: '/owner',
      childSessionId: 'child',
      entryId: 'entry',
    });
    expect(peekSubagentFocus()?.runtimeKey).toBe('one');

    switchRuntimeEndpoint({ apiBaseUrl: 'http://two.test', runtimeKey: 'two' });
    expect(peekSubagentFocus()).toBeNull();
  });
});
