import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

import { I18nProvider } from '@/lib/i18n';
import { piClient } from '@/lib/pi/client';
import type { Session } from '@/lib/pi/model';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { ChildStoreManager } from '@/sync/child-store';
import { SessionMessageLoader } from '@/sync/session-message-loader';
import { SyncRuntimeContext, type SyncRuntime } from '@/sync/sync-runtime-context';
import { SubsessionPendingTaskBanner, SubsessionPendingTaskBannerView } from './SubsessionPendingTaskBanner';

describe('SubsessionPendingTaskBannerView', () => {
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
    await dom.happyDOM.close();
    for (const [key, descriptor] of savedGlobals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    savedGlobals.clear();
  });

  test('renders the pending initial task and invokes onSend when clicked', async () => {
    const { createRoot } = await import('react-dom/client');
    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    let sends = 0;
    await act(async () => {
      root?.render(
        <I18nProvider>
          <SubsessionPendingTaskBannerView
            task="Inspect the parser and summarize findings"
            sending={false}
            error={null}
            onSend={() => { sends += 1; }}
          />
        </I18nProvider>,
      );
    });
    expect(container.textContent).toContain('Initial task did not start');
    expect(container.textContent).toContain('Inspect the parser and summarize findings');
    const sendButton = container.querySelector('button');
    expect(sendButton?.textContent?.trim()).toBe('Send initial task');
    await act(async () => { sendButton?.click(); });
    expect(sends).toBe(1);

    await act(async () => {
      root?.render(
        <I18nProvider>
          <SubsessionPendingTaskBannerView
            task="Inspect the parser and summarize findings"
            sending={false}
            error="Provider unavailable"
            onSend={() => { sends += 1; }}
          />
        </I18nProvider>,
      );
    });
    expect(container.textContent).toContain('Provider unavailable');

    await act(async () => {
      root?.render(
        <I18nProvider>
          <SubsessionPendingTaskBannerView
            task={null}
            sending={false}
            error={null}
            onSend={() => { sends += 1; }}
          />
        </I18nProvider>,
      );
    });
    expect(container.textContent).toBe('');
  });

  test('renders a neutral briefOwed hint without a send button', async () => {
    const { createRoot } = await import('react-dom/client');
    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <I18nProvider>
          <SubsessionPendingTaskBannerView
            task={null}
            briefOwed
            sending={false}
            error={null}
            onSend={() => {}}
          />
        </I18nProvider>,
      );
    });
    expect(container.textContent).toContain('Waiting for the brief');
    expect(container.textContent).toContain('The parent session will send the brief.');
    expect(container.querySelector('button')).toBeNull();
  });

  test('connected banner hydrates briefOwed from piClient.getSession when store summary lacks it', async () => {
    const { createRoot } = await import('react-dom/client');
    const originalGetSession = piClient.getSession;
    const previousEntities = useGlobalSessionsStore.getState().entityById;
    const baseSession: Session = {
      id: 'child-brief-owed',
      projectID: '/repo/alpha',
      directory: '/repo/alpha',
      parentID: 'parent-1',
      kind: 'subsession',
      title: 'Child shell',
      cost: 0,
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      time: { created: 1, updated: 1 },
    };
    useGlobalSessionsStore.setState({
      entityById: new Map(previousEntities).set(baseSession.id, baseSession),
    });
    piClient.getSession = async () => ({ ...baseSession, briefOwed: true });
    const childStores = new ChildStoreManager();
    const syncRuntime: SyncRuntime = {
      childStores,
      messageLoader: new SessionMessageLoader(childStores, {
        sdk: { getSessionMessages: async () => ({ items: [], cursor: {} }) },
        runtimeKey: 'test',
      }),
      runtimeKey: 'test',
      sdk: null,
      currentDirectory: { get: () => baseSession.directory, subscribe: () => () => {} },
    };
    try {
      const container = document.createElement('div');
      document.body.append(container);
      root = createRoot(container);
      await act(async () => {
        root?.render(
          <SyncRuntimeContext.Provider value={syncRuntime}>
            <I18nProvider>
              <SubsessionPendingTaskBanner
                sessionId={baseSession.id}
                directory={baseSession.directory}
                messageCount={0}
                sessionIsWorking={false}
                promptReadOnly={false}
              />
            </I18nProvider>
          </SyncRuntimeContext.Provider>,
        );
      });
      await act(async () => {});
      expect(container.textContent).toContain('Waiting for the brief');
      expect(container.querySelector('button')).toBeNull();
    } finally {
      piClient.getSession = originalGetSession;
      useGlobalSessionsStore.setState({ entityById: previousEntities });
    }
  });
});
