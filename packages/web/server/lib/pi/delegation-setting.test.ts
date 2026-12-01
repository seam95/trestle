import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { z } from 'zod';

import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  type AgentSession,
  type ExtensionAPI,
  type InlineExtension,
} from '@earendil-works/pi-coding-agent';

import { createDelegationExtension } from './extensions/delegation.js';
import { createDelegationSettingController, type BuiltinPluginSwitchKey } from './delegation-settings.js';
import type { PiSessionEntry } from './session-lifecycle.js';
import { buildSessionSettings } from './settings-view.js';

interface CapturedRequest {
  tools: string[];
  system: string;
}

const messageSchema = z.object({
  role: z.string(),
  content: z.union([z.string(), z.array(z.object({ type: z.string(), text: z.string().optional() }))]),
});

const requestSchema = z.object({
  model: z.string(),
  tools: z.array(z.object({ function: z.object({ name: z.string() }).optional() })).optional(),
  messages: z.array(messageSchema),
});

const sse = z.object({
  id: z.string(),
  object: z.literal('chat.completion.chunk'),
  created: z.number(),
  model: z.string(),
  choices: z.array(z.object({
    index: z.number(),
    delta: z.record(z.string(), z.string().nullable()),
    finish_reason: z.string().nullable(),
  })),
});

let server: http.Server;
let port = 0;
let root = '';
let projectDir = '';
let agentDir = '';
let modelsJson = '';
let captured: CapturedRequest[] = [];
let enabled = true;
const originalAgentDir = process.env.PI_CODING_AGENT_DIR;

function chunk(model: string, delta: Record<string, string | null>, finishReason: string | null): string {
  return `data: ${JSON.stringify(sse.parse({
    id: 'chatcmpl-fixture',
    object: 'chat.completion.chunk',
    created: Date.now(),
    model,
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  }))}\n\n`;
}

