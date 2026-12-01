import type { AgentToolResult, ToolDefinition } from '@earendil-works/pi-coding-agent';
import { SESSION_TODO_STATUSES, type SessionTodoItem, type SessionTodoScope } from '@pialo/contracts';

import { todoWriteInputSchema } from './branch.js';
import type { SessionTodoService } from './store.js';

export const SESSION_TODO_TOOLS = ['TodoWrite'] as const;
export type SessionTodoToolName = (typeof SESSION_TODO_TOOLS)[number];

export const TODO_WRITE_SUCCESS_TEXT = 'Todos have been modified successfully. Ensure that you continue to use the todo list to track your progress. Please proceed with the current tasks if applicable';

export interface TodoWriteToolDetails {
  revision: number;
  oldTodos: SessionTodoItem[];
  newTodos: SessionTodoItem[];
}

const TODO_WRITE_DESCRIPTION = [
  'Track the work of this session with one todo list.',
  'Use it for complex work that needs three or more steps, for multi-step tasks with subtasks, and whenever the user asks for a list of tasks.',
  'Skip it for a single straightforward step or a pure question.',
  'Every item has three fields: content is the task in imperative form, status is pending, in_progress or completed, and activeForm is the same task in present continuous form.',
  'Send the complete list on every call; it replaces the previous list.',
  'Keep exactly one item in_progress at a time, mark it completed as soon as the work is done instead of batching completions, keep an item in_progress while it is blocked or an error needs attention, and remove items that are no longer relevant.',
].join(' ');

// SAFETY: the JSON Schema has the object shape Pi expects for tool parameters, and Zod validates every call at runtime.
const PARAMETERS = {
  type: 'object',
  properties: {
    todos: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          content: { type: 'string' },
          status: { type: 'string', enum: [...SESSION_TODO_STATUSES] },
          activeForm: { type: 'string' },
        },
        required: ['content', 'status', 'activeForm'],
        additionalProperties: false,
      },
    },
  },
  required: ['todos'],
  additionalProperties: false,
} as ToolDefinition['parameters'];

export interface TodoToolApi {
  registerTool(tool: ToolDefinition): void;
}

export interface TodoToolDependencies {
  scope: SessionTodoScope;
  todoService: Pick<SessionTodoService, 'write'>;
  isEnabled: () => Promise<boolean>;
}

type ToolResult = AgentToolResult<TodoWriteToolDetails | { error: string }>;

const failure = (message: string): ToolResult => ({
  content: [{ type: 'text', text: message }],
  details: { error: message },
  isError: true,
});

export function registerSessionTodoTools(pi: TodoToolApi, dependencies: TodoToolDependencies): void {
  pi.registerTool({
    name: 'TodoWrite',
    label: 'Write todos',
    description: TODO_WRITE_DESCRIPTION,
    parameters: PARAMETERS,
    executionMode: 'sequential',
    async execute(_toolCallId, rawArguments) {
      if (!(await dependencies.isEnabled())) return failure('TodoWrite is turned off in settings.');
      const parsed = todoWriteInputSchema.safeParse(rawArguments);
      if (!parsed.success) return failure(parsed.error.issues.map((issue) => issue.message).join('; '));
      try {
        const written = await dependencies.todoService.write(dependencies.scope, parsed.data.todos);
        return {
          content: [{ type: 'text', text: TODO_WRITE_SUCCESS_TEXT }],
          details: { revision: written.revision, oldTodos: written.oldTodos, newTodos: written.newTodos },
        };
      } catch (error) {
        return failure(error instanceof Error ? error.message : String(error));
      }
    },
  });
}
