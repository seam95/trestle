import { describe, expect, test } from 'vitest';

import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type {
  BeforeAgentStartEventResult,
  ContextEvent,
  ContextEventResult,
  CustomEntry,
  SessionEntry,
  SessionStartEvent,
  SessionTreeEvent,
  ToolDefinition,
  TurnEndEvent,
  TurnEndEventResult,
} from '@earendil-works/pi-coding-agent';
import type { SessionTodoItem, SessionTodoScope } from '@pialo/contracts';

import {
  TODO_CARRYOVER_CUSTOM_TYPE,
  TODO_REMINDER_CUSTOM_TYPE,
  TODO_WRITE_TOOL_NAME,
} from '../todos/branch.js';
import type { SessionTodoService } from '../todos/store.js';
import { createTodosExtension, type TodosExtensionApi, type TodosStartEvent } from './todos.js';
import type { ToolGateContext } from './tool-setting-gate.js';

const scope: SessionTodoScope = { directory: '/project', sessionId: 'ses_a' };

const todos = (statuses: readonly SessionTodoItem['status'][]): SessionTodoItem[] => statuses.map((status, index) => ({
  content: `Task ${index + 1}`,
  status,
  activeForm: `Working on task ${index + 1}`,
}));

let sequence = 0;

// SAFETY: the fixtures carry the fields the extension reads, in the shape of the Pi entry and message unions.
// SAFETY: the fixtures carry the fields the extension reads, in the shape of the Pi entry union.
const asEntry = <Value>(value: Value): SessionEntry => value as SessionEntry;
// SAFETY: the fixture carries the fields the context handler reads, in the shape of the Pi message union.
const asMessage = <Value>(value: Value): AgentMessage => value as AgentMessage;

const messageEntry = <Message>(message: Message): SessionEntry => asEntry({
  type: 'message',
  id: `entry-${sequence += 1}`,
  parentId: null,
  timestamp: new Date(0).toISOString(),
  message,
});

const assistant = (): SessionEntry => messageEntry({ role: 'assistant', content: [{ type: 'text', text: 'working' }] });

const writeHistory = (list: readonly SessionTodoItem[]): SessionEntry[] => {
  const callId = `call-${sequence += 1}`;
  return [
    messageEntry({ role: 'assistant', content: [{ type: 'toolCall', id: callId, name: TODO_WRITE_TOOL_NAME, arguments: { todos: list } }] }),
    messageEntry({
      role: 'toolResult',
      toolCallId: callId,
      toolName: TODO_WRITE_TOOL_NAME,
      content: [{ type: 'text', text: 'ok' }],
      details: { revision: 1, oldTodos: [], newTodos: list },
      isError: false,
      timestamp: 0,
    }),
  ];
};

const reminderEntry = (): SessionEntry => asEntry({
  type: 'custom_message',
  id: `entry-${sequence += 1}`,
  parentId: null,
  timestamp: new Date(0).toISOString(),
  customType: TODO_REMINDER_CUSTOM_TYPE,
  content: 'reminder',
  display: false,
});

const compactionEntry = (): SessionEntry => asEntry({
  type: 'compaction',
  id: `entry-${sequence += 1}`,
  parentId: null,
  timestamp: new Date(0).toISOString(),
  summary: 'summary',
  firstKeptEntryId: 'entry-1',
  tokensBefore: 1000,
});

const customEntry = (customType: string, data: CustomEntry['data']): CustomEntry => ({
  type: 'custom',
  id: `entry-${sequence += 1}`,
  parentId: null,
  timestamp: new Date(0).toISOString(),
  customType,
  data,
});

const compactionSummary = (): AgentMessage => asMessage({
  role: 'compactionSummary',
  summary: 'summary',
  tokensBefore: 1000,
  timestamp: 0,
});

interface HarnessOptions {
  enabled?: boolean;
  active?: readonly string[];
  branch?: SessionEntry[];
}

interface Harness {
  loadout: () => string[];
  branch: () => SessionEntry[];
  tools: ToolDefinition[];
  syncs: Array<{ scope: SessionTodoScope; branch: readonly SessionEntry[] }>;
  start: (options?: Partial<TodosStartEvent['systemPromptOptions']>) => Promise<BeforeAgentStartEventResult | undefined>;
  turnEnd: (event?: { outcome?: string; toolResults?: unknown[] }) => Promise<TurnEndEventResult | undefined>;
  runContext: (messages: AgentMessage[]) => Promise<ContextEventResult | undefined>;
  sessionTree: () => Promise<void>;
  sessionStart: () => Promise<void>;
  lastStart: () => TodosStartEvent;
}

const ctx = (branch: () => SessionEntry[]) => ({ sessionManager: { getBranch: () => [...branch()] } });

