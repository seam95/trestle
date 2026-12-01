import type {
  AuthEvent,
  AuthInteraction,
  AuthPrompt,
  Credential,
  LoginOptions,
} from '@earendil-works/pi-ai';
import { getAgentDir } from '@earendil-works/pi-coding-agent';
import type {
  ModelRef,
  ProviderAuthKind,
  ProviderLoginMethod,
  ProviderLoginPrompt,
  ProviderLoginState,
  ProviderStatus,
  WireModelAuth,
} from '@pialo/contracts';

import { PiHostError } from './errors.js';
import { createPiSettings } from './settings-view.js';

export interface ProviderAuthRuntime {
  getProviders(): readonly { id: string; name: string }[];
  getModels(providerId?: string): readonly { id: string; provider: string }[];
  getAvailableSnapshot(): readonly { id: string; provider: string }[];
  getProviderAuthStatus(providerId: string): { configured: boolean; source?: string; label?: string };
  isUsingOAuth(providerId: string): boolean;
  login(
    providerId: string,
    type: ProviderLoginMethod,
    interaction: AuthInteraction,
    options?: LoginOptions,
  ): Promise<Credential>;
  logout(providerId: string, options?: { signal?: AbortSignal }): Promise<void>;
  getAuth(providerId: string): Promise<{ auth: { apiKey?: string } } | undefined>;
  providerAuthCapabilities(providerId: string): { oauth: boolean; apiKeyLogin: boolean };
}

export interface ProviderAuthOptions {
  agentName?: string;
  publishLogin?: (state: ProviderLoginState, ownerClientKey: string) => void;
  publishChanged?: () => void;
  getDeviceId?: () => string;
}

export function providerAuthSummary(
  runtime: Pick<ProviderAuthRuntime, 'getProviderAuthStatus' | 'isUsingOAuth'>,
  providerId: string,
): WireModelAuth {
  const auth = authKindOf(runtime, providerId);
  const summary: WireModelAuth = { kind: auth.kind };
  if (auth.detail !== null) summary.detail = auth.detail;
  return summary;
}

export interface ProviderAuth {
  status: () => ProviderStatus[];
  start: (
    provider: string,
    method: ProviderLoginMethod,
    ownerClientKey: string,
  ) => ProviderLoginState;
  loginState: (loginId: string) => ProviderLoginState | undefined;
  settled: (loginId: string) => Promise<ProviderLoginState>;
  reply: (loginId: string, value: string, ownerClientKey: string) => void;
  cancel: (loginId: string, ownerClientKey: string) => boolean;
  cancelAll: () => void;
  logout: (provider: string) => Promise<void>;
  getApiKey: (provider: string) => Promise<string | null>;
  deviceId: () => string;
}

interface LoginRecord {
  state: ProviderLoginState;
  ownerClientKey: string;
  controller: AbortController;
  pendingResolve: ((value: string) => void) | null;
  pendingReject: ((error: Error) => void) | null;
  settled: Promise<ProviderLoginState>;
  finish: (state: ProviderLoginState) => void;
}

interface AuthKind {
  kind: ProviderAuthKind;
  detail: string | null;
}

interface LoginOption {
  id: string;
  label: string;
  description?: string;
}

const MAX_RETAINED_LOGINS = 32;

function authEventMessage(event: AuthEvent): string {
  if (event.type === 'info' || event.type === 'progress') return event.message;
  if (event.type === 'auth_url') return event.instructions ?? `Sign in at ${event.url}`;
  return `Enter code ${event.userCode} at ${event.verificationUri}`;
}

function withoutPrompt(state: ProviderLoginState): ProviderLoginState {
  const { prompt: _prompt, ...rest } = state;
  return rest;
}

function toPrompt(prompt: AuthPrompt): ProviderLoginPrompt {
  if (prompt.type === 'select') {
    return {
      type: 'select',
      message: prompt.message,
      options: prompt.options.map((option) => {
        const projected: LoginOption = { id: option.id, label: option.label };
        if (option.description !== undefined) projected.description = option.description;
        return projected;
      }),
    };
  }
  const projected: ProviderLoginPrompt = { type: prompt.type, message: prompt.message };
  if (prompt.placeholder !== undefined) projected.placeholder = prompt.placeholder;
  return projected;
}

type ProviderAuthStatusView = Pick<ProviderAuthRuntime, 'getProviderAuthStatus' | 'isUsingOAuth'>;

