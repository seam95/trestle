import { beforeEach, describe, expect, test } from 'vitest';

import type { SessionEntry, ToolDefinition } from '@earendil-works/pi-coding-agent';
import type { SessionTodoItem, SessionTodosChangedPush, WsChannel, WsPushData } from '@pialo/contracts';

import type { TodosExtensionApi } from './extensions/todos.js';
import type { SessionDisk } from './session-disk.js';
import type { SessionLifecycle } from './session-lifecycle.js';
import { TODO_WRITE_TOOL_NAME } from './todos/branch.js';
import { createTodosHost, type TodosHost, type TodosHostOptions } from './todos-host.js';

const project = '/real/project';
const alias = '/alias/project';
const pushes: Array<{ channel: WsChannel; data: SessionTodosChangedPush }> = [];

type ToolResult = { isError?: boolean; details: unknown };

const todos = (statuses: readonly SessionTodoItem['status'][]): SessionTodoItem[] => statuses.map((status, index) => ({
  content: `Task ${index + 1}`,
  status,
  activeForm: `Working on task ${index + 1}`,
}));

// SAFETY: the fixtures carry the fields the host reads, in the shape of the Pi entry union.
const asEntry = <Value>(value: Value): SessionEntry[] => value as SessionEntry[];
// SAFETY: the stub implements exactly the lifecycle methods the host calls.
const asLifecycle = <Value>(value: Value): Pick<SessionLifecycle, 'get' | 'isDeleted' | 'pendingDeletion'> => value as Pick<SessionLifecycle, 'get' | 'isDeleted' | 'pendingDeletion'>;
// SAFETY: the stub implements exactly the disk methods the host calls.
const asSessionDisk = <Value>(value: Value): Pick<SessionDisk, 'directoryOf' | 'normalizeDirectory' | 'readSessionBranch'> => value as Pick<SessionDisk, 'directoryOf' | 'normalizeDirectory' | 'readSessionBranch'>;

