import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

import type { HostPiSettings, HostPiSettingsUpdate } from '@pialo/contracts';

import { I18nProvider } from '@/lib/i18n';
import { usePiSettingsStore } from '@/stores/usePiSettingsStore';

import { PiHostSettingsFields } from '../../providers/PiHostSettingsFields';
import { PiRuntimeTerminalFields } from '../PiRuntimeTerminalFields';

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

const updates: HostPiSettingsUpdate[] = [];

const hasUpdate = (expected: HostPiSettingsUpdate): boolean =>
  updates.some((update) => JSON.stringify(update) === JSON.stringify(expected));

describe('Pi providers and general settings', () => {
  let windowInstance: Window;
  let host: HTMLDivElement;
  let root: Root;
  let globalDescriptors: Map<string, PropertyDescriptor | undefined>;

  const globalNames = ['window', 'document', 'HTMLElement', 'Element', 'Node', 'Event', 'PointerEvent', 'ResizeObserver', 'localStorage', 'sessionStorage', 'IS_REACT_ACT_ENVIRONMENT'];

  beforeEach(async () => {
    windowInstance = new Window();
    globalDescriptors = new Map(globalNames.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    Object.assign(globalThis, {
      window: windowInstance,
      document: windowInstance.document,
      HTMLElement: windowInstance.HTMLElement,
      Element: windowInstance.Element,
      Node: windowInstance.Node,
      Event: windowInstance.Event,
      PointerEvent: windowInstance.PointerEvent,
      ResizeObserver: windowInstance.ResizeObserver,
      localStorage: windowInstance.localStorage,
      sessionStorage: windowInstance.sessionStorage,
      IS_REACT_ACT_ENVIRONMENT: true,
    });
    host = document.createElement('div');
    document.body.append(host);
    const { createRoot } = await import('react-dom/client');
    root = createRoot(host);
    updates.length = 0;
    usePiSettingsStore.setState({
      settings: settings(),
      status: 'ready',
      saving: false,
      error: null,
      load: async () => undefined,
      update: async (patch) => {
        updates.push(patch);
        return true;
      },
    });
  });

  afterEach(async () => {
    try {
      await act(async () => root.unmount());
    } finally {
      windowInstance.close();
      for (const [name, descriptor] of globalDescriptors) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    }
  });

  const render = async (element: React.ReactElement) => {
    await act(async () => root.render(<I18nProvider>{element}</I18nProvider>));
  };

  const setInputValue = (input: HTMLInputElement, value: string) => {
    const setter = Object.getOwnPropertyDescriptor(
      windowInstance.HTMLInputElement.prototype,
      'value',
    )?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };

  const blur = (input: HTMLInputElement) => {
    input.dispatchEvent(new Event('focusout', { bubbles: true }));
  };

  test('the Pi host fields edit the transport and retry settings', async () => {
    await render(<PiHostSettingsFields />);

    const transport = host.querySelector<HTMLElement>('[data-settings-item="providers.transport"]');
    if (!transport) throw new Error('missing transport row');
    const websocket = [...transport.querySelectorAll<HTMLElement>('button')]
      .find((button) => button.textContent === 'WebSocket');
    if (!websocket) throw new Error('missing websocket option');
    await act(async () => websocket.click());
    expect(hasUpdate({ transport: 'websocket' })).toBe(true);

    const retry = host.querySelector<HTMLElement>('[data-settings-item="providers.retry-enabled"]');
    if (!retry) throw new Error('missing retry row');
    await act(async () => retry.click());
    expect(hasUpdate({ retry: { enabled: false } })).toBe(true);

    const maxRetries = host.querySelector<HTMLInputElement>(
      '[data-settings-item="providers.retry-max-retries"] input',
    );
    if (!maxRetries) throw new Error('missing retry count');
    await act(async () => setInputValue(maxRetries, '5'));
    expect(hasUpdate({ retry: { maxRetries: 5 } })).toBe(true);

    await act(async () => usePiSettingsStore.setState({
      settings: settings({ retry: { enabled: false, maxRetries: 3 } }),
    }));
    await render(<PiHostSettingsFields />);
    const disabled = host.querySelector<HTMLInputElement>(
      '[data-settings-item="providers.retry-max-retries"] input',
    );
    expect(disabled?.disabled).toBe(true);
  });

  test('the runtime terminal fields save the Pi shell and npm command', async () => {
    usePiSettingsStore.setState({ settings: settings({ shellPath: '/bin/fish' }) });
    await render(<PiRuntimeTerminalFields />);

    const shell = host.querySelector<HTMLInputElement>(
      '[data-settings-item="general.pi-shell-path"] input',
    );
    if (!shell) throw new Error('missing shell path');
    await act(async () => setInputValue(shell, '/bin/zsh'));
    await act(async () => blur(shell));
    expect(hasUpdate({ shellPath: '/bin/zsh' })).toBe(true);

    await act(async () => setInputValue(shell, '   '));
    await act(async () => blur(shell));
    expect(hasUpdate({ shellPath: null })).toBe(true);

    const npm = host.querySelector<HTMLInputElement>(
      '[data-settings-item="general.pi-npm-command"] input',
    );
    if (!npm) throw new Error('missing npm command');
    await act(async () => setInputValue(npm, 'pnpm --silent'));
    await act(async () => blur(npm));
    expect(hasUpdate({ npmCommand: ['pnpm', '--silent'] })).toBe(true);

    const before = updates.length;
    await act(async () => setInputValue(npm, 'pnpm "unfinished'));
    await act(async () => blur(npm));
    expect(updates).toHaveLength(before);
    expect(host.textContent).toContain('Check the quotes in this command.');
  });
});
