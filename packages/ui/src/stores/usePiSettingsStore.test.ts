import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { setTimeout as sleep } from 'node:timers/promises';

import type { HostPiSettings, HostPiSettingsUpdate, WsPush } from '@pialo/contracts';

import { piClient } from '@/lib/pi/client';
import * as persistence from '@/lib/persistence';
import { switchRuntimeEndpoint } from '@/lib/runtime-switch';
import { usePiSettingsStore } from './usePiSettingsStore';

const settings = (overrides: Partial<HostPiSettings> = {}): HostPiSettings => ({
  transport: 'auto',
  steeringMode: 'one-at-a-time',
  followUpMode: 'one-at-a-time',
  compaction: { enabled: true, reserveTokens: 16384, keepRecentTokens: 20000 },
  retry: { enabled: true, maxRetries: 3 },
  modelThinkingLevels: {},
  shellPath: null,
  npmCommand: null,
  codemodeEnabled: true,
  ...overrides,
});

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (cause: unknown) => void = () => undefined;
  const promise = new Promise<T>((settle, fail) => {
    resolve = settle;
    reject = fail;
  });
  return { promise, resolve, reject };
}

let getImpl: () => Promise<HostPiSettings>;
let setImpl: (update: HostPiSettingsUpdate) => Promise<HostPiSettings>;
let pushListener: ((push: WsPush) => void) | null;
let subscribeCalls: number;
let saveState: ReturnType<typeof spyOn<typeof persistence, 'reportSettingsSaveState'>>;
const originalGet = piClient.getPiSettings;
const originalSet = piClient.setPiSettings;
const originalSubscribePushes = piClient.subscribePushes;

beforeEach(() => {
  switchRuntimeEndpoint({ apiBaseUrl: 'https://a.test', runtimeKey: 'a' });
  usePiSettingsStore.setState({ settings: null, status: 'idle', saving: false, error: null });
  getImpl = async () => settings();
  setImpl = async () => settings();
  piClient.getPiSettings = () => getImpl();
  piClient.setPiSettings = (update) => setImpl(update);
  subscribeCalls = 0;
  piClient.subscribePushes = (listener) => {
    subscribeCalls += 1;
    pushListener = listener;
    return () => {
      pushListener = null;
    };
  };
  saveState = spyOn(persistence, 'reportSettingsSaveState');
});

afterEach(() => {
  saveState.mockRestore();
  piClient.getPiSettings = originalGet;
  piClient.setPiSettings = originalSet;
  piClient.subscribePushes = originalSubscribePushes;
});

