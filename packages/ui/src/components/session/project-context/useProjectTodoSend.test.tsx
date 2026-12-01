import { afterAll, beforeEach, expect, mock, test } from 'bun:test';
import React, { act } from 'react';
import { Window } from 'happy-dom';
import type { TodoSendExecution } from '../todoSendExecution';

const dom = new Window();
const descriptors = new Map<string, PropertyDescriptor | undefined>();
for (const [name, value] of Object.entries({
  window: dom,
  document: dom.document,
  HTMLElement: dom.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
})) {
  descriptors.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}

type DirectoryDefaults = { providerId: string; modelId: string; variant?: string | null };

const projectRef = { id: 'project-1', path: '/repo' };
const worktreeDirectory = '/repo/.oc/worktrees/quiet-otter/app';

let directoryDefaults: Record<string, DirectoryDefaults | null> = {};
const resolvedDirectories: string[] = [];
const sends: Array<{ providerID: string; modelID: string; variant?: string | null }> = [];
const savedSelections: string[] = [];
const createdSessions: string[] = [];

const sessionState = {
  currentSessionId: 'session-elsewhere',
  createSession: async (_title: string | undefined, directory: string) => {
    createdSessions.push(directory);
    return { id: 'session-plain', directory };
  },
  initializeNewPialoSession: () => undefined,
  sendMessage: async (
    _content: string,
    providerID: string,
    modelID: string,
    _attachments?: readonly object[],
    _parts?: readonly object[],
    variant?: string | null,
  ) => {
    sends.push({ providerID, modelID, variant });
  },
  setCurrentSession: () => undefined,
};
const selectFrom = <T,>(state: T) => Object.assign(
  <R,>(selector: (value: T) => R): R => selector(state),
  { getState: () => state },
);

mock.module('@/components/ui', () => ({ toast: { success: () => undefined, error: () => undefined } }));
mock.module('@/lib/git/branchNameGenerator', () => ({ generateBranchName: () => 'quiet-otter' }));
mock.module('@/lib/i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));
mock.module('@/lib/magicPrompts', () => ({
  loadMagicPrompts: async () => ({ render: (key: string) => key }),
}));
mock.module('@/lib/worktreeSessionCreator', () => ({
  createWorktreeSessionForNewBranch: async () => ({
    id: 'session-worktree', branch: 'quiet-otter', path: '/repo/.oc/worktrees/quiet-otter', directory: worktreeDirectory,
  }),
}));
mock.module('@/stores/useConfigStore', () => ({
  useConfigStore: selectFrom({
    agents: [],
    resolveDirectoryDefaultSelection: async (directory: string) => {
      resolvedDirectories.push(directory);
      return directoryDefaults[directory] ?? null;
    },
  }),
}));
mock.module('@/stores/useUIStore', () => ({ useUIStore: selectFrom({ setSessionSwitcherOpen: () => undefined }) }));
mock.module('@/sync/input-store', () => ({ useInputStore: selectFrom({ setPendingInputText: () => undefined }) }));
mock.module('@/sync/session-ui-store', () => ({ useSessionUIStore: selectFrom(sessionState) }));
mock.module('@/sync/selection-store', () => ({
  useSelectionStore: {
    getState: () => ({
      saveSessionModelSelection: (sessionId: string, providerId: string, modelId: string) => {
        savedSelections.push(`${sessionId} model ${providerId}/${modelId}`);
      },
    }),
  },
}));

const { createRoot } = await import('react-dom/client');
const { useProjectTodoSend } = await import('./useProjectTodoSend');

type Send = ReturnType<typeof useProjectTodoSend>;

const host = document.createElement('div');
document.body.append(host);
const root = createRoot(host);
let latest: Send | null = null;

function Probe() {
  latest = useProjectTodoSend({ projectRef, canCreateWorktree: true });
  return null;
}

const send = async (kind: 'worktree' | 'session', execution: TodoSendExecution) => {
  await act(async () => root.render(<Probe />));
  await act(async () => {
    if (kind === 'worktree') latest?.sendToNewWorktreeSession('todo-1', 'Fix the bug');
    else latest?.sendToNewSession('todo-1', 'Fix the bug');
  });
  await act(async () => { await latest?.confirmSend(execution); });
};

// What the dialog captured from the composer of another project.
const capturedElsewhere = (picked: TodoSendExecution['picked']): TodoSendExecution => ({
  providerID: 'other', modelID: 'stale-model', variant: 'low', picked,
});

beforeEach(() => {
  directoryDefaults = {};
  resolvedDirectories.length = 0;
  sends.length = 0;
  savedSelections.length = 0;
  createdSessions.length = 0;
});

afterAll(() => {
  act(() => root.unmount());
  for (const [name, descriptor] of descriptors) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
});

test('a new worktree session starts on the defaults of the directory it lands in', async () => {
  directoryDefaults[worktreeDirectory] = { providerId: 'anthropic', modelId: 'claude', variant: 'high' };

  await send('worktree', capturedElsewhere({ model: false, variant: false }));

  expect(resolvedDirectories).toEqual([worktreeDirectory]);
  expect(sends).toEqual([{ providerID: 'anthropic', modelID: 'claude', variant: 'high' }]);
  expect(savedSelections).toEqual(['session-worktree model anthropic/claude']);
});

test('a pick made in the dialog wins over the directory defaults', async () => {
  directoryDefaults[worktreeDirectory] = { providerId: 'anthropic', modelId: 'claude', variant: 'high' };

  await send('worktree', capturedElsewhere({ model: true, variant: false }));

  // The picked model keeps the effort the dialog chose for it.
  expect(sends).toEqual([{ providerID: 'other', modelID: 'stale-model', variant: 'low' }]);
});

test('a session in the project itself sends what the dialog shows', async () => {
  await send('session', capturedElsewhere({ model: false, variant: false }));

  expect(resolvedDirectories).toEqual([]);
  expect(createdSessions).toEqual(['/repo']);
  expect(sends).toEqual([{ providerID: 'other', modelID: 'stale-model', variant: 'low' }]);
});