const createHarness = (options: HarnessOptions = {}): Harness => {
  const branch = [...(options.branch ?? [])];
  let loadout = [...(options.active ?? ['read', TODO_WRITE_TOOL_NAME])];
  const registered = ['read', TODO_WRITE_TOOL_NAME];
  const tools: ToolDefinition[] = [];
  const syncs: Harness['syncs'] = [];
  let lastStart: TodosStartEvent = { systemPromptOptions: { selectedTools: [], skills: [], sections: {} } };
  let started: ((event: TodosStartEvent, context: ToolGateContext) => Promise<BeforeAgentStartEventResult | undefined>) | undefined;
  let turned: ((event: TurnEndEvent, context: ToolGateContext) => Promise<TurnEndEventResult | undefined>) | undefined;
  let contextual: ((event: ContextEvent, context: ToolGateContext) => Promise<ContextEventResult | undefined>) | undefined;
  let treeChanged: ((event: SessionTreeEvent, context: ToolGateContext) => Promise<void>) | undefined;
  let started2: ((event: SessionStartEvent, context: ToolGateContext) => Promise<void>) | undefined;
  const todoService: SessionTodoService = {
    read: async () => ({ revision: 0, todos: [] }),
    write: async (_scope, list) => ({ revision: 1, oldTodos: [], newTodos: [...list], activeTodos: [...list] }),
    syncFromBranch: async (requested, entries) => {
      syncs.push({ scope: requested, branch: entries });
      return { revision: 1, todos: [] };
    },
    deleteSession: async () => undefined,
  };
  createTodosExtension({ scope, todoService, isEnabled: async () => options.enabled ?? true })({
    registerTool: (tool: ToolDefinition) => { tools.push(tool); },
    // SAFETY: this stand-in records the handlers the extension registers; the tests call them with the matching event and context.
    on: ((event: string, handler: (...args: never[]) => void) => {
      if (event === 'before_agent_start') {
        // SAFETY: the extension registers each handler under its own event name, so the test reads the matching signature back.
        started = handler as typeof started;
      }
      if (event === 'turn_end') {
        // SAFETY: the extension registers each handler under its own event name, so the test reads the matching signature back.
        turned = handler as typeof turned;
      }
      if (event === 'context') {
        // SAFETY: the extension registers each handler under its own event name, so the test reads the matching signature back.
        contextual = handler as typeof contextual;
      }
      if (event === 'session_tree') {
        // SAFETY: the extension registers each handler under its own event name, so the test reads the matching signature back.
        treeChanged = handler as typeof treeChanged;
      }
      if (event === 'session_start') {
        // SAFETY: the extension registers each handler under its own event name, so the test reads the matching signature back.
        started2 = handler as typeof started2;
      }
    }) as TodosExtensionApi['on'],
    getActiveTools: () => [...loadout],
    getAllTools: () => registered.map((name) => ({ name })),
    setActiveTools: (names: string[]) => { loadout = names; },
    appendEntry: (customType: string, data: CustomEntry['data']) => { branch.push(customEntry(customType, data)); },
  } satisfies TodosExtensionApi);

  const start = async (overrides: Partial<TodosStartEvent['systemPromptOptions']> = {}): Promise<BeforeAgentStartEventResult | undefined> => {
    if (!started) throw new Error('before_agent_start was not registered');
    lastStart = { systemPromptOptions: { selectedTools: [...loadout], skills: [], sections: {}, ...overrides } };
    return started(lastStart, ctx(() => branch));
  };
  const turnEnd = async (event: { toolResults?: unknown[] } = {}): Promise<TurnEndEventResult | undefined> => {
    if (!turned) throw new Error('turn_end was not registered');
    // SAFETY: the handler reads only outcome and toolResults, which this fixture always supplies.
    const turn = { outcome: 'completed', toolResults: [{}], ...event } as TurnEndEvent;
    return turned(turn, ctx(() => branch));
  };
  const runContext = async (messages: AgentMessage[]): Promise<ContextEventResult | undefined> => {
    if (!contextual) throw new Error('context was not registered');
    return contextual({ type: 'context', messages }, ctx(() => branch));
  };
  const sessionTree = async (): Promise<void> => {
    if (!treeChanged) throw new Error('session_tree was not registered');
    await treeChanged({ type: 'session_tree', newLeafId: null, oldLeafId: null }, ctx(() => branch));
  };
  const sessionStart = async (): Promise<void> => {
    if (!started2) throw new Error('session_start was not registered');
    await started2({ type: 'session_start', reason: 'new' }, ctx(() => branch));
  };
  return { loadout: () => [...loadout], branch: () => [...branch], tools, syncs, start, turnEnd, runContext, sessionTree, sessionStart, lastStart: () => lastStart };
};

const tenQuietTurns = (list: readonly SessionTodoItem[]): SessionEntry[] => [
  ...writeHistory(list),
  ...Array.from({ length: 10 }, () => assistant()),
];