describe('Pi settings store', () => {
  test('load enters ready with the host value and keeps one subscription', async () => {
    getImpl = async () => settings({ transport: 'websocket' });

    await usePiSettingsStore.getState().load();
    await usePiSettingsStore.getState().load();

    expect(usePiSettingsStore.getState()).toMatchObject({
      settings: settings({ transport: 'websocket' }),
      status: 'ready',
      error: null,
    });
    expect(subscribeCalls).toBe(1);
  });

  test('a failed load enters error and keeps no settings', async () => {
    getImpl = async () => {
      throw new Error('host unavailable');
    };

    await usePiSettingsStore.getState().load();

    expect(usePiSettingsStore.getState()).toMatchObject({
      settings: null,
      status: 'error',
      error: 'host unavailable',
    });
  });

  test('updates are serialized and keep the authoritative value', async () => {
    const first = deferred<HostPiSettings>();
    const second = deferred<HostPiSettings>();
    let setCalls = 0;
    setImpl = async () => {
      setCalls += 1;
      return setCalls === 1 ? first.promise : second.promise;
    };

    await usePiSettingsStore.getState().load();
    const one = usePiSettingsStore.getState().update({ transport: 'sse' });
    const two = usePiSettingsStore.getState().update({ retry: { maxRetries: 5 } });
    await sleep(0);
    expect(setCalls).toBe(1);

    first.resolve(settings({ transport: 'sse' }));
    expect(await one).toBe(true);
    await sleep(0);
    expect(setCalls).toBe(2);

    second.resolve(settings({ transport: 'sse', retry: { enabled: true, maxRetries: 5 } }));
    expect(await two).toBe(true);
    expect(usePiSettingsStore.getState().settings).toMatchObject({
      transport: 'sse',
      retry: { maxRetries: 5 },
    });
  });

  test('a failed update reports the error and keeps the loaded snapshot', async () => {
    getImpl = async () => settings({ transport: 'websocket' });
    setImpl = async () => {
      throw new Error('save failed');
    };

    await usePiSettingsStore.getState().load();
    const saved = await usePiSettingsStore.getState().update({ transport: 'sse' });

    expect(saved).toBe(false);
    expect(usePiSettingsStore.getState()).toMatchObject({
      settings: settings({ transport: 'websocket' }),
      status: 'ready',
      error: 'save failed',
      saving: false,
    });
    expect(saveState.mock.calls.map(([state]) => state)).toContain('error');

    setImpl = async () => settings({ transport: 'sse' });
    expect(await usePiSettingsStore.getState().update({ transport: 'sse' })).toBe(true);
    expect(usePiSettingsStore.getState()).toMatchObject({
      settings: settings({ transport: 'sse' }),
      status: 'ready',
    });
  });

  test('a settings push refreshes the value and null turns into an error', async () => {
    await usePiSettingsStore.getState().load();
    expect(pushListener).not.toBeNull();

    pushListener?.({
      channel: 'host.piSettingsChanged',
      data: settings({ transport: 'websocket-cached' }),
    });
    expect(usePiSettingsStore.getState()).toMatchObject({
      settings: settings({ transport: 'websocket-cached' }),
      status: 'ready',
    });

    pushListener?.({ channel: 'host.piSettingsChanged', data: null });
    expect(usePiSettingsStore.getState()).toMatchObject({
      settings: null,
      status: 'error',
    });

    pushListener?.({
      channel: 'server.welcome',
      data: { protocolVersion: 1, hostInstanceId: 'host-1', hostPlatform: 'darwin' },
    });
    expect(subscribeCalls).toBe(0);
  });

  test('a delayed load from the previous runtime is discarded', async () => {
    const first = deferred<HostPiSettings>();
    const second = deferred<HostPiSettings>();
    let calls = 0;
    getImpl = async () => {
      calls += 1;
      return calls === 1 ? first.promise : second.promise;
    };

    const loadingA = usePiSettingsStore.getState().load();
    await sleep(0);
    switchRuntimeEndpoint({ apiBaseUrl: 'https://b.test', runtimeKey: 'b' });
    usePiSettingsStore.getState().resetForRuntimeSwitch();
    await sleep(0);

    second.resolve(settings({ transport: 'websocket' }));
    await sleep(0);
    expect(usePiSettingsStore.getState().settings).toMatchObject({ transport: 'websocket' });

    first.resolve(settings({ transport: 'sse' }));
    await loadingA;
    expect(usePiSettingsStore.getState().settings).toMatchObject({ transport: 'websocket' });
  });

  test('a delayed update from the previous runtime cannot overwrite the new one', async () => {
    const updateA = deferred<HostPiSettings>();
    const loadB = deferred<HostPiSettings>();
    let getCalls = 0;
    getImpl = async () => {
      getCalls += 1;
      return getCalls === 1 ? settings({ transport: 'auto' }) : loadB.promise;
    };
    setImpl = async () => updateA.promise;

    await usePiSettingsStore.getState().load();
    const savingA = usePiSettingsStore.getState().update({ transport: 'sse' });
    await sleep(0);

    switchRuntimeEndpoint({ apiBaseUrl: 'https://b.test', runtimeKey: 'b' });
    usePiSettingsStore.getState().resetForRuntimeSwitch();
    await sleep(0);
    loadB.resolve(settings({ transport: 'websocket' }));
    await sleep(0);

    const callsAfterSwitch = saveState.mock.calls.length;
    updateA.resolve(settings({ transport: 'sse' }));
    expect(await savingA).toBe(false);
    expect(usePiSettingsStore.getState().settings).toMatchObject({ transport: 'websocket' });
    expect(saveState.mock.calls.length).toBe(callsAfterSwitch);
  });
});
