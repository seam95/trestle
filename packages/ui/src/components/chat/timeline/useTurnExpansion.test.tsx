import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

import { useTurnExpansion } from './useTurnExpansion';

type ExpansionApi = ReturnType<typeof useTurnExpansion>;

describe('useTurnExpansion', () => {
  let windowInstance: Window;
  let host: HTMLDivElement;
  let root: Root;
  let latest: ExpansionApi | null = null;
  const globalNames = ['window', 'document', 'HTMLElement', 'Element', 'Node', 'Event', 'IS_REACT_ACT_ENVIRONMENT'];
  let globalDescriptors: Map<string, PropertyDescriptor | undefined>;

  const Harness = ({ mode }: { mode: string }) => {
    latest = useTurnExpansion(mode);
    return null;
  };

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
      IS_REACT_ACT_ENVIRONMENT: true,
    });
    host = document.createElement('div');
    document.body.append(host);
    const { createRoot } = await import('react-dom/client');
    root = createRoot(host);
  });

  afterEach(async () => {
    latest = null;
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

  test('a default-expanded turn collapses on the first toggle', async () => {
    await act(async () => root.render(<Harness mode="collapsed-test-default" />));
    if (!latest) throw new Error('Missing expansion API');

    await act(async () => latest!.toggleTurnActivity('turn-1', true));
    expect(latest!.turnExpansion.get('turn-1')).toBe(false);

    await act(async () => latest!.toggleTurnActivity('turn-1', false));
    expect(latest!.turnExpansion.get('turn-1')).toBe(true);
  });

  test('changing the activity mode clears manual expansion', async () => {
    await act(async () => root.render(<Harness mode="collapsed-test-clear" />));
    if (!latest) throw new Error('Missing expansion API');

    await act(async () => latest!.toggleTurnActivity('turn-2', true));
    expect(latest!.turnExpansion.get('turn-2')).toBe(false);

    await act(async () => root.render(<Harness mode="summary-test-clear" />));
    expect(latest!.turnExpansion.size).toBe(0);
  });
});
