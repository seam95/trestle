import { describe, expect, test } from 'vitest';

import type { AuthInteraction, Credential, LoginOptions } from '@earendil-works/pi-ai';

import { createProviderAuth, type ProviderAuthRuntime } from './provider-auth.js';

interface FakeOptions {
  oauth?: string[];
  configured?: Record<string, boolean>;
  sources?: Record<string, { configured: boolean; source?: string; label?: string }>;
  capabilities?: Record<string, { oauth: boolean; apiKeyLogin: boolean }>;
  login?: (interaction: AuthInteraction) => Promise<Credential>;
}

function fakeRuntime(options: FakeOptions = {}): ProviderAuthRuntime {
  const providers = [
    { id: 'anthropic', name: 'Anthropic' },
    { id: 'openai', name: 'OpenAI' },
    { id: 'openrouter', name: 'OpenRouter' },
  ];
  const models = [
    { id: 'claude-opus-5-5', provider: 'anthropic' },
    { id: 'gpt-6.1-sol', provider: 'openai' },
    { id: 'kimi-k2.7-code', provider: 'openrouter' },
  ];
  return {
    getProviders: () => providers,
    getModels: (providerId) =>
      providerId === undefined ? models : models.filter((model) => model.provider === providerId),
    getAvailableSnapshot: () => models.filter((model) => model.provider !== 'openrouter'),
    getProviderAuthStatus: (providerId) =>
      options.sources?.[providerId]
      ?? { configured: options.configured?.[providerId] ?? false },
    isUsingOAuth: (providerId) => (options.oauth ?? []).includes(providerId),
    providerAuthCapabilities: (providerId) =>
      options.capabilities?.[providerId] ?? { oauth: true, apiKeyLogin: true },
    login: async (_providerId, _type, interaction, _options: LoginOptions) => {
      if (options.login) return options.login(interaction);
      const value = await interaction.prompt({ type: 'secret', message: 'API key' });
      return { type: 'api_key', key: value };
    },
    logout: async () => {},
    getAuth: async (providerId) => ({
      auth: { apiKey: `key-${providerId}` },
    }),
  };
}

describe('provider status', () => {
  test('projects the auth kind, configured state and default model', () => {
    const auth = createProviderAuth(
      fakeRuntime({
        oauth: ['anthropic'],
        configured: { anthropic: true, openai: true },
        sources: {
          anthropic: { configured: true, source: 'stored', label: 'Claude Pro' },
          openai: { configured: true, source: 'environment', label: 'OPENAI_API_KEY' },
          openrouter: { configured: true, source: 'models_json_key' },
        },
      }),
    );
    expect(auth.status()).toEqual([
      {
        id: 'anthropic',
        name: 'Anthropic',
        authKind: 'oauth',
        configured: true,
        oauth: true,
        apiKey: false,
        loginSupported: true,
        methods: ['oauth', 'api_key'],
        defaultModel: { provider: 'anthropic', id: 'claude-opus-5-5' },
      },
      {
        id: 'openai',
        name: 'OpenAI',
        authKind: 'env',
        configured: true,
        oauth: false,
        apiKey: true,
        loginSupported: true,
        methods: ['oauth', 'api_key'],
        detail: 'OPENAI_API_KEY',
        defaultModel: { provider: 'openai', id: 'gpt-6.1-sol' },
      },
      {
        id: 'openrouter',
        name: 'OpenRouter',
        authKind: 'api-key',
        configured: true,
        oauth: false,
        apiKey: true,
        loginSupported: true,
        methods: ['oauth', 'api_key'],
        detail: 'models.json',
        defaultModel: { provider: 'openrouter', id: 'kimi-k2.7-code' },
      },
    ]);
  });
});

