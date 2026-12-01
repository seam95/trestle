import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import type { SessionEntry } from '@earendil-works/pi-coding-agent';
import type { SessionTodoItem, SessionTodosChangedPush, SessionTodoScope } from '@pialo/contracts';

import { TODO_WRITE_TOOL_NAME } from './branch.js';
import { createSessionTodoService, type SessionTodoService } from './store.js';

const scopeOf = (sessionId = 'ses_a'): SessionTodoScope => ({ directory: '/project', sessionId });

const todos = (statuses: readonly SessionTodoItem['status'][]): SessionTodoItem[] => statuses.map((status, index) => ({
  content: `Task ${index + 1}`,
  status,
  activeForm: `Working on task ${index + 1}`,
}));

let sequence = 0;

// SAFETY: the fixtures carry the fields the branch helpers read, in the shape of the Pi entry union.
const asEntries = <Value>(value: Value): SessionEntry[] => value as SessionEntry[];

const branchWithWrite = (list: readonly SessionTodoItem[]): SessionEntry[] => {
  const callId = `call-${sequence += 1}`;
  return asEntries([
    {
      type: 'message',
      id: `assistant-${callId}`,
      parentId: null,
      timestamp: new Date(0).toISOString(),
      message: {
        role: 'assistant',
        content: [{ type: 'toolCall', id: callId, name: TODO_WRITE_TOOL_NAME, arguments: { todos: list } }],
      },
    },
    {
      type: 'message',
      id: `result-${callId}`,
      parentId: null,
      timestamp: new Date(0).toISOString(),
      message: {
        role: 'toolResult',
        toolCallId: callId,
        toolName: TODO_WRITE_TOOL_NAME,
        content: [{ type: 'text', text: 'ok' }],
        details: { revision: 1, oldTodos: [], newTodos: list },
        isError: false,
        timestamp: 0,
      },
    },
  ]);
};

interface Harness {
  service: SessionTodoService;
  pushes: SessionTodosChangedPush[];
  branchReads: () => number;
  setBranch: (branch: readonly SessionEntry[]) => void;
  setDeleted: (deleted: boolean) => void;
}

const createHarness = (options: { onChanged?: (snapshot: SessionTodosChangedPush) => void } = {}): Harness => {
  const pushes: SessionTodosChangedPush[] = [];
  let branch: readonly SessionEntry[] = [];
  let reads = 0;
  let deleted = false;
  const service = createSessionTodoService({
    requireSession: async (requested) => ({ ...requested, directory: '/real/project' }),
    assertSessionAvailable: () => {
      if (deleted) throw new Error('SESSION_NOT_FOUND');
    },
    readBranch: async () => {
      reads += 1;
      return branch;
    },
    onChanged: (snapshot) => {
      pushes.push(snapshot);
      options.onChanged?.(snapshot);
    },
  });
  return {
    service,
    pushes,
    branchReads: () => reads,
    setBranch: (next) => { branch = next; },
    setDeleted: (value) => { deleted = value; },
  };
};

describe('reading a session todo list', () => {
  test('a cold read derives the list once and caches it without pushing', async () => {
    const harness = createHarness();
    const list = todos(['pending', 'in_progress']);
    harness.setBranch(branchWithWrite(list));

    const first = await harness.service.read(scopeOf());
    const second = await harness.service.read(scopeOf());

    expect(first).toEqual({ revision: 0, todos: list });
    expect(second).toEqual(first);
    expect(harness.branchReads()).toBe(1);
    expect(harness.pushes).toEqual([]);
  });

  test('an empty branch reads as an empty list', async () => {
    const harness = createHarness();
    await expect(harness.service.read(scopeOf())).resolves.toEqual({ revision: 0, todos: [] });
  });
});

