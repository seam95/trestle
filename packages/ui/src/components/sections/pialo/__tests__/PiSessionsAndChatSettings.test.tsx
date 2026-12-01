import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

import type { HostPiSettings, HostPiSettingsUpdate } from '@pialo/contracts';

import { I18nProvider } from '@/lib/i18n';
import { useConfigStore } from '@/stores/useConfigStore';
import { usePiSettingsStore } from '@/stores/usePiSettingsStore';

import { SessionCompactionSettings } from '../SessionCompactionSettings';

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

describe('Pi sessions and chat settings', () => {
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
    useConfigStore.setState({
      settingsDefaultModel: 'sidecar/model',
      settingsDefaultVariant: 'high',
      settingsDefaultsLoaded: true,
      settingsDefaultsUnavailable: false,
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

  test('SessionCompactionSettings edits the global values and disables them on error', async () => {
    await render(<SessionCompactionSettings />);

    const auto = host.querySelector<HTMLElement>('[data-settings-item="sessions.compaction-auto"]');
    if (!auto) throw new Error('missing compaction row');
    await act(async () => auto.click());
    expect(hasUpdate({ compaction: { enabled: false } })).toBe(true);

    const bufferInput = host.querySelector<HTMLInputElement>(
      '[data-settings-item="sessions.compaction-buffer"] input',
    );
    if (!bufferInput) throw new Error('missing buffer input');
    await act(async () => setInputValue(bufferInput, '1024'));
    expect(hasUpdate({ compaction: { reserveTokens: 1024 } })).toBe(true);

    await act(async () => usePiSettingsStore.setState({ settings: null, status: 'error' }));
    await render(<SessionCompactionSettings />);
    expect(host.textContent).toContain("Couldn't load the Pi settings. Fix the settings file and try again.");
    const disabledInput = host.querySelector<HTMLInputElement>(
      '[data-settings-item="sessions.compaction-buffer"] input',
    );
    expect(disabledInput?.disabled).toBe(true);
  });
});
