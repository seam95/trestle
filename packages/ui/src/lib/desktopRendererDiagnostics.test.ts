import { afterEach, describe, expect, test } from 'bun:test';

import { getRendererDiagnosticsSettings, setRendererDiagnosticsSettings } from './desktopRendererDiagnostics';

type DiagnosticsArgs = { enabled?: boolean; autoHeapSnapshots?: boolean };
type DiagnosticsReply = {
  enabled?: boolean | string;
  autoHeapSnapshots?: boolean;
  ok?: boolean;
  reason?: string;
  settings?: { enabled: boolean; autoHeapSnapshots: boolean };
};

describe('renderer diagnostics settings', () => {
  const installWindow = (
    invoke: (command: string, args?: DiagnosticsArgs) => Promise<DiagnosticsReply>,
    apiBaseUrl = 'http://127.0.0.1:51761',
  ) => {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        location: { origin: 'pialo-ui://app' },
        dispatchEvent: () => true,
        __PIALO_ELECTRON__: { runtime: 'electron' },
        __PIALO_LOCAL_ORIGIN__: 'http://127.0.0.1:51761',
        __PIALO_API_BASE_URL__: apiBaseUrl,
        __PIALO_DESKTOP__: { invoke },
      },
    });
  };

  afterEach(() => {
    Reflect.deleteProperty(globalThis, 'window');
  });

  test('reads the device switches through the local desktop bridge', async () => {
    const calls: string[] = [];
    installWindow(async (command) => {
      calls.push(command);
      return { enabled: true, autoHeapSnapshots: false };
    });
    expect(await getRendererDiagnosticsSettings()).toEqual({ enabled: true, autoHeapSnapshots: false });
    expect(calls).toEqual(['desktop_get_renderer_diagnostics']);
  });

  test('is unavailable to a remote window and outside the desktop shell', async () => {
    installWindow(async () => ({ enabled: true, autoHeapSnapshots: true }), 'https://remote.example');
    expect(await getRendererDiagnosticsSettings()).toBeNull();

    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { location: { origin: 'http://localhost:3000' } },
    });
    expect(await getRendererDiagnosticsSettings()).toBeNull();
  });

  test('sends one switch and keeps the committed state', async () => {
    const calls: Array<{ command: string; args?: DiagnosticsArgs }> = [];
    installWindow(async (command, args) => {
      calls.push({ command, args });
      return { ok: true, settings: { enabled: true, autoHeapSnapshots: false } };
    });
    expect(await setRendererDiagnosticsSettings({ enabled: true })).toEqual({
      ok: true,
      settings: { enabled: true, autoHeapSnapshots: false },
    });
    expect(calls).toEqual([
      { command: 'desktop_set_renderer_diagnostics', args: { enabled: true } },
    ]);
  });

  test('reports a rejected write with the settings main still holds', async () => {
    installWindow(async () => ({
      ok: false,
      reason: 'write-failed',
      settings: { enabled: false, autoHeapSnapshots: false },
    }));
    expect(await setRendererDiagnosticsSettings({ enabled: true })).toEqual({
      ok: false,
      reason: 'write-failed',
      settings: { enabled: false, autoHeapSnapshots: false },
    });
  });

  test('treats a malformed answer as unavailable instead of guessing', async () => {
    installWindow(async () => ({ enabled: 'yes' }));
    expect(await getRendererDiagnosticsSettings()).toBeNull();
  });
});
