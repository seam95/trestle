import { expect, test } from 'bun:test';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Window } from 'happy-dom';
import { ThemeSystemProvider } from '@/contexts/ThemeSystemContext';
import { I18nProvider } from '@/lib/i18n';

test('About shows the Pialo host version without probing a retired runtime', async () => {
  const dom = new Window({ url: 'http://localhost/' });
  const requests: string[] = [];
  const globals = {
    window: dom, document: dom.document, navigator: dom.navigator, localStorage: dom.localStorage,
    Node: dom.Node, Element: dom.Element, HTMLElement: dom.HTMLElement,
    Event: dom.Event, CustomEvent: dom.CustomEvent, FocusEvent: dom.FocusEvent,
    ResizeObserver: dom.ResizeObserver, MutationObserver: dom.MutationObserver,
    getComputedStyle: dom.getComputedStyle.bind(dom),
    requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
    cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom), IS_REACT_ACT_ENVIRONMENT: true,
    fetch: async (input: RequestInfo | URL) => {
      const route = new URL(input instanceof Request ? input.url : input.toString(), dom.location.origin).pathname;
      if (route === '/api/fs/home') return Response.json({ home: '/fixture/chats' });
      if (route === '/api/config/settings') return Response.json({});
      requests.push(route);
      if (route === '/api/config/themes') return Response.json({ themes: [] });
      return route === '/api/version'
        ? Response.json({ status: 'ok', pialoVersion: '2.7.3', runtime: 'web', piProtocolVersion: 1 })
        : new Response(null, { status: 404 });
    },
  };
  const descriptors = Object.keys(globals).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  for (const [name, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }

  try {
    const { AboutDialog } = await import('./AboutDialog');
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => root.render(
        <ThemeSystemProvider><I18nProvider><AboutDialog open onOpenChange={() => {}} /></I18nProvider></ThemeSystemProvider>,
      ));
      expect(requests).not.toContain('/api/host/upgrade-status');
      expect(requests).toContain('/api/version');
      const dialog = document.querySelector('[role="dialog"]');
      expect(dialog?.textContent).toContain('Pialo version 2.7.3');
      expect(dialog?.textContent).not.toContain('the host');
    } finally {
      await act(async () => root.unmount());
    }
  } finally {
    for (const [name, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
    await dom.happyDOM.close();
  }
});
