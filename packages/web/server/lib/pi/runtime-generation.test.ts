import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { ModelRuntime, readStoredCredential } from '@earendil-works/pi-coding-agent';

import { createPiRuntimeGenerationRuntime } from './runtime-generation.js';

let agentDir = '';

beforeEach(() => {
  agentDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-pi-generation-'));
  process.env.PI_CODING_AGENT_DIR = agentDir;
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.PI_CODING_AGENT_DIR;
  delete process.env.PI_OFFLINE;
  fs.rmSync(agentDir, { recursive: true, force: true });
});

describe('runtime generation', () => {
  test('the first generation is created once and reset starts the next one', async () => {
    const runtime = createPiRuntimeGenerationRuntime();
    const [first, second] = await Promise.all([runtime.getGeneration(), runtime.getGeneration()]);
    expect(second).toBe(first);
    expect(first.id).toBe(1);
    expect(first.providerIds.size).toBeGreaterThan(0);
    runtime.reset();
    const third = await runtime.getGeneration();
    expect(third.id).toBe(2);
  });

  test('the runtime is created offline', async () => {
    let observed: string | undefined;
    const runtime = createPiRuntimeGenerationRuntime({
      createRuntime: async () => {
        observed = process.env.PI_OFFLINE;
        return (await import('@earendil-works/pi-coding-agent')).ModelRuntime.create({
          allowModelNetwork: false,
          modelsPath: null,
        });
      },
    });
    await runtime.getGeneration();
    expect(observed).toBe('1');
    expect(process.env.PI_OFFLINE).toBeUndefined();
  });
});

describe('catalog refresh', () => {
  const deferred = () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { gate, release };
  };

  test('one refresh runs at a time for a runtime', async () => {
    const runtime = createPiRuntimeGenerationRuntime();
    const { gate, release } = deferred();
    let calls = 0;
    const refreshable: Pick<ModelRuntime, 'refresh'> = {
      refresh: async () => {
        calls += 1;
        await gate;
        return { aborted: false, errors: new Map() };
      },
    };
    const first = runtime.refreshCatalogs(refreshable);
    const second = runtime.refreshCatalogs(refreshable);
    await Promise.resolve();
    expect(calls).toBe(1);
    release();
    await expect(first).resolves.toEqual({ completed: true });
    await expect(second).resolves.toEqual({ completed: true });
    expect(calls).toBe(1);
  });

  test('a forced refresh queues behind the running one', async () => {
    const runtime = createPiRuntimeGenerationRuntime();
    const { gate, release } = deferred();
    const calls: boolean[] = [];
    const refreshable: Pick<ModelRuntime, 'refresh'> = {
      refresh: async (options) => {
        calls.push(options?.force === true);
        if (calls.length === 1) await gate;
        return { aborted: false, errors: new Map() };
      },
    };
    const first = runtime.refreshCatalogs(refreshable);
    const forced = runtime.refreshCatalogs(refreshable, { force: true });
    await Promise.resolve();
    expect(calls).toEqual([false]);
    release();
    await first;
    await forced;
    expect(calls).toEqual([false, true]);
  });

  test('a stalled refresh reports an incomplete catalog instead of hanging', async () => {
    const runtime = createPiRuntimeGenerationRuntime({ refreshTimeoutMs: 20 });
    const refreshable: Pick<ModelRuntime, 'refresh'> = {
      refresh: () => new Promise(() => {}),
    };
    await expect(runtime.refreshCatalogs(refreshable)).resolves.toEqual({ completed: false });
  });

  test('offline hosts skip the network refresh entirely', async () => {
    process.env.PI_OFFLINE = '1';
    const runtime = createPiRuntimeGenerationRuntime();
    let calls = 0;
    const refreshable: Pick<ModelRuntime, 'refresh'> = {
      refresh: async () => {
        calls += 1;
        return { aborted: false, errors: new Map() };
      },
    };
    await expect(runtime.refreshCatalogs(refreshable, { force: true })).resolves.toEqual({
      completed: true,
    });
    expect(calls).toBe(0);
  });
});