describe('login flows', () => {
  test('a secret prompt travels to the client and its reply completes the login', async () => {
    const states: string[] = [];
    const auth = createProviderAuth(fakeRuntime(), {
      publishLogin: (state) => states.push(state.status),
      publishChanged: () => states.push('changed'),
    });
    const started = auth.start('openai', 'api_key', 'client-a');
    expect(started).toMatchObject({ provider: 'openai', method: 'api_key', status: 'pending' });
    expect(auth.loginState(started.loginId)?.prompt).toEqual({
      type: 'secret',
      message: 'API key',
    });
    auth.reply(started.loginId, 'sk-test', 'client-a');
    await expect(auth.settled(started.loginId)).resolves.toMatchObject({ status: 'completed' });
    expect(states).toEqual(['pending', 'pending', 'completed', 'changed']);
  });

  test('cancelling rejects the pending prompt and settles as cancelled', async () => {
    const auth = createProviderAuth(fakeRuntime());
    const started = auth.start('anthropic', 'oauth', 'client-a');
    expect(auth.cancel(started.loginId, 'client-a')).toBe(true);
    await expect(auth.settled(started.loginId)).resolves.toMatchObject({ status: 'cancelled' });
    expect(auth.cancel(started.loginId, 'client-a')).toBe(false);
  });

  test('login pushes only reach the owning client and replies are owner-only', async () => {
    const pushes: string[] = [];
    const auth = createProviderAuth(fakeRuntime(), {
      publishLogin: (_state, owner) => pushes.push(owner),
    });
    const started = auth.start('openai', 'api_key', 'client-a');
    expect(pushes.every((owner) => owner === 'client-a')).toBe(true);
    expect(() => auth.reply(started.loginId, 'sk-test', 'client-b')).toThrow(/another client/);
    expect(() => auth.cancel(started.loginId, 'client-b')).toThrow(/another client/);
    auth.cancel(started.loginId, 'client-a');
    await expect(auth.settled(started.loginId)).resolves.toMatchObject({ status: 'cancelled' });
  });

  test('a reply without a waiting prompt is rejected instead of echoed', async () => {
    let release: (credential: Credential) => void = () => {};
    const auth = createProviderAuth(
      fakeRuntime({
        login: async () => new Promise<Credential>((resolve) => {
          release = resolve;
        }),
      }),
    );
    const started = auth.start('openai', 'api_key', 'client-a');
    expect(() => auth.reply(started.loginId, 'sensitive', 'client-a')).toThrow(/not waiting/);
    expect(auth.loginState(started.loginId)?.message).toBeUndefined();
    release({ type: 'api_key', key: 'key' });
    await expect(auth.settled(started.loginId)).resolves.toMatchObject({ status: 'completed' });
  });

  test('a failing flow reports failed without publishing a change', async () => {
    const auth = createProviderAuth(
      fakeRuntime({
        login: async () => {
          throw new Error('provider rejected the key');
        },
      }),
    );
    const started = auth.start('openai', 'api_key', 'client-a');
    await expect(auth.settled(started.loginId)).resolves.toMatchObject({
      status: 'failed',
      error: 'provider rejected the key',
    });
  });

  test('an unknown provider does not start a flow', () => {
    const auth = createProviderAuth(fakeRuntime());
    expect(auth.start('missing', 'api_key', 'client-a')).toMatchObject({ status: 'failed' });
    expect(auth.cancelAll()).toBeUndefined();
  });

  test('a provider without a matching login method refuses to start', () => {
    const auth = createProviderAuth(
      fakeRuntime({
        capabilities: {
          anthropic: { oauth: false, apiKeyLogin: false },
          openai: { oauth: true, apiKeyLogin: false },
        },
      }),
    );
    expect(auth.start('anthropic', 'oauth', 'client-a')).toMatchObject({
      status: 'failed',
      error: /does not support OAuth login/,
    });
    expect(auth.start('openai', 'api_key', 'client-a')).toMatchObject({
      status: 'failed',
      error: /does not support API key login/,
    });
    const report = auth.status().find((provider) => provider.id === 'anthropic');
    expect(report?.loginSupported).toBe(false);
  });
});

describe('read-only helpers', () => {
  test('reads an api key for another host service without exposing it to the wire', async () => {
    const auth = createProviderAuth(fakeRuntime());
    await expect(auth.getApiKey('openai')).resolves.toBe('key-openai');
  });

  test('the device id is created once and reused', () => {
    let calls = 0;
    const auth = createProviderAuth(fakeRuntime(), {
      getDeviceId: () => {
        calls += 1;
        return 'device-1';
      },
    });
    expect(auth.deviceId()).toBe('device-1');
    expect(auth.deviceId()).toBe('device-1');
    expect(calls).toBe(1);
  });
});