function authKindOf(runtime: ProviderAuthStatusView, providerId: string): AuthKind {
  const status = runtime.getProviderAuthStatus(providerId);
  if (runtime.isUsingOAuth(providerId)) return { kind: 'oauth', detail: null };
  if (status.source === 'environment') {
    return { kind: 'env', detail: status.label ?? null };
  }
  if (status.source === 'models_json_key' || status.source === 'models_json_command') {
    return { kind: 'api-key', detail: status.label ?? 'models.json' };
  }
  if (status.configured) return { kind: 'api-key', detail: status.label ?? null };
  return { kind: 'other', detail: null };
}

function defaultModelOf(runtime: ProviderAuthRuntime, providerId: string): ModelRef | undefined {
  const available = runtime.getAvailableSnapshot().find((model) => model.provider === providerId);
  if (available) return { provider: available.provider, id: available.id };
  const catalog = runtime.getModels(providerId)[0];
  return catalog ? { provider: providerId, id: catalog.id } : undefined;
}

export function createProviderAuth(
  runtime: ProviderAuthRuntime,
  options: ProviderAuthOptions = {},
): ProviderAuth {
  const records = new Map<string, LoginRecord>();
  let deviceId: string | null = null;

  const publish = (record: LoginRecord) => {
    options.publishLogin?.(record.state, record.ownerClientKey);
  };

  const finish = (record: LoginRecord, next: ProviderLoginState) => {
    record.state = next;
    publish(record);
    record.finish(next);
    record.pendingResolve = null;
    record.pendingReject = null;
    if (records.size > MAX_RETAINED_LOGINS) {
      for (const [id, retained] of records) {
        if (id === record.state.loginId) continue;
        if (retained.state.status === 'pending') continue;
        records.delete(id);
        break;
      }
    }
  };

  const deviceIdOf = (): string => {
    if (deviceId !== null) return deviceId;
    deviceId =
      options.getDeviceId?.()
      ?? createPiSettings(getAgentDir(), getAgentDir(), { packages: 'none' }).getOrCreateDeviceId();
    return deviceId;
  };

  const start = (
    provider: string,
    method: ProviderLoginMethod,
    ownerClientKey: string,
  ): ProviderLoginState => {
    const known = runtime.getProviders().some((entry) => entry.id === provider);
    if (!known) {
      return {
        loginId: '',
        provider,
        method,
        status: 'failed',
        error: `Unknown provider: ${provider}`,
      };
    }
    const capabilities = runtime.providerAuthCapabilities(provider);
    if ((method === 'oauth' && !capabilities.oauth) || (method === 'api_key' && !capabilities.apiKeyLogin)) {
      return {
        loginId: '',
        provider,
        method,
        status: 'failed',
        error: `Provider ${provider} does not support ${method === 'oauth' ? 'OAuth' : 'API key'} login`,
      };
    }
    for (const [id, record] of records) {
      if (record.state.provider === provider && record.state.status === 'pending') {
        records.delete(id);
        record.controller.abort();
      }
    }
    const loginId = `${provider}:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 10)}`;
    const controller = new AbortController();
    let settle: (state: ProviderLoginState) => void = () => {};
    const settled = new Promise<ProviderLoginState>((resolve) => {
      settle = resolve;
    });
    const record: LoginRecord = {
      state: { loginId, provider, method, status: 'pending' },
      ownerClientKey,
      controller,
      pendingResolve: null,
      pendingReject: null,
      settled,
      finish: settle,
    };
    records.set(loginId, record);
    publish(record);

    const interaction: AuthInteraction = {
      signal: controller.signal,
      prompt: (prompt) =>
        new Promise<string>((resolve, reject) => {
          if (controller.signal.aborted) {
            reject(new Error('login cancelled'));
            return;
          }
          record.state = { ...record.state, prompt: toPrompt(prompt) };
          publish(record);
          record.pendingResolve = (value) => {
            record.state = withoutPrompt(record.state);
            resolve(value);
          };
          record.pendingReject = reject;
          prompt.signal?.addEventListener('abort', () => {
            if (record.pendingReject === reject) {
              record.pendingResolve = null;
              record.pendingReject = null;
              reject(new Error('login prompt cancelled'));
            }
          });
        }),
      notify: (event) => {
        const next: ProviderLoginState = {
          ...record.state,
          message: authEventMessage(event),
        };
        if (event.type === 'auth_url') next.authUrl = event.url;
        if (event.type === 'device_code') {
          next.authUrl = event.verificationUri;
          next.deviceCode = event.userCode;
        }
        record.state = next;
        publish(record);
      },
    };

    const loginOptions: LoginOptions = { getDeviceId: () => deviceIdOf() };
    if (options.agentName !== undefined) loginOptions.agentName = options.agentName;

    void runtime.login(provider, method, interaction, loginOptions).then(
      () => {
        if (controller.signal.aborted) {
          finish(record, withoutPrompt({ ...record.state, status: 'cancelled' }));
          return;
        }
        finish(record, withoutPrompt({ ...record.state, status: 'completed' }));
        options.publishChanged?.();
      },
      (cause: unknown) => {
        if (controller.signal.aborted) {
          finish(record, withoutPrompt({ ...record.state, status: 'cancelled' }));
          return;
        }
        finish(
          record,
          withoutPrompt({
            ...record.state,
            status: 'failed',
            error: cause instanceof Error ? cause.message : String(cause),
          }),
        );
      },
    );

    return record.state;
  };

  const settled = (loginId: string): Promise<ProviderLoginState> => {
    const record = records.get(loginId);
    if (!record) return Promise.reject(new Error(`Unknown login: ${loginId}`));
    return record.settled;
  };

  const ownedRecord = (loginId: string, ownerClientKey: string): LoginRecord | undefined => {
    const record = records.get(loginId);
    if (!record) return undefined;
    if (record.ownerClientKey !== ownerClientKey) {
      throw new PiHostError('LOGIN_NOT_OWNER', 'This login belongs to another client');
    }
    return record;
  };

  const reply = (loginId: string, value: string, ownerClientKey: string): void => {
    const record = ownedRecord(loginId, ownerClientKey);
    if (!record || record.state.status !== 'pending') {
      throw new PiHostError('LOGIN_NOT_FOUND', `Unknown or finished login: ${loginId}`);
    }
    const resolve = record.pendingResolve;
    if (!resolve) {
      throw new PiHostError('LOGIN_NOT_FOUND', 'The login is not waiting for a reply');
    }
    record.pendingResolve = null;
    record.pendingReject = null;
    resolve(value);
  };

  const cancel = (loginId: string, ownerClientKey: string): boolean => {
    const record = ownedRecord(loginId, ownerClientKey);
    if (!record || record.state.status !== 'pending') return false;
    record.controller.abort();
    const reject = record.pendingReject;
    record.pendingResolve = null;
    record.pendingReject = null;
    reject?.(new Error('login cancelled'));
    finish(record, withoutPrompt({ ...record.state, status: 'cancelled' }));
    return true;
  };

  const cancelAll = (): void => {
    for (const record of [...records.values()]) {
      if (record.state.status === 'pending') cancel(record.state.loginId, record.ownerClientKey);
    }
  };

  const status = (): ProviderStatus[] =>
    runtime.getProviders().map((provider) => {
      const auth = authKindOf(runtime, provider.id);
      const configured = runtime.getProviderAuthStatus(provider.id).configured;
      const oauth = runtime.isUsingOAuth(provider.id);
      const capabilities = runtime.providerAuthCapabilities(provider.id);
      const model = defaultModelOf(runtime, provider.id);
      const methods: ProviderLoginMethod[] = [];
      if (capabilities.oauth) methods.push('oauth');
      if (capabilities.apiKeyLogin) methods.push('api_key');
      const projected: ProviderStatus = {
        id: provider.id,
        name: provider.name,
        authKind: auth.kind,
        configured,
        oauth,
        apiKey: configured && !oauth,
        loginSupported: methods.length > 0,
        methods,
      };
      if (auth.detail !== null) projected.detail = auth.detail;
      if (model !== undefined) projected.defaultModel = model;
      return projected;
    });

  const logout = async (provider: string): Promise<void> => {
    await runtime.logout(provider);
    options.publishChanged?.();
  };

  const getApiKey = async (provider: string): Promise<string | null> => {
    if (runtime.isUsingOAuth(provider)) return null;
    const auth = await runtime.getAuth(provider);
    return runtime.isUsingOAuth(provider) ? null : auth?.auth.apiKey ?? null;
  };

  return {
    status,
    start,
    loginState: (loginId) => records.get(loginId)?.state,
    settled,
    reply,
    cancel,
    cancelAll,
    logout,
    getApiKey,
    deviceId: deviceIdOf,
  };
}
