import type { BeforeAgentStartEventResult, ExtensionAPI, ToolDefinition } from '@earendil-works/pi-coding-agent';
import { describe, expect, test, vi } from 'vitest';
import { z } from 'zod';

import type { PlanSessions, ProjectContext, PublicPlan, ReadPlan } from '../../project-context/contracts.js';
import { createKnowledgeExtension, KNOWLEDGE_TOOL, type KnowledgeArguments } from './knowledge.js';

type Dependencies = Parameters<typeof createKnowledgeExtension>[0];
type ContextFixture = ProjectContext & { planSessions: PlanSessions };

const firstOf = <Value>(values: Value[]): Value => {
  const value = values[0];
  if (value === undefined) throw new Error('fixture is empty');
  return value;
};

const planEntry = (overrides: Partial<PublicPlan> = {}): PublicPlan => ({
  id: 'p1',
  file: 'p1.md',
  title: 'Plan one',
  createdAt: 1,
  pinned: false,
  source: 'personal',
  ...overrides,
});

const context: ContextFixture = {
  version: 1,
  notes: [{ id: 'n1', body: 'Pinned note', createdAt: 1, updatedAt: 1, source: 'manual', pinned: true }],
  todos: [
    { id: 't1', text: 'First', completed: true, createdAt: 1 },
    { id: 't2', text: 'Blocked', completed: false, createdAt: 2, dependsOn: ['t1'] },
    { id: 't3', text: 'Waiting', completed: false, createdAt: 3, dependsOn: ['t2'] },
  ],
  plans: [planEntry()],
  planSessions: {},
  notesTodosStore: 'local',
  sharedPlansDir: null,
};

const runtimeWith = (overrides: Partial<Dependencies['projectContextRuntime']> = {}): Dependencies['projectContextRuntime'] => ({
  readContext: async () => context,
  readPlan: async (): Promise<ReadPlan> => ({
    id: 'p1',
    file: 'p1.md',
    path: '/project/plans/p1.md',
    createdAt: 1,
    title: 'Plan one',
    body: 'Plan one\n\nBody.',
    raw: '# Plan one\n\nBody.',
    source: 'personal',
  }),
  plansDirFor: () => '/project/plans',
  createNote: async () => ({ note: firstOf(context.notes), context }),
  updateNote: async () => ({ note: firstOf(context.notes), context }),
  deleteNote: async () => ({ deleted: true, context }),
  createTodo: async () => ({ todo: firstOf(context.todos), context }),
  updateTodo: async () => context,
  deleteTodo: async () => context,
  createPlan: async () => ({ plan: firstOf(context.plans), context }),
  updatePlan: async () => ({
    plan: firstOf(context.plans),
    title: 'Plan one',
    body: 'Plan one\n\nBody.',
    raw: '# Plan one\n\nBody.',
    context,
  }),
  deletePlan: async () => ({ deleted: true, context }),
  setPlanSession: async () => ({ plan: firstOf(context.plans), context }),
  ...overrides,
});

