import path from 'node:path';
import type {
  AgentToolResult,
  BeforeAgentStartEvent,
  BeforeAgentStartEventResult,
  ExtensionAPI,
  ExtensionContext,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import { z } from 'zod';

import type {
  NoteInput,
  PlanInput,
  PublicPlan,
  TodoInput,
} from '../../project-context/contracts.js';
import type { createProjectContextRuntime } from '../../project-context/runtime.js';
import { parsePlanMarkdown } from '../../project-context/runtime.js';
import { parsePlanProgress } from '../../project-context/plan-progress.js';
import type { createSessionKnowledgeRuntime } from '../../session-knowledge/runtime.js';
import { isRecord, isString } from '../../shared/object-guards.js';
import { applyToolSettingGate } from './tool-setting-gate.js';
export const KNOWLEDGE_TOOL = 'pialo_knowledge';

const NOTE_MAX_LENGTH = 3000;
const TODO_MAX_LENGTH = 1000;
const PLAN_MAX_LENGTH = 200_000;

export const KNOWLEDGE_TOOLS_ENTRY = 'pialo-knowledge-tools';

const parameters = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['list', 'save', 'delete', 'show'] },
    kind: { type: 'string', enum: ['note', 'todo', 'plan'] },
    id: { type: 'string', minLength: 1, maxLength: 256 },
    body: { type: 'string', maxLength: PLAN_MAX_LENGTH },
    title: { type: 'string', minLength: 1, maxLength: 200 },
    expected: { type: 'string', maxLength: PLAN_MAX_LENGTH },
    completed: { type: 'boolean' },
    planId: { anyOf: [{ type: 'string', minLength: 1, maxLength: 256 }, { type: 'null' }] },
    dependsOn: { type: 'array', maxItems: 200, items: { type: 'string', minLength: 1, maxLength: 256 } },
    ready: { type: 'boolean' },
    sessionId: { anyOf: [{ type: 'string', minLength: 1, maxLength: 200 }, { type: 'null' }] },
  },
  required: ['action'],
  additionalProperties: false,
};
// SAFETY: Pi validates tool arguments against this JSON Schema through TypeBox, whose schema type is structural.
const toolParameters = parameters as ToolDefinition['parameters'];

const argumentSchema = z.object({
  action: z.enum(['list', 'save', 'delete', 'show']),
  kind: z.enum(['note', 'todo', 'plan']).optional(),
  id: z.string().min(1).max(256).optional(),
  body: z.string().max(PLAN_MAX_LENGTH).optional(),
  title: z.string().min(1).max(200).optional(),
  expected: z.string().max(PLAN_MAX_LENGTH).optional(),
  completed: z.boolean().optional(),
  planId: z.string().min(1).max(256).nullable().optional(),
  dependsOn: z.array(z.string().min(1).max(256)).max(200).optional(),
  ready: z.boolean().optional(),
  sessionId: z.string().min(1).max(200).nullable().optional(),
}).strict();

export type KnowledgeArguments = z.infer<typeof argumentSchema>;
export type KnowledgeAction = KnowledgeArguments['action'];

const actionSchema = z.object({ action: z.enum(['list', 'save', 'delete', 'show']) }).passthrough();

type ProjectKnowledgeContext = Pick<
  ReturnType<typeof createProjectContextRuntime>,
  | 'readContext'
  | 'readPlan'
  | 'plansDirFor'
  | 'createNote'
  | 'updateNote'
  | 'deleteNote'
  | 'createTodo'
  | 'updateTodo'
  | 'deleteTodo'
  | 'createPlan'
  | 'updatePlan'
  | 'deletePlan'
  | 'setPlanSession'
>;

type KnowledgeContext = Awaited<ReturnType<ProjectKnowledgeContext['readContext']>>;
type KnowledgeNote = KnowledgeContext['notes'][number];
type KnowledgeTodo = KnowledgeContext['todos'][number];
type ReadPlan = Awaited<ReturnType<ProjectKnowledgeContext['readPlan']>>;

export type KnowledgePlanEntry = Pick<PublicPlan, 'id' | 'title' | 'source' | 'createdAt' | 'progress' | 'session'> & {
  path: string;
};

type StepsWarning = { warning?: string };

export type KnowledgeListData = {
  projectId: string;
  notes?: KnowledgeNote[];
  todos?: KnowledgeTodo[];
  plans?: KnowledgePlanEntry[];
  plan?: ReadPlan;
};

