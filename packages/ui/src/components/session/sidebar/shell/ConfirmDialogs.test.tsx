import React, { act } from 'react';
import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';

test('BulkSessionDeleteConfirmDialog offers subsession policy when server preview discovers subsessions missing from local cache', async () => {
  const dom = new Window({ url: 'http://localhost/' });
  const savedGlobals = new Map<string, PropertyDescriptor | undefined>();
  const domValues = {
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    localStorage: dom.localStorage,
    Node: dom.Node,
    Element: dom.Element,
    HTMLElement: dom.HTMLElement,
    Event: dom.Event,
    CustomEvent: dom.CustomEvent,
    MouseEvent: dom.MouseEvent,
    KeyboardEvent: dom.KeyboardEvent,
    DocumentFragment: dom.DocumentFragment,
    MutationObserver: dom.MutationObserver,
    ResizeObserver: dom.ResizeObserver,
    getComputedStyle: dom.getComputedStyle.bind(dom),
    matchMedia: () => ({
      matches: false,
      media: '',
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
    requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
    cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const [key, value] of Object.entries(domValues)) {
    savedGlobals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }

  const { createRoot } = await import('react-dom/client');
  const { I18nProvider } = await import('@/lib/i18n');
  const { createDeletionFlow } = await import('../sessions/sessionSubtreeActions');
  const { BulkSessionDeleteConfirmDialog } = await import('./ConfirmDialogs');

  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);

  let serverSubsession = true;
  const flow = createDeletionFlow({
    preview: async () => ({
      version: serverSubsession ? 'v-with-child' : 'v-root-only',
      sessions: serverSubsession
        ? [
          { sessionId: 'root', directory: '/workspace', title: 'root', archived: true },
          { sessionId: 'server-child', directory: '/workspace', title: 'server-child', archived: false },
        ]
        : [{ sessionId: 'root', directory: '/workspace', title: 'root', archived: true }],
      subsessionCount: serverSubsession ? 1 : 0,
    }),
    confirm: async () => ({ kind: 'deleted', deletedIds: ['root'] }),
  });

  try {
    await flow.open([{ sessionId: 'root', directory: '/workspace' }]);
    await act(async () => {
      root.render(
        <I18nProvider>
          <BulkSessionDeleteConfirmDialog
            value={{ sessionIds: ['root'], sessionCount: 1, rootCount: 1, archivedBucket: true, flow }}
            setValue={() => {}}
            onConfirm={() => {}}
          />
        </I18nProvider>,
      );
    });
    expect(document.querySelectorAll('input[type="radio"]')).toHaveLength(2);

    serverSubsession = false;
    await act(async () => {
      await flow.open([{ sessionId: 'root', directory: '/workspace' }]);
    });
    expect(document.querySelectorAll('input[type="radio"]')).toHaveLength(0);
  } finally {
    flow.close();
    await act(async () => { root.unmount(); });
    await dom.happyDOM.close();
    for (const [key, descriptor] of savedGlobals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