const branchWithWrite = (list: readonly SessionTodoItem[]): SessionEntry[] => asEntry([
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

const standInPi = (tools: Map<string, ToolDefinition>): TodosExtensionApi => ({
  registerTool: (tool) => { tools.set(tool.name, tool); },
  on: () => undefined,
  getActiveTools: () => [...tools.keys()],
  getAllTools: () => [...tools.keys()].map((name) => ({ name })),
  setActiveTools: () => undefined,
  appendEntry: () => undefined,
});

const registeredToolNames = (extension: (pi: TodosExtensionApi) => void): string[] => {
  const tools = new Map<string, ToolDefinition>();
  extension(standInPi(tools));
  return [...tools.keys()];
};

const writeToolOf = (extension: (pi: TodosExtensionApi) => void) => {
  const tools = new Map<string, ToolDefinition>();
  extension(standInPi(tools));
  return async (list: readonly SessionTodoItem[]): Promise<ToolResult> => {
    const tool = tools.get(TODO_WRITE_TOOL_NAME);
    if (!tool) throw new Error(`${TODO_WRITE_TOOL_NAME} was not registered`);
    // SAFETY: the test supplies arguments that the tool schema validates and no execution context is read.
    return tool.execute('call-1', { todos: list } as never, undefined, undefined, undefined as never) as Promise<ToolResult>;
  };
};

interface HostOptions {
  active?: boolean;
  branch?: SessionEntry[];
  coldBranch?: SessionEntry[];
  deleted?: boolean;
  isToolEnabled?: () => Promise<boolean>;
  publish?: (channel: WsChannel, data: WsPushData) => void;
}

const createHost = (options: HostOptions = {}) => {
  const state = {
    active: options.active ?? true,
    deleted: options.deleted ?? false,
    branch: options.branch ?? [],
    coldBranch: options.coldBranch ?? [],
    opened: 0,
  };
  const lifecycle = asLifecycle({
    get: (sessionId: string) => (state.active && sessionId === 'ses_a' ? { session: { sessionManager: { getBranch: () => state.branch } } } : undefined),
    isDeleted: (sessionId: string) => state.deleted && sessionId === 'ses_a',
    pendingDeletion: () => null,
  });
  const sessionDisk = asSessionDisk({
    normalizeDirectory: async (directory: string) => directory,
    directoryOf: async (sessionId: string, directory: string) => {
      if (state.deleted || sessionId !== 'ses_a') return null;
      const requested = directory === alias ? project : directory;
      return requested === project ? project : null;
    },
    readSessionBranch: async () => {
      state.opened += 1;
      return state.coldBranch;
    },
  });
  const hostOptions: TodosHostOptions = {
    lifecycle,
    sessionDisk,
    publish: options.publish ?? ((channel, data) => {
      // SAFETY: the host publishes only the session todos channel, whose payload is this push type.
      pushes.push({ channel, data: data as SessionTodosChangedPush });
    }),
  };
  if (options.isToolEnabled) hostOptions.isToolEnabled = options.isToolEnabled;
  const host: TodosHost = createTodosHost(hostOptions);
  return { host, state };
};

beforeEach(() => {
  pushes.length = 0;
});

describe('the todos host', () => {
  test('one service backs both the routes and the agent tools', async () => {
    const list = todos(['pending']);
    const { host } = createHost({ active: false, coldBranch: branchWithWrite(list) });

    const read = await host.routes.handleRequest('session.todosGet', { directory: alias, sessionId: 'ses_a' });
    expect(read).toEqual({ revision: 0, todos: list });

    const write = writeToolOf(host.extension('ses_a', project));
    await write(todos(['in_progress']));

    await expect(host.routes.handleRequest('session.todosGet', { directory: project, sessionId: 'ses_a' })).resolves.toEqual({
      revision: 1,
      todos: todos(['in_progress']),
    });
  });

  test('the agent extension registers the single TodoWrite tool', () => {
    const { host } = createHost();
    expect(registeredToolNames(host.extension('ses_a', project))).toEqual([TODO_WRITE_TOOL_NAME]);
  });

  test('the agent tools are off while the setting is off, and the panel can still read', async () => {
    const list = todos(['pending']);
    const { host } = createHost({ active: false, coldBranch: branchWithWrite(list), isToolEnabled: async () => false });
    const write = writeToolOf(host.extension('ses_a', project));

    await expect(write(todos(['in_progress']))).resolves.toMatchObject({ isError: true });
    await expect(host.routes.handleRequest('session.todosGet', { directory: project, sessionId: 'ses_a' })).resolves.toEqual({ revision: 0, todos: list });
  });

  test('a write is published on the session todos channel with the resolved directory', async () => {
    const { host } = createHost({ active: false });
    const write = writeToolOf(host.extension('ses_a', alias));

    await write(todos(['in_progress']));

    expect(pushes).toEqual([{
      channel: 'session.todosChanged',
      data: { directory: project, sessionId: 'ses_a', revision: 1, todos: todos(['in_progress']) },
    }]);
  });

  test('nothing is published when nothing is committed', async () => {
    const { host } = createHost();

    await host.routes.handleRequest('session.todosGet', { directory: project, sessionId: 'ses_a' });

    expect(pushes).toEqual([]);
  });

  test('a publish that throws does not turn the committed write into a failure', async () => {
    const { host } = createHost({ active: false, publish: () => { throw new Error('socket gone'); } });
    const write = writeToolOf(host.extension('ses_a', project));

    await expect(write(todos(['in_progress']))).resolves.toMatchObject({ details: { revision: 1 } });
    await expect(host.todoService.read({ directory: project, sessionId: 'ses_a' })).resolves.toMatchObject({ revision: 1 });
  });

  test('a deleted session answers SESSION_NOT_FOUND on the routes and cannot be written', async () => {
    const { host } = createHost({ deleted: true });
    const write = writeToolOf(host.extension('ses_a', project));

    await expect(host.routes.handleRequest('session.todosGet', { directory: project, sessionId: 'ses_a' })).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' });
    await expect(write(todos(['pending']))).resolves.toMatchObject({ isError: true });
    expect(pushes).toEqual([]);
  });

  test('forgetting a session clears the cached list', async () => {
    const { host, state } = createHost({ active: false, coldBranch: branchWithWrite(todos(['pending'])) });
    await host.todoService.read({ directory: project, sessionId: 'ses_a' });

    await host.forgetSession('ses_a');
    state.coldBranch = branchWithWrite(todos(['in_progress']));
    await host.forgetSession('ses_a');

    await expect(host.todoService.read({ directory: project, sessionId: 'ses_a' })).resolves.toEqual({ revision: 0, todos: todos(['in_progress']) });
  });

  test('an active session reads the live branch without opening the disk', async () => {
    const list = todos(['in_progress']);
    const { host, state } = createHost({ branch: branchWithWrite(list) });

    await expect(host.todoService.read({ directory: project, sessionId: 'ses_a' })).resolves.toEqual({ revision: 0, todos: list });
    expect(state.opened).toBe(0);
  });

  test('a session that is not active opens its manager from disk', async () => {
    const list = todos(['pending']);
    const { host, state } = createHost({ active: false, coldBranch: branchWithWrite(list) });

    await expect(host.todoService.read({ directory: project, sessionId: 'ses_a' })).resolves.toEqual({ revision: 0, todos: list });
    expect(state.opened).toBe(1);
  });
});