const createHarness = (overrides: Partial<Dependencies> = {}) => {
  const calls: Array<{ method: string; args: unknown[] }> = [];
  const record =
    <Args extends unknown[], Result>(method: string, run: (...args: Args) => Promise<Result>) =>
    async (...args: Args): Promise<Result> => {
      calls.push({ method, args });
      return run(...args);
    };
  const projectContext = runtimeWith({
    createNote: record('createNote', async () => ({ note: firstOf(context.notes), context })),
    updateNote: record('updateNote', async () => ({ note: firstOf(context.notes), context })),
    deleteNote: record('deleteNote', async () => ({ deleted: true, context })),
    createTodo: record('createTodo', async () => ({ todo: firstOf(context.todos), context })),
    updateTodo: record('updateTodo', async () => context),
    deleteTodo: record('deleteTodo', async () => context),
    createPlan: record('createPlan', async () => ({ plan: firstOf(context.plans), context })),
    updatePlan: record('updatePlan', async () => ({
      plan: firstOf(context.plans),
      title: 'Plan one',
      body: 'Plan one\n\nBody.',
      raw: '# Plan one\n\nBody.',
      context,
    })),
    deletePlan: record('deletePlan', async () => ({ deleted: true, context })),
    setPlanSession: record('setPlanSession', async () => ({ plan: firstOf(context.plans), context })),
  });
  const dependencies: Dependencies = {
    sessionId: 'ses_agent',
    directory: '/project/worktree',
    sessionKnowledgeRuntime: { buildPromptInjection: async () => 'Pinned context' },
    projectContextRuntime: projectContext,
    resolveKnowledgeProjectId: async () => 'project-1',
    isSessionInProject: async () => true,
    ...overrides,
  };
  let tool: ToolDefinition | undefined;
  let beforeAgentStart: ((event: { systemPrompt: string }) => Promise<BeforeAgentStartEventResult | void>) | undefined;
  // SAFETY: the extension registers exactly one tool and one before_agent_start handler.
  const pi = {
    registerTool: (definition: ToolDefinition) => { tool = definition; },
    on: (event: string, handler: (input: { systemPrompt: string }) => Promise<BeforeAgentStartEventResult | void>) => {
      if (event === 'before_agent_start') beforeAgentStart = handler;
    },
  } as ExtensionAPI;
  createKnowledgeExtension(dependencies)(pi);
  const execute = async (args: KnowledgeArguments) => {
    if (!tool) throw new Error('tool was not registered');
    // SAFETY: the test supplies arguments that the tool schema validates and no execution context is read.
    return tool.execute('call-1', args as never, undefined, undefined, undefined as never);
  };
  return { calls, execute, beforeAgentStart: () => beforeAgentStart, runtime: projectContext, schema: () => tool?.parameters };
};

const textOf = (result: Awaited<ReturnType<ReturnType<typeof createHarness>['execute']>>) => (
  result.content[0]?.type === 'text' ? result.content[0].text : ''
);

const envelopeSchema = z.object({ ok: z.boolean(), action: z.string(), data: z.record(z.string(), z.unknown()) });
const envelopeOf = (result: Awaited<ReturnType<ReturnType<typeof createHarness>['execute']>>) =>
  envelopeSchema.parse(JSON.parse(textOf(result)));
const dataOf = (result: Awaited<ReturnType<ReturnType<typeof createHarness>['execute']>>) => envelopeOf(result).data;

