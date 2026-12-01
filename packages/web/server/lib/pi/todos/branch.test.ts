import { describe, expect, test } from 'vitest';

import type { SessionEntry } from '@earendil-works/pi-coding-agent';
import type { SessionTodoItem } from '@pialo/contracts';

import {
  activeTodosOf,
  buildTodoCarryoverText,
  buildTodoReminderText,
  countTurnsSinceTodoActivity,
  deriveTodosFromBranch,
  TODO_REMINDER_CUSTOM_TYPE,
  TODO_WRITE_TOOL_NAME,
  todosNeedCompactionCarryover,
} from './branch.js';

const stamp = new Date(0).toISOString();
let sequence = 0;

// SAFETY: the fixtures carry the fields the branch helpers read, in the shape of the Pi entry union.
const asEntry = <Value>(value: Value): SessionEntry => value as SessionEntry;

const entry = <Message>(message: Message): SessionEntry => asEntry({
  type: 'message',
  id: `entry-${sequence += 1}`,
  parentId: null,
  timestamp: stamp,
  message,
});

const assistant = (content: unknown[] = [{ type: 'text', text: 'working' }]): SessionEntry => entry({ role: 'assistant', content });

const assistantWithTodoWrite = (todos: readonly SessionTodoItem[], id = `call-${sequence += 1}`): SessionEntry => entry({
  role: 'assistant',
  content: [{ type: 'toolCall', id, name: TODO_WRITE_TOOL_NAME, arguments: { todos } }],
});

const todoWriteResult = (todos: readonly SessionTodoItem[], options: { toolCallId?: string; isError?: boolean } = {}): SessionEntry => entry({
  role: 'toolResult',
  toolCallId: options.toolCallId ?? 'call-1',
  toolName: TODO_WRITE_TOOL_NAME,
  content: [{ type: 'text', text: options.isError ? 'failed' : 'ok' }],
  details: { revision: 1, oldTodos: [], newTodos: todos },
  isError: options.isError ?? false,
  timestamp: 0,
});

const nestedWriteResult = (list: readonly SessionTodoItem[], status: 'ok' | 'error' = 'ok'): SessionEntry => entry({
  role: 'toolResult',
  toolCallId: 'call-codemode',
  toolName: 'codemode',
  content: [{ type: 'text', text: 'Script completed' }],
  nestedCalls: { calls: [{ id: 'call-codemode/1', name: TODO_WRITE_TOOL_NAME, status, arguments: { todos: list } }], complete: true },
  isError: false,
  timestamp: 0,
});

const reminder = (): SessionEntry => asEntry({
  type: 'custom_message',
  id: `entry-${sequence += 1}`,
  parentId: null,
  timestamp: stamp,
  customType: TODO_REMINDER_CUSTOM_TYPE,
  content: 'reminder',
  display: false,
});

const compaction = (): SessionEntry => asEntry({
  type: 'compaction',
  id: `entry-${sequence += 1}`,
  parentId: null,
  timestamp: stamp,
  summary: 'summary of earlier work',
  firstKeptEntryId: 'entry-1',
  tokensBefore: 1000,
});

const todos = (statuses: readonly SessionTodoItem['status'][]): SessionTodoItem[] => statuses.map((status, index) => ({
  content: `Task ${index + 1}`,
  status,
  activeForm: `Working on task ${index + 1}`,
}));

describe('activeTodosOf', () => {
  test('an empty list stays empty', () => {
    expect(activeTodosOf([])).toEqual([]);
  });

  test('any open item keeps the whole list', () => {
    const list = todos(['completed', 'in_progress', 'pending']);
    expect(activeTodosOf(list)).toEqual(list);
  });

  test('a fully completed list clears', () => {
    expect(activeTodosOf(todos(['completed', 'completed']))).toEqual([]);
  });
});