describe('credential settlement', () => {
  test('shutdown waits for a slow OAuth rotation to reach the real auth file', async () => {
    const provider = 'openai-codex';
    const authPath = path.join(agentDir, 'auth.json');
    fs.writeFileSync(authPath, JSON.stringify({ [provider]: {
      type: 'oauth', refresh: 'spent-fixture', access: 'expired-fixture', expires: 1, accountId: 'fixture',
    } }));
    let markStarted = () => {};
    let releaseResponse = () => {};
    const started = new Promise<void>((resolve) => { markStarted = resolve; });
    const responseReady = new Promise<void>((resolve) => { releaseResponse = resolve; });
    const tokenPayload = Buffer.from(JSON.stringify({
      'https://api.openai.com/auth': { chatgpt_account_id: 'fixture' },
    })).toString('base64url');
    vi.stubGlobal('fetch', async (url: URL | string) => {
      expect(new URL(url).pathname).toBe('/oauth/token');
      markStarted();
      await responseReady;
      return Response.json({ access_token: `fixture.${tokenPayload}.fixture`, refresh_token: 'rotated-fixture', expires_in: 3600 });
    });
    const host = createPiRuntimeGenerationRuntime({
      createRuntime: () => ModelRuntime.create({ authPath, modelsPath: null, refreshOnCreate: false }),
    });
    const { runtime } = await host.getGeneration();
    const refreshing = runtime.getAuth(provider);
    try {
      await Promise.race([started, refreshing.then(() => { throw new Error('OAuth refresh did not start'); })]);
      const settled = host.settleCredentialWrites();
      expect(readStoredCredential(provider, authPath)).toMatchObject({ refresh: 'spent-fixture' });
      releaseResponse();
      await expect(settled).resolves.toEqual({ settled: true, timedOut: false, failed: 0 });
      expect(readStoredCredential(provider, authPath)).toMatchObject({ refresh: 'rotated-fixture' });
    } finally {
      releaseResponse();
      await refreshing;
    }
  });

  test('an idle runtime reports a settled, empty result', async () => {
    const runtime = createPiRuntimeGenerationRuntime();
    await expect(runtime.settleCredentialWrites([], 50)).resolves.toEqual({
      settled: true,
      timedOut: false,
      failed: 0,
    });
  });

  test('a slow write reports a timeout instead of being swallowed', async () => {
    const runtime = createPiRuntimeGenerationRuntime();
    const stalled = {
      settleCredentialWrites: () => new Promise<void>(() => {}),
    };
    await expect(runtime.settleCredentialWrites([stalled], 20)).resolves.toEqual({
      settled: false,
      timedOut: true,
      failed: 0,
    });
  });

  test('a rejected write is counted and does not hide the others', async () => {
    const runtime = createPiRuntimeGenerationRuntime();
    const failing = {
      settleCredentialWrites: async () => { throw new Error('disk full'); },
    };
    const healthy = {
      settleCredentialWrites: async () => {},
    };
    await expect(runtime.settleCredentialWrites([failing, healthy], 100)).resolves.toEqual({
      settled: true,
      timedOut: false,
      failed: 1,
    });
  });

  test('one deadline bounds generation preparation and retains an already failed write', async () => {
    let finishCreation: (runtime: ModelRuntime) => void = () => {};
    const pending = new Promise<ModelRuntime>((resolve) => { finishCreation = resolve; });
    const runtime = createPiRuntimeGenerationRuntime({ createRuntime: () => pending });
    const preparing = runtime.getGeneration();
    try {
      const failing = { settleCredentialWrites: async () => { throw new Error('disk full'); } };
      await expect(runtime.settleCredentialWrites([failing], 20)).resolves.toEqual({
        settled: false, timedOut: true, failed: 1,
      });
    } finally {
      finishCreation(await ModelRuntime.create({ allowModelNetwork: false }));
      await preparing;
    }
  }, 1500);
});