describe('the todos extension', () => {
  test('registers the single TodoWrite tool', () => {
    const harness = createHarness();
    expect(harness.tools.map((tool) => tool.name)).toEqual([TODO_WRITE_TOOL_NAME]);
  });

  test('the prompt carries no todo section and keeps the other sections and skills', async () => {
    const harness = createHarness();
    await harness.start({ sections: { existing: 'kept', 'pialo-todos': 'old text' }, skills: [{ name: 'review' }] });

    expect(harness.lastStart().systemPromptOptions.sections).toEqual({ existing: 'kept' });
    expect(harness.lastStart().systemPromptOptions.skills).toEqual([{ name: 'review' }]);
  });

  test('turning the setting off takes the tool off and records the suppression', async () => {
    const harness = createHarness({ enabled: false });
    await harness.start();

    expect(harness.loadout()).toEqual(['read']);
    expect(harness.branch().at(-1)).toMatchObject({ type: 'custom', data: { suppressed: [TODO_WRITE_TOOL_NAME] } });
  });

  test('nine quiet turns send no reminder, ten do', async () => {
    const quiet = createHarness({ branch: [...writeHistory(todos(['in_progress'])), ...Array.from({ length: 9 }, () => assistant())] });
    const overdue = createHarness({ branch: tenQuietTurns(todos(['in_progress', 'pending'])) });

    await expect(quiet.start()).resolves.toBeUndefined();
    const reminder = await overdue.start();

    expect(reminder?.message).toMatchObject({ customType: TODO_REMINDER_CUSTOM_TYPE, display: false });
    expect(String(reminder?.message?.content)).toContain('1. [in_progress] Task 1');
  });

  test('no reminder while the tool is off or not in the active loadout', async () => {
    const disabled = createHarness({ enabled: false, branch: tenQuietTurns(todos(['pending'])) });
    const inactive = createHarness({ active: ['read'], branch: tenQuietTurns(todos(['pending'])) });

    await expect(disabled.start()).resolves.toBeUndefined();
    await expect(inactive.start()).resolves.toBeUndefined();
  });

  test('a completed turn that wrote todos syncs the list from the final branch', async () => {
    const branch = writeHistory(todos(['in_progress']));
    const harness = createHarness({ branch });

    await harness.turnEnd({ toolResults: [{ toolName: TODO_WRITE_TOOL_NAME }] });

    expect(harness.syncs).toHaveLength(1);
    expect(harness.syncs[0]?.branch).toEqual(branch);
  });

  test('a completed turn with tool results adds a hidden reminder entry without continuing', async () => {
    const harness = createHarness({ branch: tenQuietTurns(todos(['in_progress'])) });

    const result = await harness.turnEnd();

    expect(result?.entries).toHaveLength(1);
    expect(result?.entries?.[0]).toMatchObject({ type: 'custom_message', customType: TODO_REMINDER_CUSTOM_TYPE, display: false });
    expect(result?.continue).toBeUndefined();
  });

  test('a turn without tool results sends nothing', async () => {
    const harness = createHarness({ branch: tenQuietTurns(todos(['in_progress'])) });
    await expect(harness.turnEnd({ toolResults: [] })).resolves.toBeUndefined();
  });

  test('a turn right after a reminder does not repeat it', async () => {
    const harness = createHarness({ branch: [...tenQuietTurns(todos(['in_progress'])), reminderEntry()] });
    await expect(harness.turnEnd()).resolves.toBeUndefined();
  });

  test('compaction carries open todo work into the next request', async () => {
    const branch: SessionEntry[] = [...writeHistory(todos(['in_progress', 'pending'])), compactionEntry()];
    const harness = createHarness({ branch });

    const result = await harness.runContext([compactionSummary()]);

    expect(result?.messages).toHaveLength(2);
    expect(result?.messages?.[1]).toMatchObject({ role: 'custom', customType: TODO_CARRYOVER_CUSTOM_TYPE, display: false });
    expect(JSON.stringify(result?.messages?.[1])).toContain('Task 1');
  });

  test('compaction without open work changes nothing', async () => {
    const finished: SessionEntry[] = [...writeHistory(todos(['completed'])), compactionEntry()];
    await expect(createHarness({ branch: finished }).runContext([compactionSummary()])).resolves.toBeUndefined();
  });

  test('a disabled setting stops the carryover', async () => {
    const branch: SessionEntry[] = [...writeHistory(todos(['pending'])), compactionEntry()];
    await expect(createHarness({ enabled: false, branch }).runContext([compactionSummary()])).resolves.toBeUndefined();
  });

  test('a reopened session synchronizes the list from the branch it opened', async () => {
    const branch = writeHistory(todos(['pending']));
    const harness = createHarness({ branch });

    await harness.sessionStart();

    expect(harness.syncs).toHaveLength(1);
    expect(harness.syncs[0]?.branch).toEqual(branch);
  });

  test('a branch switch synchronizes the list from the new branch', async () => {
    const branch = writeHistory(todos(['pending']));
    const harness = createHarness({ branch });

    await harness.sessionTree();

    expect(harness.syncs).toHaveLength(1);
    expect(harness.syncs[0]?.scope).toEqual(scope);
    expect(harness.syncs[0]?.branch).toEqual(branch);
  });
});