describe('writing a session todo list', () => {
  test('a write replaces the whole list and reports both versions', async () => {
    const harness = createHarness();
    const first = todos(['in_progress', 'pending']);
    const second = todos(['completed', 'in_progress']);

    const written = await harness.service.write(scopeOf(), first);
    const rewritten = await harness.service.write(scopeOf(), second);

    expect(written).toEqual({ revision: 1, oldTodos: [], newTodos: first, activeTodos: first });
    expect(rewritten).toEqual({ revision: 2, oldTodos: first, newTodos: second, activeTodos: second });
    expect(harness.pushes).toEqual([
      { directory: '/real/project', sessionId: 'ses_a', revision: 1, todos: first },
      { directory: '/real/project', sessionId: 'ses_a', revision: 2, todos: second },
    ]);
  });

  test('a fully completed write keeps the list in the result and clears the pushed list', async () => {
    const harness = createHarness();
    const list = todos(['completed', 'completed']);

    const written = await harness.service.write(scopeOf(), list);

    expect(written.newTodos).toEqual(list);
    expect(written.activeTodos).toEqual([]);
    expect(harness.pushes.at(-1)?.todos).toEqual([]);
    await expect(harness.service.read(scopeOf())).resolves.toEqual({ revision: 1, todos: [] });
  });

  test('a write with the same contents keeps the revision', async () => {
    const harness = createHarness();
    const list = todos(['pending']);

    await harness.service.write(scopeOf(), list);
    const repeated = await harness.service.write(scopeOf(), list);

    expect(repeated.revision).toBe(1);
    expect(harness.pushes).toHaveLength(1);
  });

  test('concurrent writes queue per session and push in commit order', async () => {
    const harness = createHarness();
    const first = todos(['pending']);
    const second = todos(['in_progress']);
    const third = todos(['completed']);

    const results = await Promise.all([
      harness.service.write(scopeOf(), first),
      harness.service.write(scopeOf(), second),
      harness.service.write(scopeOf(), third),
    ]);

    expect(results.map((result) => result.revision)).toEqual([1, 2, 3]);
    expect(harness.pushes.map((push) => push.revision)).toEqual([1, 2, 3]);
    expect(results.map((result) => result.oldTodos)).toEqual([[], first, second]);
  });

  test('a failing push subscriber does not fail the write', async () => {
    const harness = createHarness({ onChanged: () => { throw new Error('subscriber down'); } });

    await expect(harness.service.write(scopeOf(), todos(['pending']))).resolves.toMatchObject({ revision: 1 });
  });

  test('a session being deleted rejects the write and pushes nothing', async () => {
    const harness = createHarness();
    harness.setDeleted(true);

    await expect(harness.service.write(scopeOf(), todos(['pending']))).rejects.toThrow('SESSION_NOT_FOUND');
    expect(harness.pushes).toEqual([]);
  });
});

describe('syncing a session todo list from a branch', () => {
  test('a changed branch bumps the revision and pushes, an identical one does not', async () => {
    const harness = createHarness();
    const first = branchWithWrite(todos(['in_progress']));
    const second = branchWithWrite(todos(['completed', 'pending']));

    const synced = await harness.service.syncFromBranch(scopeOf(), first);
    const repeated = await harness.service.syncFromBranch(scopeOf(), first);
    const changed = await harness.service.syncFromBranch(scopeOf(), second);

    expect(synced.revision).toBe(1);
    expect(repeated.revision).toBe(1);
    expect(changed.revision).toBe(2);
    expect(harness.pushes.map((push) => push.revision)).toEqual([1, 2]);
  });

  test('syncing a branch that finishes every item clears the list', async () => {
    const harness = createHarness();

    await harness.service.syncFromBranch(scopeOf(), branchWithWrite(todos(['pending'])));
    await harness.service.syncFromBranch(scopeOf(), branchWithWrite(todos(['completed'])));

    expect(harness.pushes.at(-1)?.todos).toEqual([]);
  });
});

describe('deleting a session', () => {
  test('the cache is cleared and a later read derives from the branch again', async () => {
    const harness = createHarness();
    harness.setBranch(branchWithWrite(todos(['pending'])));
    await harness.service.read(scopeOf());
    expect(harness.branchReads()).toBe(1);

    await harness.service.deleteSession('ses_a');
    harness.setBranch([]);
    await harness.service.read(scopeOf());

    expect(harness.branchReads()).toBe(2);
  });

  test('deleting waits for an in-flight write', async () => {
    const harness = createHarness();
    const pending = harness.service.write(scopeOf(), todos(['pending']));

    await harness.service.deleteSession('ses_a');
    await expect(pending).resolves.toMatchObject({ revision: 1 });
    harness.setBranch([]);
    await expect(harness.service.read(scopeOf())).resolves.toEqual({ revision: 0, todos: [] });
  });
});

describe('storage', () => {
  let dataDir = '';

  beforeEach(() => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-todos-store-'));
  });

  afterEach(() => {
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  test('a session todo list leaves no files on disk', async () => {
    const harness = createHarness();
    harness.setBranch(branchWithWrite(todos(['pending'])));

    await harness.service.read(scopeOf());
    await harness.service.write(scopeOf(), todos(['in_progress']));
    await harness.service.deleteSession('ses_a');

    expect(fs.existsSync(path.join(dataDir, 'session-todos'))).toBe(false);
  });
});