export type KnowledgeData =
  | KnowledgeListData
  | { projectId: string; note: KnowledgeNote }
  | { projectId: string; todo: KnowledgeTodo }
  | { projectId: string; plan: KnowledgePlanEntry } & StepsWarning
  | { projectId: string; deleted: true }
  | { projectId: string; planId: string; shown: true };

export interface ShowPlanRequest {
  projectId: string;
  planId: string;
  title: string;
  directory: string;
  sessionId: string;
}

export interface KnowledgeExtensionDependencies {
  sessionId: string;
  directory: string;
  sessionKnowledgeRuntime: Pick<ReturnType<typeof createSessionKnowledgeRuntime>, 'buildPromptInjection'>;
  projectContextRuntime: ProjectKnowledgeContext;
  resolveKnowledgeProjectId: (directory: string) => Promise<string | null>;
  isSessionInProject: (sessionId: string, projectId: string) => Promise<boolean>;
  isEnabled?: () => Promise<boolean>;
  showPlan?: (request: ShowPlanRequest) => number;
  log?: { warn: (message: string, error?: Error) => void };
}

export type KnowledgeToolDetails =
  | { ok: true; action: `knowledge.${KnowledgeAction}`; data: KnowledgeData }
  | { ok: false; action: `knowledge.${KnowledgeAction}`; error: string };

export type KnowledgeToolResult = AgentToolResult<KnowledgeToolDetails>;

const envelopeOf = (action: KnowledgeAction) => `knowledge.${action}` as const;

const ok = (action: KnowledgeAction, data: KnowledgeData): KnowledgeToolResult => ({
  content: [{ type: 'text' as const, text: JSON.stringify({ ok: true, action: envelopeOf(action), data }, null, 2) }],
  details: { ok: true, action: envelopeOf(action), data },
});

const fail = (action: KnowledgeAction, message: string): KnowledgeToolResult => ({
  content: [{ type: 'text' as const, text: `pialo_knowledge failed: ${message}` }],
  details: { ok: false, action: envelopeOf(action), error: message },
  isError: true,
});

const readyTodos = <Todo extends { id: string; completed: boolean; dependsOn?: string[] }>(todos: Todo[]) => {
  const completed = new Set(todos.filter((todo) => todo.completed).map((todo) => todo.id));
  return todos.filter((todo) => !todo.completed && (todo.dependsOn ?? []).every((id) => completed.has(id)));
};

const stepsWarning = (raw: string): StepsWarning => (parsePlanProgress(raw)
  ? {}
  : {
    warning:
      'The plan has no `## Steps` checklist yet. Add one with coarse steps and tick a step when it is done.',
  });

