import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

import { I18nProvider } from '@/lib/i18n';
import { piClient } from '@/lib/pi/client';
import { ChildStoreManager } from '@/sync/child-store';
import { SessionMessageLoader } from '@/sync/session-message-loader';
import { SyncRuntimeContext, type SyncRuntime } from '@/sync/sync-runtime-context';
import { useDirectoryStore } from '@/stores/useDirectoryStore';
import { useUIStore } from '@/stores/useUIStore';
import { SubtaskTitle } from './SubtaskTitle';

describe('SubtaskTitle', () => {
  const initialDirectory = useDirectoryStore.getState();
  const initialUI = useUIStore.getState();
  let dom: Window;
  let root: Root | undefined;
  const savedGlobals = new Map<string, PropertyDescriptor | undefined>();

  beforeEach(() => {
    dom = new Window({ url: 'http://localhost/' });
    const values = {
      window: dom,
      document: dom.document,
      navigator: dom.navigator,
      Node: dom.Node,
      Element: dom.Element,
      HTMLElement: dom.HTMLElement,
      Event: dom.Event,
      MouseEvent: dom.MouseEvent,
      PointerEvent: dom.PointerEvent,
      getComputedStyle: dom.getComputedStyle.bind(dom),
      IS_REACT_ACT_ENVIRONMENT: true,
    };
    for (const [key, value] of Object.entries(values)) {
      savedGlobals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
  });

  afterEach(async () => {
    if (root) await act(async () => { root?.unmount(); });
    root = undefined;
    useDirectoryStore.setState(initialDirectory, true);
    useUIStore.setState(initialUI, true);
    await dom.happyDOM.close();
    for (const [key, descriptor] of savedGlobals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    savedGlobals.clear();
  });

  test('opens a Pi subsession in interactive mode and keeps legacy subtasks read-only', async () => {
    const { createRoot } = await import('react-dom/client');
    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    const childStores = new ChildStoreManager();
    const syncRuntime: SyncRuntime = {
      childStores,
      messageLoader: new SessionMessageLoader(childStores, { sdk: piClient, runtimeKey: 'test' }),
      runtimeKey: 'test',
      sdk: piClient,
      currentDirectory: { get: () => '/repo/alpha', subscribe: () => () => {} },
    };
    const opened: Array<{ directory: string; readOnly?: boolean; dedupeKey?: string | null }> = [];
    useDirectoryStore.setState({ currentDirectory: '/repo/alpha' });
    useUIStore.setState({
      openContextPanelTab: (directory, tab) => {
        opened.push({ directory, readOnly: tab.readOnly, dedupeKey: tab.dedupeKey });
      },
    });
    await act(async () => {
      root?.render(
        <SyncRuntimeContext.Provider value={syncRuntime}>
          <I18nProvider>
            <SubtaskTitle
              sessionId="subsession-1"
              parentSessionId="parent-1"
              isPiSubagent
              isPiSubsession
              agent="worker"
              isMobile={false}
            >
              Start Session
            </SubtaskTitle>
          </I18nProvider>
        </SyncRuntimeContext.Provider>,
      );
    });
    const subsessionButton = container.querySelector('button');
    expect(subsessionButton?.textContent).toBe('Start Session');
    await act(async () => { subsessionButton?.click(); });
    expect(opened[0]).toEqual({ directory: '/repo/alpha', readOnly: false, dedupeKey: 'session:subsession-1' });

    await act(async () => {
      root?.render(
        <SyncRuntimeContext.Provider value={syncRuntime}>
          <I18nProvider>
            <SubtaskTitle
              sessionId="legacy-1"
              agent="worker"
              isMobile={false}
            >
              Subagent
            </SubtaskTitle>
          </I18nProvider>
        </SyncRuntimeContext.Provider>,
      );
    });
    const legacyButton = container.querySelector('button');
    await act(async () => { legacyButton?.click(); });
    expect(opened[1]).toEqual({ directory: '/repo/alpha', readOnly: true, dedupeKey: 'session:legacy-1' });
    childStores.disposeAll();
  });
});