describe('pialo_knowledge', () => {
  test('locks every read to the current session directory project', async () => {
    const harness = createHarness();
    const result = await harness.execute({ action: 'list', kind: 'todo', ready: true });

    expect(result.isError).toBeUndefined();
    expect(dataOf(result).todos).toEqual([expect.objectContaining({ id: 't2' })]);
    expect(KNOWLEDGE_TOOL).toBe('pialo_knowledge');
  });

  test('answers every result with an ok envelope that names the action', async () => {
    const harness = createHarness({
      projectContextRuntime: { ...runtimeWith(), deleteNote: async () => ({ deleted: false, context }) },
    });
    const listed = await harness.execute({ action: 'list' });
    const missing = await harness.execute({ action: 'delete', kind: 'note', id: 'nope' });

    expect(JSON.parse(textOf(listed))).toMatchObject({ ok: true, action: 'knowledge.list' });
    expect(listed.details).toMatchObject({ ok: true, action: 'knowledge.list' });
    expect(missing.isError).toBe(true);
    expect(missing.details).toMatchObject({ ok: false, action: 'knowledge.delete' });
  });

  test('lists plans with the absolute path of the folder that holds each one', async () => {
    const harness = createHarness({
      projectContextRuntime: {
        ...runtimeWith(),
        readContext: async () => ({
          ...context,
          sharedPlansDir: '/repo/.pialo/plans',
          plans: [
            { id: 'p1', file: 'p1.md', title: 'Plan one', createdAt: 1, pinned: false, source: 'personal' },
            { id: 'shared:team.md', file: 'team.md', title: 'Team plan', createdAt: 2, pinned: false, source: 'shared' },
          ],
        }),
      },
    });

    const data = dataOf(await harness.execute({ action: 'list' }));

    expect(data.projectId).toBe('project-1');
    expect(data.plans).toEqual([
      expect.objectContaining({ id: 'p1', path: '/project/plans/p1.md', source: 'personal' }),
      expect.objectContaining({ id: 'shared:team.md', path: '/repo/.pialo/plans/team.md', source: 'shared' }),
    ]);
  });

  test('filters the ready backlog by plan and reads one plan body', async () => {
    const harness = createHarness();

    const ready = dataOf(await harness.execute({ action: 'list', kind: 'todo', ready: true, planId: 'p9' }));
    const one = await harness.execute({ action: 'list', kind: 'plan', id: 'p1' });

    expect(ready.todos).toEqual([]);
    expect(dataOf(one)).toMatchObject({ plan: { id: 'p1', raw: '# Plan one\n\nBody.' } });
  });

  test('relates only the todos of the chosen plan when a plan is named', async () => {
    const linked: ContextFixture = {
      ...context,
      todos: [
        { id: 'a1', text: 'Plan step', completed: true, createdAt: 1, planId: 'p1' },
        { id: 'a2', text: 'Blocked plan step', completed: false, createdAt: 2, planId: 'p1', dependsOn: ['a1'] },
        { id: 'b1', text: 'Blocked elsewhere', completed: false, createdAt: 3, planId: 'p2', dependsOn: ['missing'] },
      ],
    };
    const harness = createHarness({ projectContextRuntime: { ...runtimeWith(), readContext: async () => linked } });

    const data = dataOf(await harness.execute({ action: 'list', kind: 'todo', ready: true, planId: 'p1' }));

    expect(data.todos).toEqual([expect.objectContaining({ id: 'a2' })]);
  });

  test('creates a note for the agent session with plan and origin links', async () => {
    const harness = createHarness();
    await harness.execute({ action: 'save', kind: 'note', body: 'A note', planId: 'p1' });

    expect(harness.calls[0]).toEqual({
      method: 'createNote',
      args: ['project-1', {
        body: 'A note',
        source: 'agent',
        origin: { sessionId: 'ses_agent' },
        planId: 'p1',
      }],
    });
  });

  test('uses expected bodies and raw plan baselines for updates', async () => {
    const harness = createHarness();
    await harness.execute({ action: 'save', kind: 'note', id: 'n1', body: 'Changed', expected: 'Original' });
    await harness.execute({ action: 'save', kind: 'plan', id: 'p1', body: '# Plan one\n\nChanged.', expected: '# Plan one\n\nOriginal.' });

    expect(harness.calls[0]).toEqual({
      method: 'updateNote',
      args: ['project-1', 'n1', { body: 'Changed' }, { expectedBody: 'Original' }],
    });
    expect(harness.calls[1]).toEqual({
      method: 'updatePlan',
      args: ['project-1', 'p1', { raw: '# Plan one\n\nChanged.' }, { expectedRaw: '# Plan one\n\nOriginal.' }],
    });
  });

  test('refuses to link a plan to a session from another project', async () => {
    const harness = createHarness({ isSessionInProject: async () => false });
    const result = await harness.execute({ action: 'save', kind: 'plan', id: 'p1', sessionId: 'ses_other' });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('does not belong to this project');
    expect(harness.calls).toEqual([]);
  });

  test('extracts a plan title from its first heading on create', async () => {
    const harness = createHarness();
    await harness.execute({ action: 'save', kind: 'plan', body: '# Release plan\n\nSteps.' });

    expect(harness.calls[0]).toEqual({
      method: 'createPlan',
      args: ['project-1', { title: 'Release plan', body: 'Steps.' }],
    });
  });

  test('links a plan to a session without a body and reports the plan path', async () => {
    const harness = createHarness();
    const data = dataOf(await harness.execute({ action: 'save', kind: 'plan', id: 'p1', sessionId: 'ses_agent' }));

    expect(harness.calls[0]).toEqual({
      method: 'setPlanSession',
      args: ['project-1', 'p1', { sessionId: 'ses_agent' }],
    });
    expect(data.plan).toMatchObject({ id: 'p1', path: '/project/plans/p1.md' });
  });

  test('unlinks a plan from its session with a null session id', async () => {
    const harness = createHarness();
    await harness.execute({ action: 'save', kind: 'plan', id: 'p1', sessionId: null });

    expect(harness.calls[0]).toEqual({ method: 'setPlanSession', args: ['project-1', 'p1', { sessionId: null }] });
  });

  test('refuses a session link without a plan id or together with a body', async () => {
    const harness = createHarness();
    const noId = await harness.execute({ action: 'save', kind: 'plan', sessionId: 'ses_agent' });
    const withBody = await harness.execute({ action: 'save', kind: 'plan', id: 'p1', sessionId: 'ses_agent', body: '# Changed' });
    const withExpected = await harness.execute({ action: 'save', kind: 'plan', id: 'p1', sessionId: null, expected: '# Plan one' });

    expect(noId.isError).toBe(true);
    expect(withBody.isError).toBe(true);
    expect(withExpected.isError).toBe(true);
    expect(harness.calls).toEqual([]);
  });

  test('refuses plan links, dependencies and session ids that do not belong to the kind', async () => {
    const harness = createHarness();
    const noteWithDependsOn = await harness.execute({ action: 'save', kind: 'note', body: 'A note', dependsOn: ['t1'] });
    const noteWithSession = await harness.execute({ action: 'save', kind: 'note', body: 'A note', sessionId: 'ses_agent' });
    const newNoteExpected = await harness.execute({ action: 'save', kind: 'note', body: 'A note', expected: 'Old' });
    const todoWithSession = await harness.execute({ action: 'save', kind: 'todo', body: 'A todo', sessionId: 'ses_agent' });
    const todoWithExpected = await harness.execute({ action: 'save', kind: 'todo', body: 'A todo', expected: 'Old' });
    const planWithPlanId = await harness.execute({ action: 'save', kind: 'plan', body: '# Plan', planId: 'p1' });
    const planWithDependsOn = await harness.execute({ action: 'save', kind: 'plan', body: '# Plan', dependsOn: ['t1'] });

    for (const result of [noteWithDependsOn, noteWithSession, newNoteExpected, todoWithSession, todoWithExpected, planWithPlanId, planWithDependsOn]) {
      expect(result.isError).toBe(true);
    }
    expect(harness.calls).toEqual([]);
  });

  test('moves a note to another plan without a body and can unlink it', async () => {
    const harness = createHarness();
    await harness.execute({ action: 'save', kind: 'note', id: 'n1', planId: 'p2' });
    await harness.execute({ action: 'save', kind: 'note', id: 'n1', planId: null });

    expect(harness.calls[0]).toEqual({ method: 'updateNote', args: ['project-1', 'n1', { planId: 'p2' }, {}] });
    expect(harness.calls[1]).toEqual({ method: 'updateNote', args: ['project-1', 'n1', { planId: null }, {}] });
  });

  test('refuses a note body over the note length limit', async () => {
    const harness = createHarness();
    const result = await harness.execute({ action: 'save', kind: 'note', body: 'x'.repeat(3001) });

    expect(result.isError).toBe(true);
    expect(harness.calls).toEqual([]);
  });

  test('refuses a todo body over the todo length limit', async () => {
    const harness = createHarness();
    const result = await harness.execute({ action: 'save', kind: 'todo', body: 'x'.repeat(1001) });

    expect(result.isError).toBe(true);
    expect(harness.calls).toEqual([]);
  });

  test('reports the stored todo after an update', async () => {
    const stored = { ...context, todos: [{ id: 't2', text: 'Unblocked', completed: false, createdAt: 2 }] };
    const harness = createHarness({
      projectContextRuntime: {
        ...runtimeWith(),
        updateTodo: async (...args) => {
          harness.calls.push({ method: 'updateTodo', args });
          return stored;
        },
      },
    });

    const data = dataOf(await harness.execute({ action: 'save', kind: 'todo', id: 't2', body: 'Unblocked' }));

    expect(harness.calls).toEqual([{ method: 'updateTodo', args: ['project-1', 't2', { text: 'Unblocked' }] }]);
    expect(data).toEqual({ projectId: 'project-1', todo: { id: 't2', text: 'Unblocked', completed: false, createdAt: 2 } });
  });

  test('warns when a saved plan has no step checklist and stays quiet when it has one', async () => {
    const harness = createHarness();
    const plain = dataOf(await harness.execute({ action: 'save', kind: 'plan', body: '# Release plan\n\nWrite it.' }));
    const stepped = dataOf(await harness.execute({
      action: 'save',
      kind: 'plan',
      body: '# Release plan\n\n## Steps\n- [ ] Write it\n',
    }));

    expect(z.object({ warning: z.string() }).safeParse(plain).success).toBe(true);
    expect(z.object({ warning: z.string() }).safeParse(stepped).success).toBe(false);
  });

  test('accepts an explicit title ahead of the heading on create and update', async () => {
    const harness = createHarness();
    await harness.execute({ action: 'save', kind: 'plan', title: 'Chosen title', body: '# Heading title\n\nBody.' });

    expect(harness.calls[0]).toEqual({
      method: 'createPlan',
      args: ['project-1', { title: 'Chosen title', body: 'Body.' }],
    });
  });

  test('reports a deleted note or plan that was not there', async () => {
    const harness = createHarness({
      projectContextRuntime: {
        ...runtimeWith(),
        deleteNote: async () => ({ deleted: false, context }),
        deletePlan: async () => ({ deleted: false, context }),
      },
    });

    const note = await harness.execute({ action: 'delete', kind: 'note', id: 'n1' });
    const plan = await harness.execute({ action: 'delete', kind: 'plan', id: 'p1' });

    expect(note.isError).toBe(true);
    expect(plan.isError).toBe(true);
  });

  test('deletes an existing note and plan', async () => {
    const harness = createHarness();
    const note = dataOf(await harness.execute({ action: 'delete', kind: 'note', id: 'n1' }));
    const plan = dataOf(await harness.execute({ action: 'delete', kind: 'plan', id: 'p1' }));

    expect(note).toEqual({ projectId: 'project-1', deleted: true });
    expect(plan).toEqual({ projectId: 'project-1', deleted: true });
  });

  test('shows an existing plan to the connected windows', async () => {
    const showPlan = vi.fn(() => 2);
    const harness = createHarness({ showPlan });

    const data = dataOf(await harness.execute({ action: 'show', kind: 'plan', id: 'p1' }));

    expect(showPlan).toHaveBeenCalledWith({
      projectId: 'project-1',
      planId: 'p1',
      title: 'Plan one',
      directory: '/project/worktree',
      sessionId: 'ses_agent',
    });
    expect(data).toEqual({ projectId: 'project-1', planId: 'p1', shown: true });
  });

  test('refuses to show anything but a plan by id', async () => {
    const showPlan = vi.fn(() => 1);
    const harness = createHarness({ showPlan });

    const todo = await harness.execute({ action: 'show', kind: 'todo', id: 't1' });
    const noId = await harness.execute({ action: 'show', kind: 'plan' });
    const noKind = await harness.execute({ action: 'show', id: 'p1' });

    for (const result of [todo, noId, noKind]) expect(result.isError).toBe(true);
    expect(showPlan).not.toHaveBeenCalled();
  });

  test('refuses to show a plan when no window, no bridge or no plan is there', async () => {
    const noBridge = createHarness();
    const nobody = createHarness({ showPlan: () => 0 });
    const missing = createHarness({
      showPlan: () => 1,
      projectContextRuntime: { ...runtimeWith(), readPlan: async () => null },
    });

    const [noBridgeResult, nobodyResult, missingResult] = [
      await noBridge.execute({ action: 'show', kind: 'plan', id: 'p1' }),
      await nobody.execute({ action: 'show', kind: 'plan', id: 'p1' }),
      await missing.execute({ action: 'show', kind: 'plan', id: 'p1' }),
    ];

    for (const result of [noBridgeResult, nobodyResult, missingResult]) expect(result.isError).toBe(true);
    expect(textOf(nobodyResult)).toContain('No Pialo window is connected to show the plan');
  });

  test('refuses every call while the setting is off and touches no storage', async () => {
    const showPlan = vi.fn(() => 1);
    const harness = createHarness({ isEnabled: async () => false, showPlan });

    const results = await Promise.all([
      harness.execute({ action: 'list' }),
      harness.execute({ action: 'save', kind: 'note', body: 'A note' }),
      harness.execute({ action: 'delete', kind: 'note', id: 'n1' }),
      harness.execute({ action: 'show', kind: 'plan', id: 'p1' }),
    ]);

    for (const result of results) expect(result.isError).toBe(true);
    expect(harness.calls).toEqual([]);
    expect(showPlan).not.toHaveBeenCalled();
  });

  test('serves every call when no setting reader is supplied', async () => {
    const harness = createHarness();

    expect((await harness.execute({ action: 'list' })).isError).toBeUndefined();
  });
});