export const createKnowledgeExtension = (dependencies: KnowledgeExtensionDependencies) => (
  (pi: ExtensionAPI): void => {
    const projectId = async () => {
      const resolved = await dependencies.resolveKnowledgeProjectId(dependencies.directory);
      if (!resolved) throw new Error('This session directory does not belong to a project');
      return resolved;
    };

    const isEnabled = () => dependencies.isEnabled?.() ?? Promise.resolve(true);

    const planEntries = async (owner: string, context: KnowledgeContext) => {
      const personalDir = dependencies.projectContextRuntime.plansDirFor(owner);
      const sharedDir = context.sharedPlansDir;
      return context.plans.map((plan): KnowledgePlanEntry => {
        const { file, pinned: _pinned, ...entry } = plan;
        const folder = plan.source === 'shared' ? sharedDir : personalDir;
        return { ...entry, path: folder ? path.join(folder, file) : '' };
      });
    };

    const listedPlan = async (owner: string, planId: string) =>
      (await planEntries(owner, await dependencies.projectContextRuntime.readContext(owner))).find((entry) => entry.id === planId);

    pi.registerTool({
      name: KNOWLEDGE_TOOL,
      label: 'Project knowledge',
      description:
        'Read and change the notes, backlog todos and markdown plans of this project. The project is the one the current session directory belongs to. ' +
        'Notes are short facts worth keeping at hand for later sessions. ' +
        'Todos are the project backlog: work that is planned but is not part of the task you are doing now. Never use them to track the steps of the current task. ' +
        'Plans are markdown documents that describe a larger piece of work; open every new plan with a `# title` and a `## Steps` checklist. ' +
        'Use action "list" to read, "save" to create or update, "delete" to remove and "show" to open a plan for the user.',
      parameters: toolParameters,
      executionMode: 'sequential',
      async execute(_toolCallId, rawArguments): Promise<KnowledgeToolResult> {
        const parsed = argumentSchema.safeParse(rawArguments);
        if (!parsed.success) {
          const named = actionSchema.safeParse(rawArguments);
          return fail(named.success ? named.data.action : 'list', parsed.error.issues.map((issue) => issue.message).join('; '));
        }
        const input = parsed.data;
        const action = input.action;
        try {
          if (!(await isEnabled())) return fail(action, 'The project knowledge tool is turned off in settings');
          const owner = await projectId();
          const runtime = dependencies.projectContextRuntime;

          if (action === 'list') {
            const context = await runtime.readContext(owner);
            const planId = input.planId ?? undefined;
            const ofPlan = <T extends { planId?: string }>(items: T[]) =>
              items.filter((item) => planId === undefined || item.planId === planId);
            const wants = (kind: 'note' | 'todo' | 'plan') => input.kind === undefined || input.kind === kind;
            const openTodos = input.ready === true ? readyTodos(context.todos) : context.todos;
            let plan: ReadPlan | undefined;
            if (wants('plan') && input.kind === 'plan' && input.id) {
              plan = await runtime.readPlan(owner, input.id);
              if (!plan) return fail(action, `Plan not found: ${input.id}`);
            }
            const data: KnowledgeListData = { projectId: owner };
            if (wants('note')) data.notes = ofPlan(context.notes);
            if (wants('todo')) data.todos = ofPlan(openTodos);
            if (wants('plan')) {
              data.plans = (await planEntries(owner, context)).filter((entry) => planId === undefined || entry.id === planId);
              if (plan) data.plan = plan;
            }
            return ok(action, data);
          }

          if (action === 'show') {
            if (input.kind !== 'plan' || !input.id) return fail(action, 'show needs kind "plan" and the id of a plan');
            if (!dependencies.showPlan) return fail(action, 'No window connection is available to show a plan');
            const plan = await runtime.readPlan(owner, input.id);
            if (!plan) return fail(action, `Plan not found: ${input.id}`);
            const delivered = dependencies.showPlan({
              projectId: owner,
              planId: input.id,
              title: plan.title,
              directory: dependencies.directory,
              sessionId: dependencies.sessionId,
            });
            if (delivered === 0) return fail(action, 'No Pialo window is connected to show the plan');
            return ok(action, { projectId: owner, planId: input.id, shown: true });
          }

          if (action === 'delete') {
            if (!input.kind || !input.id) return fail(action, 'delete needs kind and id');
            if (input.kind === 'note') {
              const result = await runtime.deleteNote(owner, input.id);
              if (!result.deleted) return fail(action, `Note not found: ${input.id}`);
            } else if (input.kind === 'todo') {
              await runtime.deleteTodo(owner, input.id);
            } else {
              const result = await runtime.deletePlan(owner, input.id);
              if (!result.deleted) return fail(action, `Plan not found: ${input.id}`);
            }
            return ok(action, { projectId: owner, deleted: true });
          }

          if (!input.kind) return fail(action, 'save needs kind');

          if (input.kind === 'note') {
            if (input.dependsOn !== undefined || input.sessionId !== undefined) {
              return fail(action, 'note save does not take dependsOn or sessionId');
            }
            const patch: NoteInput = {};
            if (input.planId !== undefined) patch.planId = input.planId;
            if (input.id) {
              if (input.body !== undefined) {
                if (input.body.length > NOTE_MAX_LENGTH) return fail(action, `note body must be at most ${NOTE_MAX_LENGTH} characters`);
                patch.body = input.body;
              }
              if (input.body === undefined && input.planId === undefined) return fail(action, 'note update needs body or planId');
              const result = await runtime.updateNote(
                owner,
                input.id,
                patch,
                input.expected === undefined ? {} : { expectedBody: input.expected },
              );
              if (!result) return fail(action, `Note not found: ${input.id}`);
              return ok(action, { projectId: owner, note: result.note });
            }
            if (input.expected !== undefined) return fail(action, 'expected only goes with the id of an existing note');
            if (!input.body?.trim()) return fail(action, 'note save needs body');
            if (input.body.length > NOTE_MAX_LENGTH) return fail(action, `note body must be at most ${NOTE_MAX_LENGTH} characters`);
            const noteInput: NoteInput = {
              body: input.body,
              source: 'agent',
              origin: { sessionId: dependencies.sessionId },
            };
            if (input.planId !== undefined) noteInput.planId = input.planId;
            const result = await runtime.createNote(owner, noteInput);
            return ok(action, { projectId: owner, note: result.note });
          }

          if (input.kind === 'todo') {
            if (input.expected !== undefined || input.sessionId !== undefined) {
              return fail(action, 'todo save does not take expected or sessionId');
            }
            if (input.body !== undefined && input.body.length > TODO_MAX_LENGTH) {
              return fail(action, `todo body must be at most ${TODO_MAX_LENGTH} characters`);
            }
            const todoInput: TodoInput = {};
            if (input.body !== undefined) todoInput.text = input.body;
            if (input.completed !== undefined) todoInput.completed = input.completed;
            if (input.planId !== undefined) todoInput.planId = input.planId;
            if (input.dependsOn !== undefined) todoInput.dependsOn = input.dependsOn;
            if (input.id) {
              if (Object.keys(todoInput).length === 0) return fail(action, 'todo update needs body, completed, planId or dependsOn');
              const context = await runtime.updateTodo(owner, input.id, todoInput);
              const todo = context.todos.find((entry) => entry.id === input.id);
              if (!todo) throw new Error(`Todo not found: ${input.id}`);
              return ok(action, { projectId: owner, todo });
            }
            if (!input.body?.trim()) return fail(action, 'todo save needs body');
            const result = await runtime.createTodo(owner, todoInput);
            return ok(action, { projectId: owner, todo: result.todo });
          }

          if (input.planId !== undefined || input.dependsOn !== undefined) {
            return fail(action, 'plan save does not take planId or dependsOn');
          }
          if (input.id) {
            if (input.sessionId !== undefined) {
              if (input.body !== undefined || input.expected !== undefined) return fail(action, 'a session link does not take body or expected');
              if (input.sessionId !== null && !await dependencies.isSessionInProject(input.sessionId, owner)) {
                return fail(action, 'The target session does not belong to this project');
              }
              const result = await runtime.setPlanSession(owner, input.id, { sessionId: input.sessionId });
              if (!result) return fail(action, `Plan not found: ${input.id}`);
              const plan = await listedPlan(owner, input.id);
              if (!plan) return fail(action, `Plan not found: ${input.id}`);
              return ok(action, { projectId: owner, plan });
            }
            if (input.body === undefined) return fail(action, 'plan update needs body or sessionId');
            const planPatch: PlanInput = { raw: input.body };
            if (input.title !== undefined) planPatch.title = input.title;
            const result = await runtime.updatePlan(
              owner,
              input.id,
              planPatch,
              input.expected === undefined ? {} : { expectedRaw: input.expected },
            );
            if (!result) return fail(action, `Plan not found: ${input.id}`);
            const plan = await listedPlan(owner, input.id);
            if (!plan) return fail(action, `Plan not found: ${input.id}`);
            return ok(action, { projectId: owner, plan, ...stepsWarning(result.raw) });
          }

          if (input.sessionId !== undefined) return fail(action, 'a session link needs the id of an existing plan');
          if (!input.body?.trim()) return fail(action, 'plan save needs body');
          const document = parsePlanMarkdown(input.body);
          if (!document.body.trim()) return fail(action, 'plan save needs body content below the title');
          const title = input.title ?? document.title;
          const result = await runtime.createPlan(owner, { title, body: document.body });
          const context = await runtime.readContext(owner);
          const plan = (await planEntries(owner, context)).find((entry) => entry.id === result.plan.id) ?? {
            id: result.plan.id,
            title: result.plan.title,
            source: 'personal',
            createdAt: result.plan.createdAt,
            path: '',
          };
          return ok(action, { projectId: owner, plan, ...stepsWarning(input.body) });
        } catch (error) {
          return fail(action, isRecord(error) && isString(error.message) ? error.message : String(error));
        }
      },
    });

    pi.on('before_agent_start', async (
      event: BeforeAgentStartEvent,
      ctx: ExtensionContext,
    ): Promise<BeforeAgentStartEventResult | void> => {
      try {
        await applyToolSettingGate(pi, event, ctx, {
          enabled: isEnabled(),
          toolNames: [KNOWLEDGE_TOOL],
          entryType: KNOWLEDGE_TOOLS_ENTRY,
        });
      } catch (error) {
        dependencies.log?.warn(
          'Project knowledge tool gate failed',
          error instanceof Error ? error : new Error(String(error)),
        );
      }
      try {
        const injected = await dependencies.sessionKnowledgeRuntime.buildPromptInjection(
          dependencies.sessionId,
          dependencies.directory,
        );
        if (!injected.trim()) return;
        return { systemPrompt: `${event.systemPrompt}\n\n${injected}` };
      } catch (error) {
        dependencies.log?.warn(
          'Project knowledge injection failed',
          error instanceof Error ? error : new Error(String(error)),
        );
        return;
      }
    });
  }
);
