import type { JsonValue } from '@earendil-works/pi-ai';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';
import { SESSION_TODO_STATUSES, type SessionTodoItem } from '@pialo/contracts';
import { z } from 'zod';

export const TODO_WRITE_TOOL_NAME = 'TodoWrite';
export const TODO_REMINDER_CUSTOM_TYPE = 'pialo-todo-reminder';
export const TODO_CARRYOVER_CUSTOM_TYPE = 'pialo-todo-carryover';
export const TODO_REMINDER_TURNS_SINCE_WRITE = 10;
export const TODO_REMINDER_TURNS_BETWEEN = 10;

export const sessionTodoItemSchema = z.object({
  content: z.string().trim().min(1),
  status: z.enum(SESSION_TODO_STATUSES),
  activeForm: z.string().trim().min(1),
}).strict();

export const todoWriteInputSchema = z.object({
  todos: z.array(sessionTodoItemSchema),
}).strict();

const resultDetailsSchema = z.object({ newTodos: z.array(sessionTodoItemSchema) });

type EntryMessage = Extract<SessionEntry, { type: 'message' }>['message'];
type ToolResultEntryMessage = Extract<EntryMessage, { role: 'toolResult' }>;

const assistantCallsTodoWrite = (message: EntryMessage): boolean => {
  if (message.role !== 'assistant') return false;
  return message.content.some((part) => part.type === 'toolCall' && part.name === TODO_WRITE_TOOL_NAME);
};

const todosFromResultDetails = (details: JsonValue | undefined): SessionTodoItem[] | null => {
  const parsed = resultDetailsSchema.safeParse(details);
  return parsed.success ? parsed.data.newTodos : null;
};

const todosFromNestedCalls = (message: ToolResultEntryMessage): SessionTodoItem[] | null => {
  const calls = message.nestedCalls?.calls ?? [];
  for (let index = calls.length - 1; index >= 0; index -= 1) {
    const call = calls[index];
    if (!call || call.name !== TODO_WRITE_TOOL_NAME || call.status !== 'ok') continue;
    const parsed = todoWriteInputSchema.safeParse(call.arguments);
    if (parsed.success) return parsed.data.todos;
  }
  return null;
};

const todosFromToolCall = (branch: readonly SessionEntry[], toolCallId: string): SessionTodoItem[] | null => {
  for (let index = branch.length - 1; index >= 0; index -= 1) {
    const entry = branch[index];
    if (!entry || entry.type !== 'message' || entry.message.role !== 'assistant') continue;
    for (const part of entry.message.content) {
      if (part.type !== 'toolCall' || part.id !== toolCallId || part.name !== TODO_WRITE_TOOL_NAME) continue;
      const parsed = todoWriteInputSchema.safeParse(part.arguments);
      return parsed.success ? parsed.data.todos : null;
    }
  }
  return null;
};

const todosFromResult = (message: ToolResultEntryMessage, branch: readonly SessionEntry[]): SessionTodoItem[] | null => {
  if (message.toolName !== TODO_WRITE_TOOL_NAME) return todosFromNestedCalls(message);
  if (message.isError) return null;
  return todosFromResultDetails(message.details) ?? todosFromToolCall(branch, message.toolCallId);
};

export const activeTodosOf = (todos: readonly SessionTodoItem[]): SessionTodoItem[] =>
  todos.some((todo) => todo.status !== 'completed') ? [...todos] : [];

export const deriveTodosFromBranch = (branch: readonly SessionEntry[]): SessionTodoItem[] => {
  for (let index = branch.length - 1; index >= 0; index -= 1) {
    const entry = branch[index];
    if (!entry || entry.type !== 'message' || entry.message.role !== 'toolResult') continue;
    const todos = todosFromResult(entry.message, branch);
    if (todos !== null) return activeTodosOf(todos);
  }
  return [];
};

export interface TodoTurnCounts {
  turnsSinceLastTodoWrite: number;
  turnsSinceLastReminder: number;
}

export const countTurnsSinceTodoActivity = (branch: readonly SessionEntry[]): TodoTurnCounts => {
  let turnsSinceLastTodoWrite = 0;
  let turnsSinceLastReminder = 0;
  let todoWriteSeen = false;
  let reminderSeen = false;
  for (let index = branch.length - 1; index >= 0; index -= 1) {
    const entry = branch[index];
    if (!entry) continue;
    if (entry.type === 'custom_message' && entry.customType === TODO_REMINDER_CUSTOM_TYPE) {
      reminderSeen = true;
      continue;
    }
    if (entry.type !== 'message' || entry.message.role !== 'assistant') continue;
    if (!todoWriteSeen) {
      if (assistantCallsTodoWrite(entry.message)) todoWriteSeen = true;
      else turnsSinceLastTodoWrite += 1;
    }
    if (!reminderSeen) turnsSinceLastReminder += 1;
  }
  return { turnsSinceLastTodoWrite, turnsSinceLastReminder };
};

const REMINDER_BODY = "The TodoWrite tool hasn't been used recently. If you're working on tasks that would benefit from tracking progress, consider using the TodoWrite tool to track progress. Also consider cleaning up the todo list if it has become stale and no longer matches what you are working on. Only use it if it's relevant to the current task. This is just a gentle reminder - ignore if not applicable.";

const wrapSystemReminder = (body: string): string => `<system-reminder>\n${body}\n</system-reminder>`;

const numberedTodos = (todos: readonly SessionTodoItem[]): string[] =>
  todos.map((todo, index) => `${index + 1}. [${todo.status}] ${todo.content}`);

export const buildTodoReminderText = (todos: readonly SessionTodoItem[]): string => {
  const lines = [REMINDER_BODY];
  if (todos.length > 0) {
    lines.push('', 'Here are the existing contents of your todo list:', ...numberedTodos(todos));
  }
  return wrapSystemReminder(lines.join('\n'));
};

export const buildTodoCarryoverText = (todos: readonly SessionTodoItem[]): string => wrapSystemReminder([
  'This session was compacted while the todo list still had open work. Keep using the TodoWrite tool to track it, and send the complete list again when it changes.',
  'The open items were:',
  ...numberedTodos(todos),
].join('\n'));

const hasSuccessfulTodoWrite = (branch: readonly SessionEntry[]): boolean => {
  for (let index = branch.length - 1; index >= 0; index -= 1) {
    const entry = branch[index];
    if (!entry || entry.type !== 'message' || entry.message.role !== 'toolResult') continue;
    if (todosFromResult(entry.message, branch) !== null) return true;
  }
  return false;
};

export const todosNeedCompactionCarryover = (branch: readonly SessionEntry[]): SessionTodoItem[] | null => {
  let compactionIndex = -1;
  for (let index = branch.length - 1; index >= 0; index -= 1) {
    const entry = branch[index];
    if (entry?.type === 'compaction') {
      compactionIndex = index;
      break;
    }
  }
  if (compactionIndex === -1) return null;
  const afterCompaction = branch.slice(compactionIndex + 1);
  if (hasSuccessfulTodoWrite(afterCompaction)) return null;
  const todos = deriveTodosFromBranch(branch.slice(0, compactionIndex));
  return todos.length > 0 ? todos : null;
};
