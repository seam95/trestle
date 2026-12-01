import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { createModelsFileRuntime } from './models-file.js';

let agentDir = '';

beforeEach(() => {
  agentDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-pi-models-'));
  process.env.PI_CODING_AGENT_DIR = agentDir;
});

afterEach(() => {
  delete process.env.PI_CODING_AGENT_DIR;
  fs.rmSync(agentDir, { recursive: true, force: true });
});

const modelsPath = () => path.join(agentDir, 'models.json');

describe('custom endpoints', () => {
  test('saves, lists, updates and removes an endpoint while keeping comments and a BOM', async () => {
    fs.writeFileSync(
      modelsPath(),
      '\uFEFF{\n  // keep this note\n  "providers": {}\n}\n',
    );
    const runtime = createModelsFileRuntime();
    const saved = await runtime.saveCustomEndpoint({
      name: 'Local Gateway',
      baseUrl: 'http://127.0.0.1:8080/v1',
      api: 'openai-responses',
      apiKey: 'sk-first',
      models: ['house-model'],
    });
    expect(saved).toEqual({
      id: 'custom-local-gateway',
      name: 'Local Gateway',
      baseUrl: 'http://127.0.0.1:8080/v1',
      api: 'openai-responses',
      hasApiKey: true,
      models: [{ id: 'house-model' }],
    });
    const source = fs.readFileSync(modelsPath(), 'utf8');
    expect(source.startsWith('\uFEFF')).toBe(true);
    expect(source).toContain('// keep this note');
    expect(runtime.listCustomEndpoints()).toEqual([saved]);

    const updated = await runtime.saveCustomEndpoint({
      id: 'custom-local-gateway',
      name: 'Local Gateway 2',
      baseUrl: 'http://127.0.0.1:9090/v1',
      api: 'anthropic-messages',
    });
    expect(updated.hasApiKey).toBe(true);
    expect(updated.models).toEqual([{ id: 'house-model' }]);

    const cleared = await runtime.saveCustomEndpoint({
      id: 'custom-local-gateway',
      name: 'Local Gateway 2',
      baseUrl: 'http://127.0.0.1:9090/v1',
      api: 'anthropic-messages',
      apiKey: '',
    });
    expect(cleared.hasApiKey).toBe(false);

    await expect(runtime.removeCustomEndpoint('custom-local-gateway')).resolves.toBe(true);
    expect(runtime.listCustomEndpoints()).toEqual([]);
    expect(fs.readFileSync(modelsPath(), 'utf8')).toContain('// keep this note');
  });

  test('refuses an invalid models file and leaves it untouched', async () => {
    fs.writeFileSync(modelsPath(), '{ not json');
    const runtime = createModelsFileRuntime();
    await expect(
      runtime.saveCustomEndpoint({
        name: 'Broken',
        baseUrl: 'http://127.0.0.1:1',
        api: 'openai-completions',
      }),
    ).rejects.toThrow(/isn't valid JSON/);
    expect(fs.readFileSync(modelsPath(), 'utf8')).toBe('{ not json');
  });
});

describe('model overrides', () => {
  test('sets and clears a context window override', async () => {
    const runtime = createModelsFileRuntime();
    fs.writeFileSync(
      modelsPath(),
      JSON.stringify({ providers: { openai: { name: 'OpenAI' } } }),
    );
    await runtime.setContextWindow('openai', 'gpt-6.1-sol', 600_000);
    expect(runtime.listContextEntries()).toEqual([
      { provider: 'openai', id: 'gpt-6.1-sol', contextWindow: 600_000, override: 600_000 },
    ]);
    await runtime.setContextWindow('openai', 'gpt-6.1-sol', null);
    expect(runtime.listContextEntries()).toEqual([]);
  });

  test('sets and clears the server fallback list', async () => {
    const runtime = createModelsFileRuntime();
    fs.writeFileSync(modelsPath(), JSON.stringify({ providers: {} }));
    await runtime.setServerFallback('anthropic', 'claude-opus-5-5', [
      { provider: 'anthropic', model: 'claude-sonnet-5-5', cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 } },
    ]);
    const document = runtime.readDocument();
    expect(document.providers.anthropic).toMatchObject({
      modelOverrides: {
        'claude-opus-5-5': {
          compat: { allowedFallbackModels: [{ provider: 'anthropic', model: 'claude-sonnet-5-5' }] },
        },
      },
    });
    await runtime.setServerFallback('anthropic', 'claude-opus-5-5', null);
    expect(
      runtime.readDocument().providers.anthropic?.modelOverrides?.['claude-opus-5-5'],
    ).toEqual({ compat: {} });
  });
});
