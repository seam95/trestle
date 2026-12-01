import { describe, expect, test } from 'vitest';

import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import type { SessionTodoItem, SessionTodoScope } from '@pialo/contracts';

import type { SessionTodoWriteResult } from './store.js';
import { registerSessionTodoTools, SESSION_TODO_TOOLS, TODO_WRITE_SUCCESS_TEXT, type TodoWriteToolDetails } from './tools.js';

type ToolResult = { content: Array<{ type: string; text?: string }>; details: TodoWriteToolDetails | { error: string }; isError?: boolean };

const scope: SessionTodoScope = { directory: '/project', sessionId: 'ses_a' };

const todos = (statuses: readonly SessionTodoItem['status'][]): SessionTodoItem[] => statuses.map((status, index) => ({
  content: `Task ${index + 1}`,
  status,
  activeForm: `Working on task ${index + 1}`,
}));

type ToolArguments = Parameters<ToolDefinition['execute']>[1];

interface Harness {
  tools: ToolDefinition[];
  writes: Array<{ scope: SessionTodoScope; todos: readonly SessionTodoItem[] }>;
  call: (args: ToolArguments) => Promise<ToolResult>;
  setEnabled: (enabled: boolean) => void;
}

const createHarness = (): Harness => {
  const tools: ToolDefinition[] = [];
  const writes: Harness['writes'] = [];
  const state = { enabled: true };
  const todoService = {
    write: async (requested: SessionTodoScope, list: readonly SessionTodoItem[]): Promise<SessionTodoWriteResult> => {
      writes.push({ scope: requested, todos: list });
      return { revision: 7, oldTodos: [], newTodos: [...list], activeTodos: list.some((todo) => todo.status !== 'completed') ? [...list] : [] };
    },
  };
  registerSessionTodoTools(
    { registerTool: (tool: ToolDefinition) => { tools.push(tool); } },
    { scope, todoService, isEnabled: async () => state.enabled },
  );
  const call = async (args: ToolArguments): Promise<ToolResult> => {
    const [tool] = tools;
    if (!tool) throw new Error('TodoWrite was not registered');
    // SAFETY: the tests supply arguments that the tool schema validates and no execution context is read.
    return tool.execute('call-1', args as never, undefined, undefined, undefined as never) as Promise<ToolResult>;
  };
  return { tools, writes, call, setEnabled: (enabled) => { state.enabled = enabled; } };
};

const textOf = (result: ToolResult): string => result.content.map((part) => part.text ?? '').join('\n');

describe('the TodoWrite tool', () => {
  test('registers exactly one sequential tool with a flat list parameter', () => {
    const { tools } = createHarness();

    expect(SESSION_TODO_TOOLS).toEqual(['TodoWrite']);
    expect(tools.map((tool) => [tool.name, tool.executionMode])).toEqual([['TodoWrite', 'sequential']]);
    expect(tools[0]?.parameters).toMatchObject({
      type: 'object',
      required: ['todos'],
      properties: {
        todos: {
          type: 'array',
          items: {
            type: 'object',
            required: ['content', 'status', 'activeForm'],
            properties: { status: { enum: ['pending', 'in_progress', 'completed'] } },
          },
        },
      },
    });
  });

  test('a valid write stores the whole list and reports both versions', async () => {
    const { call } = createHarness();
    const list = todos(['in_progress', 'pending']);

    const result = await call({ todos: list });

    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toBe(TODO_WRITE_SUCCESS_TEXT);
    expect(result.details).toEqual({ revision: 7, oldTodos: [], newTodos: list });
  });

  test('a fully completed write keeps every item in the details', async () => {
    const { call, writes } = createHarness();
    const list = todos(['completed', 'completed']);

    const result = await call({ todos: list });

    expect(writes[0]?.todos).toEqual(list);
    expect(result.details).toEqual({ revision: 7, oldTodos: [], newTodos: list });
  });

  test.each([
    ['a missing activeForm', { todos: [{ content: 'Task', status: 'pending' }] }],
    ['an empty content', { todos: [{ content: '   ', status: 'pending', activeForm: 'Working' }] }],
    ['an old status', { todos: [{ content: 'Task', status: 'done', activeForm: 'Working' }] }],
    ['an extra field', { todos: [{ content: 'Task', status: 'pending', activeForm: 'Working', id: 't1' }] }],
  ])('%s is rejected without writing', async (_label: string, args: ToolArguments) => {
    const { call, writes } = createHarness();

    const result = await call(args);

    expect(result.isError).toBe(true);
    expect(writes).toEqual([]);
  });

  test('a disabled setting rejects the call without writing', async () => {
    const harness = createHarness();
    harness.setEnabled(false);

    const result = await harness.call({ todos: todos(['pending']) });

    expect(result.isError).toBe(true);
    expect(harness.writes).toEqual([]);
  });
});