describe('deriveTodosFromBranch', () => {
  test('an empty branch has no todos', () => {
    expect(deriveTodosFromBranch([])).toEqual([]);
  });

  test('the newest successful call wins through tool result details', () => {
    const older = todos(['pending']);
    const newer = todos(['in_progress', 'pending']);
    const branch: readonly SessionEntry[] = [
      assistantWithTodoWrite(older),
      todoWriteResult(older),
      assistantWithTodoWrite(newer),
      todoWriteResult(newer),
    ];
    expect(deriveTodosFromBranch(branch)).toEqual(newer);
  });

  test('a result without details falls back to the matching tool call arguments', () => {
    const list = todos(['pending', 'in_progress']);
    const branch: readonly SessionEntry[] = [
      assistantWithTodoWrite(list, 'call-7'),
      entry({
        role: 'toolResult',
        toolCallId: 'call-7',
        toolName: TODO_WRITE_TOOL_NAME,
        content: [{ type: 'text', text: 'ok' }],
        isError: false,
        timestamp: 0,
      }),
    ];
    expect(deriveTodosFromBranch(branch)).toEqual(list);
  });

  test('a successful call that completed every item clears the list', () => {
    const list = todos(['completed', 'completed']);
    const branch: readonly SessionEntry[] = [assistantWithTodoWrite(list), todoWriteResult(list)];
    expect(deriveTodosFromBranch(branch)).toEqual([]);
  });

  test('failed and unfinished calls are skipped in favour of the last success', () => {
    const lastSuccess = todos(['in_progress', 'pending']);
    const failed = todos(['completed']);
    const branch: readonly SessionEntry[] = [
      assistantWithTodoWrite(lastSuccess, 'call-1'),
      todoWriteResult(lastSuccess, { toolCallId: 'call-1' }),
      assistantWithTodoWrite(failed, 'call-2'),
      todoWriteResult(failed, { toolCallId: 'call-2', isError: true }),
      assistantWithTodoWrite(todos(['completed']), 'call-3'),
    ];
    expect(deriveTodosFromBranch(branch)).toEqual(lastSuccess);
  });

  test('a TodoWrite made inside another tool result is derived', () => {
    const list = todos(['in_progress', 'pending']);
    const branch: readonly SessionEntry[] = [nestedWriteResult(list)];

    expect(deriveTodosFromBranch(branch)).toEqual(list);
  });

  test('an unsuccessful nested write is skipped in favour of the last top-level success', () => {
    const lastSuccess = todos(['pending']);
    const branch: readonly SessionEntry[] = [
      assistantWithTodoWrite(lastSuccess, 'call-1'),
      todoWriteResult(lastSuccess, { toolCallId: 'call-1' }),
      nestedWriteResult(todos(['completed']), 'error'),
    ];

    expect(deriveTodosFromBranch(branch)).toEqual(lastSuccess);
  });

  test('a nested write without arguments is skipped', () => {
    const lastSuccess = todos(['pending']);
    const branch: readonly SessionEntry[] = [
      assistantWithTodoWrite(lastSuccess, 'call-1'),
      todoWriteResult(lastSuccess, { toolCallId: 'call-1' }),
      entry({
        role: 'toolResult',
        toolCallId: 'call-codemode',
        toolName: 'codemode',
        content: [{ type: 'text', text: 'Script completed' }],
        nestedCalls: { calls: [{ id: 'call-codemode/1', name: TODO_WRITE_TOOL_NAME, status: 'ok' }], complete: true },
        isError: false,
        timestamp: 0,
      }),
    ];

    expect(deriveTodosFromBranch(branch)).toEqual(lastSuccess);
  });

  test('a malformed result falls back to the matching call arguments', () => {
    const list = todos(['pending']);
    const branch: readonly SessionEntry[] = [
      assistantWithTodoWrite(list, 'call-9'),
      entry({
        role: 'toolResult',
        toolCallId: 'call-9',
        toolName: TODO_WRITE_TOOL_NAME,
        content: [{ type: 'text', text: 'ok' }],
        details: { revision: 1, oldTodos: [], newTodos: [{ content: '', status: 'done', activeForm: '' }] },
        isError: false,
        timestamp: 0,
      }),
    ];
    expect(deriveTodosFromBranch(branch)).toEqual(list);
  });
});

