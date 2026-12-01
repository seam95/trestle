import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { applyBackgroundShellEvents, resetBackgroundShells } from '@/sync/background-shells';
import { replaceGlobalSessionStatusById, setSessionParentResolver, useFirstSessionWithOpenTurn } from '@/sync/global-session-status';
import { installHookTestDom } from '../test-utils/testDom';

// A worktree row counts time for this session: an idle one its background work
// holds must read as running, or the row pairs a busy mark with a finished time.
const SESSIONS = ['first', 'second'];

const reset = () => {
  replaceGlobalSessionStatusById(new Map());
  resetBackgroundShells();
  setSessionParentResolver(() => undefined);
};

let dom: ReturnType<typeof installHookTestDom>;
let root: ReturnType<typeof createRoot>;
let found: string | null;

const Harness = () => {
  found = useFirstSessionWithOpenTurn(SESSIONS);
  return null;
};

beforeEach(async () => {
  reset();
  dom = installHookTestDom();
  root = createRoot(dom.container);
  await act(async () => root.render(<Harness />));
  expect(found).toBeNull();
});

afterEach(async () => {
  await act(async () => root.unmount());
  dom.restore();
  reset();
});

test('a session running or holding a running subagent is found', async () => {
  await act(async () => replaceGlobalSessionStatusById(new Map([['second', { directory: '/repo', status: { type: 'busy' } }]])));
  expect(found).toBe('second');

  await act(async () => {
    setSessionParentResolver((id) => (id === 'child' ? 'first' : undefined));
    replaceGlobalSessionStatusById(new Map([['child', { directory: '/repo', status: { type: 'busy' } }]]));
  });
  expect(found).toBe('first');
});

test('an idle session waiting on a command is found', async () => {
  await act(async () => applyBackgroundShellEvents('/repo', [{
    type: 'shell.started',
    properties: { shell: { id: 'sh_1', sessionID: 'second', command: 'sleep 300', file: '/tmp/sh_1.out', startedAt: 1 } },
  }]));
  expect(found).toBe('second');
  await act(async () => resetBackgroundShells());
  expect(found).toBeNull();

});