beforeAll(async () => {
  server = http.createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (value: Buffer) => chunks.push(value));
    request.on('end', () => {
      const body = requestSchema.parse(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      const system = body.messages.find((message) => message.role === 'system')?.content ?? '';
      captured.push({
        tools: (body.tools ?? []).map((tool) => tool.function?.name ?? ''),
        system: Array.isArray(system) ? '' : system,
      });
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.write(chunk(body.model, { role: 'assistant', content: 'fixture answer' }, null));
      response.write(chunk(body.model, {}, 'stop'));
      response.write('data: [DONE]\n\n');
      response.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  // SAFETY: listen(0) with a host address binds a TCP socket, so address() is an AddressInfo.
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-delegation-setting-'));
  projectDir = path.join(root, 'project');
  agentDir = path.join(root, 'agent');
  fs.mkdirSync(projectDir, { recursive: true });
  fs.mkdirSync(agentDir, { recursive: true });
  process.env.PI_CODING_AGENT_DIR = agentDir;
  process.env.PI_OFFLINE = '1';
  modelsJson = path.join(root, 'models.json');
  fs.writeFileSync(modelsJson, JSON.stringify({
    providers: {
      fixture: {
        baseUrl: `http://127.0.0.1:${port}/v1`,
        api: 'openai-completions',
        apiKey: 'fixture',
        models: [{ id: 'parent', name: 'Parent Fixture' }],
      },
    },
  }));
  captured = [];
  enabled = true;
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  if (originalAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = originalAgentDir;
});

const fixtureTools = (pi: ExtensionAPI): void => {
  pi.registerTool({
    name: 'Agent',
    label: 'Agent',
    description: 'fixture agent tool',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    async execute() {
      return { content: [{ type: 'text' as const, text: 'fixture agent result' }], details: {} };
    },
  });
  pi.registerTool({
    name: 'get_subagent_result',
    label: 'Subagent result',
    description: 'fixture result tool',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    async execute() {
      return { content: [{ type: 'text' as const, text: 'fixture result' }], details: {} };
    },
  });
};

const extensions = (): InlineExtension[] => [
  {
    name: 'fixture-knowledge',
    hidden: true,
    factory: (pi: ExtensionAPI) => {
      pi.on('before_agent_start', (event) => ({
        systemPrompt: `${event.systemPrompt}\nFIXTURE_PROJECT_KNOWLEDGE`,
      }));
    },
  },
  createDelegationExtension({
    isEnabled: () => enabled,
    registerTools: fixtureTools,
    announceRoles: async () => ({ catalog: 'FIXTURE_ROLE_PROMPT', signature: {} }),
  }),
];

async function openSession(): Promise<AgentSession> {
  const settings = buildSessionSettings(projectDir, false, () => true);
  const loader = new DefaultResourceLoader({
    cwd: projectDir,
    agentDir,
    settingsManager: settings,
    extensionFactories: extensions(),
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
  });
  await loader.reload();
  const runtime = await ModelRuntime.create({
    allowModelNetwork: false,
    modelsPath: modelsJson,
    refreshOnCreate: false,
  });
  const model = runtime.getModel('fixture', 'parent');
  if (!model) throw new Error('fixture model missing');
  const manager = SessionManager.create(projectDir, path.join(root, 'sessions'));
  const { session } = await createAgentSession({
    cwd: projectDir,
    sessionManager: manager,
    settingsManager: settings,
    modelRuntime: runtime,
    model,
    resourceLoader: loader,
  });
  return session;
}

async function promptTurn(session: AgentSession, text: string): Promise<void> {
  const settled = new Promise<void>((resolve) => {
    const unsubscribe = session.subscribe((event) => {
      if (event.type !== 'agent_settled') return;
      unsubscribe();
      resolve();
    });
  });
  await session.prompt(text);
  await settled;
}

describe('builtin plugin switches', () => {
  interface ReloadRecorder {
    entry: PiSessionEntry;
    calls: number;
    maxConcurrent: number;
    started: Promise<void>;
    release: () => void;
    failNext: boolean;
  }

  const recorder = (): ReloadRecorder => {
    let active = 0;
    let startedResolve: (() => void) | undefined;
    let releaseResolve: (() => void) | undefined;
    const started = new Promise<void>((resolve) => { startedResolve = resolve; });
    const released = new Promise<void>((resolve) => { releaseResolve = resolve; });
    // SAFETY: the recorder assigns every field before any reload can run.
    const result = {} as ReloadRecorder;
    // SAFETY: the reload barrier reads only the members assigned below.
    const session = Object.create(null) as AgentSession;
    Object.assign(session, {
      sessionId: 'session-1',
      isIdle: true,
      pendingMessageCount: 0,
      isStreaming: false,
      getAllTools: () => [],
      getActiveToolNames: () => [],
      reload: async () => {
        result.calls += 1;
        active += 1;
        result.maxConcurrent = Math.max(result.maxConcurrent, active);
        startedResolve?.();
        if (result.failNext) {
          result.failNext = false;
          active -= 1;
          throw new Error('reload failed');
        }
        await released;
        active -= 1;
      },
    });
    // SAFETY: the reload barrier reads only session.isIdle, session.reload and the listed entry flags.
    result.entry = {
      ...({} as PiSessionEntry),
      session,
      disposed: false,
      pendingReload: null,
      manualCompactionInProgress: false,
      piCompactionInProgress: false,
    };
    result.calls = 0;
    result.maxConcurrent = 0;
    result.started = started;
    result.release = () => releaseResolve?.();
    result.failNext = false;
    return result;
  };

  const controllerFor = (
    target: ReloadRecorder,
    states: Record<BuiltinPluginSwitchKey, boolean>,
  ) => createDelegationSettingController({
    isEnabled: { subagents: () => states.subagents, subsessions: () => states.subsessions },
    stopActive: async () => {},
    sessions: () => [target.entry],
    inputQueue: () => ({ holdInputs: () => {}, resumeInputs: async () => {} }),
    onChanged: () => {},
  });

  test('tracks subagents and subsessions activationState independently via affectedKeys over one serialized reload barrier', async () => {
    const target = recorder();
    const states = { subagents: true, subsessions: true };
    const controller = controllerFor(target, states);

    states.subagents = false;
    const first = controller.apply(false, 'subagents');
    await target.started;
    expect(controller.activationState('subagents')).toBe('applying');
    expect(controller.activationState('subsessions')).toBe('enabled');

    states.subsessions = false;
    const second = controller.apply(false, 'subsessions');
    expect(controller.activationState('subsessions')).toBe('applying');
    target.release();
    await Promise.all([first, second]);

    expect(target.calls).toBe(2);
    expect(target.maxConcurrent).toBe(1);
    expect(controller.activationState('subagents')).toBe('disabled');
    expect(controller.activationState('subsessions')).toBe('disabled');
  });

  test('a failed subagents reload leaves the subsessions state untouched', async () => {
    const target = recorder();
    target.failNext = true;
    const states = { subagents: true, subsessions: true };
    const controller = controllerFor(target, states);

    states.subagents = false;
    await controller.apply(false, 'subagents');
    expect(controller.activationState('subagents')).toBe('failed');
    expect(controller.activationState('subsessions')).toBe('enabled');
  });

  test('toggling subsessions after a failed subagents reload settles both switches without sticking in applying', async () => {
    const target = recorder();
    target.failNext = true;
    let changed = 0;
    const states = { subagents: true, subsessions: true };
    const controller = createDelegationSettingController({
      isEnabled: { subagents: () => states.subagents, subsessions: () => states.subsessions },
      stopActive: async () => {},
      sessions: () => [target.entry],
      inputQueue: () => ({ holdInputs: () => {}, resumeInputs: async () => {} }),
      onChanged: () => { changed += 1; },
    });

    states.subagents = false;
    await controller.apply(false, 'subagents');
    expect(controller.activationState('subagents')).toBe('failed');
    expect(target.entry.delegationTransition).toBeDefined();

    const changedBefore = changed;
    states.subsessions = false;
    const second = controller.apply(false, 'subsessions');
    await Promise.resolve();
    target.release();
    await second;

    expect(target.entry.delegationTransition).toBeUndefined();
    expect(controller.activationState('subagents')).toBe('disabled');
    expect(controller.activationState('subsessions')).toBe('disabled');
    expect(changed).toBeGreaterThan(changedBefore);
  });
});

describe('delegation setting', () => {
  test('same live session emits neither delegation tools nor delegation instructions after disable', async () => {
    const session = await openSession();
    try {
      await promptTurn(session, 'first turn');
      expect(captured[0]?.tools).toContain('Agent');
      expect(captured[0]?.tools).toContain('get_subagent_result');
      // Code Mode and tool search build their catalogs from the discoverable set, not the active one.
      const discoverableWhileEnabled = session.getAllTools().map((tool) => tool.name);
      expect(discoverableWhileEnabled).toContain('Agent');
      expect(discoverableWhileEnabled).toContain('get_subagent_result');
      expect(captured[0]?.system).toContain('A subagent report is a statement, not proof');
      expect(captured[0]?.system).toContain('FIXTURE_PROJECT_KNOWLEDGE');

      enabled = false;
      await session.reload();
      await promptTurn(session, 'second turn');
      expect(captured[1]?.tools).not.toContain('Agent');
      expect(captured[1]?.tools).not.toContain('get_subagent_result');
      const discoverableWhileDisabled = session.getAllTools().map((tool) => tool.name);
      expect(discoverableWhileDisabled).not.toContain('Agent');
      expect(discoverableWhileDisabled).not.toContain('get_subagent_result');
      expect(captured[1]?.system).not.toContain('A subagent report is a statement, not proof');
      expect(captured[1]?.system).toContain('FIXTURE_PROJECT_KNOWLEDGE');

      enabled = true;
      await session.reload();
      await promptTurn(session, 'third turn');
      expect(captured[2]?.tools).toContain('Agent');
      expect(captured[2]?.system).toContain('A subagent report is a statement, not proof');
      const discoverableAfterReenable = session.getAllTools().map((tool) => tool.name);
      expect(discoverableAfterReenable).toContain('Agent');
      expect(discoverableAfterReenable).toContain('get_subagent_result');
    } finally {
      session.dispose();
    }
  });
});
