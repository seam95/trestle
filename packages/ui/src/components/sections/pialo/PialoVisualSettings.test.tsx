import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { ThemeSystemProvider } from '@/contexts/ThemeSystemContext';
import { RuntimeAPIContext } from '@/contexts/runtimeAPIContext';
import type { RuntimeAPIs } from '@/lib/api/types';
import { I18nProvider } from '@/lib/i18n';

import { PialoVisualSettings } from './PialoVisualSettings';

// SAFETY: This render path only reads the optional terminal methods, so no other runtime API can be called.
const runtimeAPIs = { terminal: {} } as RuntimeAPIs;

describe('PialoVisualSettings', () => {
  let windowInstance: Window;
  let host: HTMLDivElement;
  let root: Root;
  let globalDescriptors: Map<string, PropertyDescriptor | undefined>;

  const globalNames = ['window', 'document', 'HTMLElement', 'Element', 'Node', 'Event', 'CustomEvent', 'localStorage', 'sessionStorage', 'IS_REACT_ACT_ENVIRONMENT', 'fetch'];

  beforeEach(() => {
    windowInstance = new Window();
    globalDescriptors = new Map(globalNames.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    Object.assign(globalThis, {
      window: windowInstance,
      document: windowInstance.document,
      HTMLElement: windowInstance.HTMLElement,
      Element: windowInstance.Element,
      Node: windowInstance.Node,
      Event: windowInstance.Event,
      CustomEvent: windowInstance.CustomEvent,
      localStorage: windowInstance.localStorage,
      sessionStorage: windowInstance.sessionStorage,
      IS_REACT_ACT_ENVIRONMENT: true,
      fetch: async () => new Response('', { status: 503 }),
    });
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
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

  test('renders the code font size when it is the only visible setting', async () => {
    await act(async () => root.render(
      <RuntimeAPIContext.Provider value={runtimeAPIs}>
        <ThemeSystemProvider>
          <I18nProvider>
            <PialoVisualSettings visibleSettings={['codeFontSize']} />
          </I18nProvider>
        </ThemeSystemProvider>
      </RuntimeAPIContext.Provider>,
    ));

    expect(host.querySelector('[data-settings-item="appearance.code-font-size"]')).not.toBeNull();
  });

  test('the install orientation and mobile keyboard rows offer chips and follow the choice', async () => {
    await act(async () => root.render(
      <RuntimeAPIContext.Provider value={runtimeAPIs}>
        <ThemeSystemProvider>
          <I18nProvider>
            <PialoVisualSettings visibleSettings={['pwaOrientation', 'mobileKeyboardMode']} />
          </I18nProvider>
        </ThemeSystemProvider>
      </RuntimeAPIContext.Provider>,
    ));

    const chips = (item: string) => [...host.querySelectorAll<HTMLButtonElement>(`[data-settings-item="appearance.${item}"] button[aria-pressed]`)];
    const pressed = (item: string) => chips(item).filter((chip) => chip.getAttribute('aria-pressed') === 'true').map((chip) => chip.textContent?.trim());
    const labels = (item: string) => chips(item).map((chip) => chip.textContent?.trim());
    const reset = () => host.querySelector<HTMLButtonElement>('[aria-label="Reset install orientation"]');

    expect(labels('pwa-orientation')).toEqual(['Follow system', 'Portrait lock', 'Landscape lock']);
    expect(pressed('pwa-orientation')).toEqual(['Follow system']);
    expect(labels('mobile-keyboard-mode')).toEqual(['Follow browser', 'Resize content']);
    expect(host.querySelector('[role="combobox"]')).toBeNull();
    expect(reset()?.disabled).toBe(true);

    const landscape = chips('pwa-orientation').find((chip) => chip.textContent?.trim() === 'Landscape lock');
    if (!landscape) throw new Error('Missing "Landscape lock" chip');
    await act(async () => landscape.click());
    expect(pressed('pwa-orientation')).toEqual(['Landscape lock']);
    expect(reset()?.disabled).toBe(false);
  });
});
