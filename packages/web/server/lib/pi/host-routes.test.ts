import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { HostPiSettings, WireJson } from '@pialo/contracts';

import { createHostEnvironmentRuntime } from './host-env.js';
import { createHostRoutes } from './host-routes.js';
import { createModelsFileRuntime } from './models-file.js';
import { createProviderAuth } from './provider-auth.js';
import { createPiRuntimeGenerationRuntime } from './runtime-generation.js';
import { writeHostPiSettings } from './settings-view.js';

let root = '';
let agentDir = '';
let dataDir = '';

const generation = createPiRuntimeGenerationRuntime();

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-host-routes-'));
  agentDir = path.join(root, 'agent');
  dataDir = path.join(root, 'data');
  fs.mkdirSync(agentDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });
  process.env.PI_CODING_AGENT_DIR = agentDir;
});

afterEach(() => {
  delete process.env.PI_CODING_AGENT_DIR;
  fs.rmSync(root, { recursive: true, force: true });
});

async function createRoutes(published: HostPiSettings[]) {
  const { runtime } = await generation.getGeneration();
  const providerAuth = createProviderAuth({
    getProviders: () => runtime.getProviders(),
    getModels: (providerId) => runtime.getModels(providerId),
    getAvailableSnapshot: () => runtime.getAvailableSnapshot(),
    getProviderAuthStatus: (providerId) => runtime.getProviderAuthStatus(providerId),
    isUsingOAuth: (providerId) => runtime.isUsingOAuth(providerId),
    login: (providerId, type, interaction, loginOptions) =>
      runtime.login(providerId, type, interaction, loginOptions),
    logout: (providerId, logoutOptions) => runtime.logout(providerId, logoutOptions),
    getAuth: (providerId) => runtime.getAuth(providerId),
    providerAuthCapabilities: (providerId) => {
      const auth = runtime.getProvider(providerId)?.auth;
      return {
        oauth: auth?.oauth !== undefined && auth?.oauth !== null,
        apiKeyLogin: auth?.apiKey?.login !== undefined && auth?.apiKey?.login !== null,
      };
    },
  });

  return createHostRoutes({
    generation,
    modelsFile: createModelsFileRuntime(),
    hostEnvironment: createHostEnvironmentRuntime({ dataDir }),
    getProviderAuth: () => providerAuth,
    publishProviderStatus: () => {},
    publishHostDefaults: () => {},
    publishHostPiSettings: (setting) => published.push(setting),
  });
}

describe('host Pi settings routes', () => {
  test('get returns the defaults and does not wait for the model runtime', async () => {
    const published: HostPiSettings[] = [];
    const routes = await createRoutes(published);

    expect(routes.handles('host.piSettingsGet')).toBe(true);
    const result = await routes.handleRequest('host.piSettingsGet', {}, 'client');
    expect(result).toMatchObject({
      transport: 'auto',
      compaction: { enabled: true, reserveTokens: 16384, keepRecentTokens: 20000 },
      codemodeEnabled: true,
    });
    expect(published).toEqual([]);
  });

  test('set rejects values outside the contract', async () => {
    const routes = await createRoutes([]);
    const invalid: WireJson[] = [
      { compaction: { reserveTokens: -1 } },
      { compaction: { keepRecentTokens: 2_000_001 } },
      { retry: { maxRetries: 21 } },
      { modelThinkingLevels: { noSlash: 'high' } },
      { shellPath: 'a\0b' },
      { npmCommand: ['a\0b'] },
    ];

    for (const params of invalid) {
      await expect(
        routes.handleRequest('host.piSettingsSet', params, 'client'),
      ).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    }
  });

  test('set writes the settings and publishes the saved value', async () => {
    const published: HostPiSettings[] = [];
    const routes = await createRoutes(published);

    const result = await routes.handleRequest(
      'host.piSettingsSet',
      {
        transport: 'websocket',
        retry: { maxRetries: 4 },
        modelThinkingLevels: { 'openai/gpt-5': 'high' },
      },
      'client',
    );

    expect(result).toMatchObject({
      transport: 'websocket',
      retry: { enabled: true, maxRetries: 4 },
      modelThinkingLevels: { 'openai/gpt-5': 'high' },
    });
    expect(published).toHaveLength(1);
    expect(published[0]).toMatchObject({ transport: 'websocket', codemodeEnabled: true });
  });

  test('set refuses a malformed settings file with the write error code', async () => {
    fs.writeFileSync(path.join(agentDir, 'settings.json'), '{ not json');
    const routes = await createRoutes([]);

    await expect(
      routes.handleRequest('host.piSettingsSet', { transport: 'sse' }, 'client'),
    ).rejects.toMatchObject({ code: 'PI_SETTINGS_WRITE_FAILED' });
  });

  test('get reflects a value written through the settings view', async () => {
    await writeHostPiSettings({ codemodeEnabled: false, shellPath: '/bin/zsh' });
    const routes = await createRoutes([]);

    const result = await routes.handleRequest('host.piSettingsGet', {}, 'client');
    expect(result).toMatchObject({ codemodeEnabled: false, shellPath: '/bin/zsh' });
  });
});
