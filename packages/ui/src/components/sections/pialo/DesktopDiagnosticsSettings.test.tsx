import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

import { I18nProvider } from '@/lib/i18n';
import { switchRuntimeEndpoint } from '@/lib/runtime-switch';


type Switches = { enabled: boolean; autoHeapSnapshots: boolean };
type Reply = {
  ok?: boolean;
  reason?: string;
  settings?: Switches;
  status?: string;
};
type InvokeReply = Reply | Switches | boolean;
type InvokeArgs = { enabled?: boolean; autoHeapSnapshots?: boolean };
type DesktopBridge = { invoke: (command: string, args?: InvokeArgs) => Promise<InvokeReply> };

describe('DesktopDiagnosticsSettings', () => {
  let windowInstance: Window;
  let host: HTMLDivElement;
  let root: Root | null = null;
  let Diagnostics: React.ComponentType | null = null;
  let settings: Switches;
  let calls: Array<{ command: string; args?: InvokeArgs }>;
  let failWrite: boolean;
  let captureReply: Reply | null;
  let deferredCapture: { promise: Promise<Reply>; resolve: (value: Reply) => void } | null;
  let folderResult: boolean;
  let desktopBridge: DesktopBridge;
  const globalNames = ['window', 'document', 'HTMLElement', 'Element', 'Node', 'Event', 'CustomEvent', 'ResizeObserver', 'localStorage', 'sessionStorage', 'IS_REACT_ACT_ENVIRONMENT', 'PointerEvent', 'MouseEvent', 'KeyboardEvent', 'requestAnimationFrame', 'cancelAnimationFrame', 'fetch'];
  let globalDescriptors: Map<string, PropertyDescriptor | undefined>;

  const invoke = async (command: string, args?: InvokeArgs): Promise<InvokeReply> => {
    calls.push({ command, args });
    switch (command) {
      case 'desktop_get_renderer_diagnostics':
        return { ...settings };
      case 'desktop_set_renderer_diagnostics': {
        if (failWrite) return { ok: false, reason: 'write-failed', settings: { ...settings } };
        if (args?.enabled === true || args?.enabled === false) {
          settings = {
            enabled: args.enabled,
            autoHeapSnapshots: args.enabled ? settings.autoHeapSnapshots : false,
          };
        }
        if (args?.autoHeapSnapshots === true) settings = { ...settings, autoHeapSnapshots: true };
        if (args?.autoHeapSnapshots === false) settings = { ...settings, autoHeapSnapshots: false };
        return { ok: true, settings: { ...settings } };
      }
      case 'desktop_create_renderer_heap_snapshot':
        return captureReply ?? { status: 'completed' };
      case 'desktop_open_renderer_diagnostics_folder':
        return folderResult;
      default:
        return {};
    }
  };

  const installWindow = () => {
    desktopBridge = { invoke };
    Object.assign(windowInstance, {
      __PIALO_ELECTRON__: { runtime: 'electron' },
      __PIALO_LOCAL_ORIGIN__: 'http://127.0.0.1:51761',
      __PIALO_API_BASE_URL__: 'http://127.0.0.1:51761',
      __PIALO_DESKTOP__: desktopBridge,
    });
  };

  const render = async () => {
    const Component = Diagnostics;
    const currentRoot = root;
    if (!Component || !currentRoot) throw new Error('component not loaded');
    await act(async () => currentRoot.render(
      <I18nProvider>
        <Component />
      </I18nProvider>,
    ));
    await act(async () => {});
  };

  const item = (name: string) => host.querySelector<HTMLElement>(`[data-settings-item="${name}"]`);
  const button = (label: string) => [...document.body.querySelectorAll<HTMLButtonElement>('button')]
    .find((entry) => entry.textContent?.trim() === label);

  beforeEach(async () => {
    windowInstance = new Window();
    settings = { enabled: false, autoHeapSnapshots: false };
    calls = [];
    failWrite = false;
    captureReply = null;
    deferredCapture = null;
    folderResult = true;
    globalDescriptors = new Map(globalNames.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    Object.assign(globalThis, {
      window: windowInstance,
      document: windowInstance.document,
      HTMLElement: windowInstance.HTMLElement,
      Element: windowInstance.Element,
      Node: windowInstance.Node,
      Event: windowInstance.Event,
      CustomEvent: windowInstance.CustomEvent,
      ResizeObserver: windowInstance.ResizeObserver,
      localStorage: windowInstance.localStorage,
      sessionStorage: windowInstance.sessionStorage,
      IS_REACT_ACT_ENVIRONMENT: true,
      PointerEvent: windowInstance.PointerEvent,
      MouseEvent: windowInstance.MouseEvent,
      KeyboardEvent: windowInstance.KeyboardEvent,
      requestAnimationFrame: windowInstance.requestAnimationFrame,
      cancelAnimationFrame: windowInstance.cancelAnimationFrame,
      fetch: async () => new Response(JSON.stringify({ home: '/tmp' }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    });
    installWindow();
    const module = await import('./DesktopDiagnosticsSettings');
    Diagnostics = module.DesktopDiagnosticsSettings;
    windowInstance.document.body.innerHTML = '';
    host = document.createElement('div');
    document.body.append(host);
    const { createRoot } = await import('react-dom/client');
    root = createRoot(host);
  });

  afterEach(async () => {
    try {
      const currentRoot = root;
      if (currentRoot) await act(async () => currentRoot.unmount());
    } finally {
      switchRuntimeEndpoint({ apiBaseUrl: 'http://127.0.0.1:51761', runtimeKey: 'local' });
      windowInstance?.close();
      for (const [name, descriptor] of globalDescriptors ?? []) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    }
  });

  test('shows both switches off and keeps automatic snapshots disabled', async () => {
    await render();
    expect(item('general.desktop-renderer-watchdog')?.getAttribute('aria-pressed')).toBe('false');
    const automatic = item('general.desktop-auto-heap-snapshots');
    expect(automatic?.getAttribute('aria-disabled')).toBe('true');
    expect(host.textContent).toContain('Turn on continuous diagnostics first.');
  });

  test('turns continuous diagnostics on and unlocks automatic snapshots', async () => {
    await render();
    await act(async () => item('general.desktop-renderer-watchdog')?.click());
    expect(calls.some((call) => call.command === 'desktop_set_renderer_diagnostics' && call.args?.enabled === true)).toBe(true);
    expect(item('general.desktop-renderer-watchdog')?.getAttribute('aria-pressed')).toBe('true');
    expect(item('general.desktop-auto-heap-snapshots')?.getAttribute('aria-disabled')).toBeNull();
  });

  test('asks before enabling automatic snapshots and writes nothing when cancelled', async () => {
    settings = { enabled: true, autoHeapSnapshots: false };
    await render();
    await act(async () => item('general.desktop-auto-heap-snapshots')?.click());
    expect(document.body.textContent).toContain('Create full snapshots automatically?');
    await act(async () => button('Cancel')?.click());
    expect(calls.some((call) => call.args?.autoHeapSnapshots === true)).toBe(false);

    await act(async () => item('general.desktop-auto-heap-snapshots')?.click());
    await act(async () => button('Enable automatic snapshots')?.click());
    expect(calls.some((call) => call.command === 'desktop_set_renderer_diagnostics' && call.args?.autoHeapSnapshots === true)).toBe(true);
  });

  test('keeps the previous switch state and reports a failed write', async () => {
    failWrite = true;
    await render();
    await act(async () => item('general.desktop-renderer-watchdog')?.click());
    expect(item('general.desktop-renderer-watchdog')?.getAttribute('aria-pressed')).toBe('false');
    expect(host.textContent).toContain('Could not save the diagnostics setting.');
  });

  test('requires confirmation for a manual snapshot and reports progress and completion', async () => {
    let resolveCapture: ((value: Reply) => void) | null = null;
    deferredCapture = {
      promise: new Promise((resolve) => { resolveCapture = resolve; }),
      resolve: (value) => resolveCapture?.(value),
    };
    const baseInvoke = invoke;
    desktopBridge.invoke = async (command, args) => {
      if (command === 'desktop_create_renderer_heap_snapshot') {
        calls.push({ command, args });
        return deferredCapture?.promise ?? { status: 'failed' };
      }
      return baseInvoke(command, args);
    };
    await render();
    await act(async () => button('Create full heap snapshot')?.click());
    expect(document.body.textContent).toContain('Create a full heap snapshot?');
    await act(async () => button('Create snapshot')?.click());
    expect(host.textContent).toContain('Creating snapshot');
    await act(async () => deferredCapture?.resolve({ status: 'completed' }));
    expect(host.textContent).toContain('Snapshot saved.');
  });

  test('shows the restart hint when this renderer once showed a remote host', async () => {
    captureReply = { status: 'denied', reason: 'remote-exposed-process' };
    await render();
    await act(async () => button('Create full heap snapshot')?.click());
    await act(async () => button('Create snapshot')?.click());
    expect(host.textContent).toContain('Fully quit Pialo');
  });

  test('opens the computed diagnostics folder and reports a failure', async () => {
    await render();
    await act(async () => button('Open diagnostics folder')?.click());
    expect(calls.some((call) => call.command === 'desktop_open_renderer_diagnostics_folder')).toBe(true);
    folderResult = false;
    await act(async () => button('Open diagnostics folder')?.click());
    expect(host.textContent).toContain('Could not open the diagnostics folder.');
  });

  test('clears a pending save after a runtime switch so the controls unlock again', async () => {
    let resolveWrite: ((value: Reply) => void) | null = null;
    const writePromise = new Promise<Reply>((resolve) => { resolveWrite = resolve; });
    const baseInvoke = invoke;
    desktopBridge.invoke = async (command, args) => {
      if (command === 'desktop_set_renderer_diagnostics' && args?.enabled === true) {
        calls.push({ command, args });
        return writePromise;
      }
      return baseInvoke(command, args);
    };
    await render();
    await act(async () => item('general.desktop-renderer-watchdog')?.click());
    await act(async () => {
      switchRuntimeEndpoint({ apiBaseUrl: 'https://remote.example', runtimeKey: 'host:h1' });
    });
    await act(async () => resolveWrite?.({ ok: true, settings: { enabled: true, autoHeapSnapshots: false } }));
    await act(async () => {
      switchRuntimeEndpoint({ apiBaseUrl: 'http://127.0.0.1:51761', runtimeKey: 'local' });
    });
    expect(item('general.desktop-renderer-watchdog')?.getAttribute('aria-disabled')).toBeNull();
  });

  test('hides the section and drops an old capture result after switching to a remote host', async () => {
    let resolveCapture: ((value: Reply) => void) | null = null;
    deferredCapture = {
      promise: new Promise((resolve) => { resolveCapture = resolve; }),
      resolve: (value) => resolveCapture?.(value),
    };
    const baseInvoke = invoke;
    desktopBridge.invoke = async (command, args) => {
      if (command === 'desktop_create_renderer_heap_snapshot') {
        calls.push({ command, args });
        return deferredCapture?.promise ?? { status: 'failed' };
      }
      return baseInvoke(command, args);
    };
    await render();
    await act(async () => button('Create full heap snapshot')?.click());
    await act(async () => button('Create snapshot')?.click());
    await act(async () => {
      switchRuntimeEndpoint({ apiBaseUrl: 'https://remote.example', runtimeKey: 'host:h1' });
    });
    expect(host.textContent).not.toContain('Renderer diagnostics');
    await act(async () => deferredCapture?.resolve({ status: 'completed' }));
    expect(host.textContent).not.toContain('Snapshot saved.');
  });
});