describe('knowledge prompt injection', () => {
  test('appends the pinned context without writing a transcript message', async () => {
    const harness = createHarness();
    const handler = harness.beforeAgentStart();
    if (!handler) throw new Error('before_agent_start was not registered');

    await expect(handler({ systemPrompt: 'Base prompt' })).resolves.toEqual({
      systemPrompt: 'Base prompt\n\nPinned context',
    });
  });

  test('warns and leaves the prompt unchanged when the read fails', async () => {
    const warn = vi.fn();
    const harness = createHarness({
      sessionKnowledgeRuntime: { buildPromptInjection: async () => { throw new Error('store unavailable'); } },
      log: { warn },
    });
    const handler = harness.beforeAgentStart();
    if (!handler) throw new Error('before_agent_start was not registered');

    await expect(handler({ systemPrompt: 'Base prompt' })).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith('Project knowledge injection failed', expect.any(Error));
  });

  test('keeps injecting the pinned context while the tool setting is off', async () => {
    const harness = createHarness({ isEnabled: async () => false });
    const handler = harness.beforeAgentStart();
    if (!handler) throw new Error('before_agent_start was not registered');

    await expect(handler({ systemPrompt: 'Base prompt' })).resolves.toEqual({
      systemPrompt: 'Base prompt\n\nPinned context',
    });
  });
});

describe('knowledge tool schema', () => {
  const schemaOf = () => {
    const harness = createHarness();
    void harness.execute;
    return harness.schema();
  };

  test('keeps the flat arguments every existing call sends', () => {
    const propertiesSchema = z.object({
      properties: z.record(z.string(), z.object({ enum: z.array(z.string()).optional() }).passthrough()),
      required: z.array(z.string()),
    });
    const schema = propertiesSchema.parse(schemaOf());

    expect(Object.keys(schema.properties).sort()).toEqual([
      'action', 'body', 'completed', 'dependsOn', 'expected', 'id', 'kind', 'planId', 'ready', 'sessionId', 'title',
    ]);
    expect(schema.properties.action?.enum).toEqual(['list', 'save', 'delete', 'show']);
    expect(schema.required).toEqual(['action']);
  });
});