describe('countTurnsSinceTodoActivity', () => {
  test('an empty branch reports zero turns', () => {
    expect(countTurnsSinceTodoActivity([])).toEqual({ turnsSinceLastTodoWrite: 0, turnsSinceLastReminder: 0 });
  });

  test('ten assistant replies without a write count as ten turns', () => {
    const branch = Array.from({ length: 10 }, () => assistant());
    expect(countTurnsSinceTodoActivity(branch)).toEqual({ turnsSinceLastTodoWrite: 10, turnsSinceLastReminder: 10 });
  });

  test('a TodoWrite call resets the write counter', () => {
    const branch: readonly SessionEntry[] = [
      ...Array.from({ length: 10 }, () => assistant()),
      assistantWithTodoWrite(todos(['pending'])),
      ...Array.from({ length: 3 }, () => assistant()),
    ];
    expect(countTurnsSinceTodoActivity(branch)).toEqual({ turnsSinceLastTodoWrite: 3, turnsSinceLastReminder: 14 });
  });

  test('a reminder resets the reminder counter', () => {
    const branch: readonly SessionEntry[] = [
      ...Array.from({ length: 10 }, () => assistant()),
      reminder(),
      ...Array.from({ length: 4 }, () => assistant()),
    ];
    expect(countTurnsSinceTodoActivity(branch)).toEqual({ turnsSinceLastTodoWrite: 14, turnsSinceLastReminder: 4 });
  });
});

describe('buildTodoReminderText', () => {
  test('an empty list omits the existing contents', () => {
    const text = buildTodoReminderText([]);
    expect(text).toContain('<system-reminder>');
    expect(text).toContain('</system-reminder>');
    expect(text).toContain("The TodoWrite tool hasn't been used recently.");
    expect(text).not.toContain('Here are the existing contents');
  });

  test('an open list is numbered with its status', () => {
    const text = buildTodoReminderText(todos(['in_progress', 'pending']));
    expect(text).toContain('Here are the existing contents of your todo list:');
    expect(text).toContain('1. [in_progress] Task 1');
    expect(text).toContain('2. [pending] Task 2');
  });
});

describe('buildTodoCarryoverText', () => {
  test('the carryover wraps the open list in a system reminder', () => {
    const text = buildTodoCarryoverText(todos(['in_progress', 'pending']));
    expect(text).toContain('<system-reminder>');
    expect(text).toContain('</system-reminder>');
    expect(text).toContain('1. [in_progress] Task 1');
    expect(text).toContain('2. [pending] Task 2');
  });
});

describe('todosNeedCompactionCarryover', () => {
  test('a branch without compaction carries nothing', () => {
    const branch: readonly SessionEntry[] = [assistantWithTodoWrite(todos(['in_progress'])), todoWriteResult(todos(['in_progress']))];
    expect(todosNeedCompactionCarryover(branch)).toBeNull();
  });

  test('open work before the compaction is carried across it', () => {
    const list = todos(['in_progress', 'pending']);
    const branch: readonly SessionEntry[] = [
      assistantWithTodoWrite(list),
      todoWriteResult(list),
      compaction(),
      assistant(),
    ];
    expect(todosNeedCompactionCarryover(branch)).toEqual(list);
  });

  test('finished work before the compaction is not carried', () => {
    const done = todos(['completed', 'completed']);
    const branch: readonly SessionEntry[] = [
      assistantWithTodoWrite(done),
      todoWriteResult(done),
      compaction(),
    ];
    expect(todosNeedCompactionCarryover(branch)).toBeNull();
  });

  test('a failed write after the compaction keeps the carryover', () => {
    const open = todos(['in_progress']);
    const branch: readonly SessionEntry[] = [
      assistantWithTodoWrite(open, 'call-1'),
      todoWriteResult(open, { toolCallId: 'call-1' }),
      compaction(),
      assistantWithTodoWrite(todos(['pending']), 'call-2'),
      todoWriteResult(todos(['pending']), { toolCallId: 'call-2', isError: true }),
    ];
    expect(todosNeedCompactionCarryover(branch)).toEqual(open);
  });

  test('a nested write after the compaction ends the carryover', () => {
    const open = todos(['in_progress']);
    const branch: readonly SessionEntry[] = [
      assistantWithTodoWrite(open, 'call-1'),
      todoWriteResult(open, { toolCallId: 'call-1' }),
      compaction(),
      nestedWriteResult(todos(['completed'])),
    ];

    expect(todosNeedCompactionCarryover(branch)).toBeNull();
  });

  test('a newer write after the compaction ends the carryover', () => {
    const older = todos(['in_progress']);
    const newer = todos(['pending']);
    const branch: readonly SessionEntry[] = [
      assistantWithTodoWrite(older, 'call-1'),
      todoWriteResult(older, { toolCallId: 'call-1' }),
      compaction(),
      assistantWithTodoWrite(newer, 'call-2'),
      todoWriteResult(newer, { toolCallId: 'call-2' }),
    ];
    expect(todosNeedCompactionCarryover(branch)).toBeNull();
  });
});
