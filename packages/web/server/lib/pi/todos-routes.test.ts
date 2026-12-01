import { describe, expect, test } from 'vitest';

import type { SessionEntry } from '@earendil-works/pi-coding-agent';
import type { SessionTodoItem, SessionTodoScope, WireJson, WsErrorCode, WsMethodName } from '@pialo/contracts';

import { PiHostError } from './errors.js';
import { TODO_WRITE_TOOL_NAME } from './todos/branch.js';
import { createSessionTodoService } from './todos/store.js';
import { createSessionTodosRoutes, SESSION_TODOS_METHODS } from './todos-routes.js';

const known = { directory: '/real/project', sessionId: 'ses_a' };

// SAFETY: removed method names are passed on purpose, to prove the route no longer handles them.
const removedMethod = (method: string): WsMethodName => method as WsMethodName;

const todos = (statuses: readonly SessionTodoItem['status'][]): SessionTodoItem[] => statuses.map((status, index) => ({
  content: `Task ${index + 1}`,
  status,
  activeForm: `Working on task ${index + 1}`,
}));

// SAFETY: the fixtures carry the fields the branch helpers read, in the shape of the Pi entry union.
const asEntries = <Value>(value: Value): SessionEntry[] => value as SessionEntry[];

const branchWithWrite = (list: readonly SessionTodoItem[]): SessionEntry[] => asEntries([
  {
    type: 'message',
    id: 'assistant',
    parentId: null,
    timestamp: new Date(0).toISOString(),
    message: { role: 'assistant', content: [{ type: 'toolCall', id: 'call-1', name: TODO_WRITE_TOOL_NAME, arguments: { todos: list } }] },
  },
  {
    type: 'message',
    id: 'result',
    parentId: null,
    timestamp: new Date(0).toISOString(),
    message: {
      role: 'toolResult',
      toolCallId: 'call-1',
      toolName: TODO_WRITE_TOOL_NAME,
      content: [{ type: 'text', text: 'ok' }],
      details: { revision: 1, oldTodos: [], newTodos: list },
      isError: false,
      timestamp: 0,
    },
  },
]);

const createHarness = (options: { known?: boolean; branch?: readonly SessionEntry[] } = {}) => {
  const todoService = createSessionTodoService({
    requireSession: async (scope: SessionTodoScope) => {
      if (options.known === false) throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${scope.sessionId}`);
      return { ...scope, directory: known.directory };
    },
    readBranch: async () => options.branch ?? [],
  });
  const routes = createSessionTodosRoutes({ todoService });
  const call = (method: Parameters<typeof routes.handleRequest>[0], params: WireJson): Promise<WireJson> => routes.handleRequest(method, params);
  return { routes, call };
};

const codeOf = async (run: () => Promise<WireJson>): Promise<WsErrorCode | null> => {
  try {
    await run();
    return null;
  } catch (error) {
    return error instanceof PiHostError ? error.code : 'INTERNAL_ERROR';
  }
};

describe('session todos routes', () => {
  test('handle the read method and nothing else', () => {
    const { routes } = createHarness();

    expect([...SESSION_TODOS_METHODS]).toEqual(['session.todosGet']);
    expect(routes.handles('session.todosGet')).toBe(true);
    expect(routes.handles(removedMethod('session.todosAdd'))).toBe(false);
    expect(routes.handles(removedMethod('session.todosRemove'))).toBe(false);
    expect(routes.handles('session.prompt')).toBe(false);
  });

  test('a read returns the list derived from the session branch', async () => {
    const list = todos(['in_progress', 'pending']);
    const { call } = createHarness({ branch: branchWithWrite(list) });

    await expect(call('session.todosGet', { directory: '/alias/project', sessionId: 'ses_a' })).resolves.toEqual({ revision: 0, todos: list });
  });

  test('a removed method answers UNKNOWN_METHOD', async () => {
    const { routes } = createHarness();
    expect(await codeOf(() => routes.handleRequest(removedMethod('session.todosAdd'), { directory: known.directory, sessionId: 'ses_a', title: 'One' }))).toBe('UNKNOWN_METHOD');
    expect(await codeOf(() => routes.handleRequest(removedMethod('session.todosRemove'), { directory: known.directory, sessionId: 'ses_a', id: 't1' }))).toBe('UNKNOWN_METHOD');
  });

  test('an unknown session answers SESSION_NOT_FOUND', async () => {
    const { call } = createHarness({ known: false });

    expect(await codeOf(() => call('session.todosGet', { directory: known.directory, sessionId: 'ses_a' }))).toBe('SESSION_NOT_FOUND');
  });

  test('invalid parameters answer INVALID_PARAMS', async () => {
    const { call } = createHarness();

    expect(await codeOf(() => call('session.todosGet', { directory: '', sessionId: 'ses_a' }))).toBe('INVALID_PARAMS');
    expect(await codeOf(() => call('session.todosGet', { directory: known.directory, sessionId: 'ses_a', title: 'extra' }))).toBe('INVALID_PARAMS');
  });
});
