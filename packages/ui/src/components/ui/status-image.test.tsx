import { expect, mock, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Window } from 'happy-dom';
import { renderToStaticMarkup } from 'react-dom/server';

import { I18nProvider } from '@/lib/i18n';

const fetches: string[] = [];

mock.module('@/lib/runtime-fetch', () => ({
  runtimeFetch: async (path: string) => {
    fetches.push(path);
    return new Response(
      new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
      { status: 200, headers: { 'content-type': 'image/png' } },
    );
  },
}));

const { StatusImage } = await import('./status-image');

test('thumbnail and large images preserve native image dragging', () => {
  for (const variant of ['thumbnail', 'large'] as const) {
    const markup = renderToStaticMarkup(
      <I18nProvider>
        <StatusImage src="data:image/png;base64,AA==" alt="Attachment" variant={variant} />
      </I18nProvider>,
    );

    expect(markup).toContain('<img');
    expect(markup).not.toContain('draggable=');
  }
});

test('a lazy protected thumbnail waits for the viewport before it fetches', async () => {
  const observers: Array<{ callback: (entries: Array<{ isIntersecting: boolean }>) => void }> = [];
  class FakeIntersectionObserver {
    private readonly callback: (entries: Array<{ isIntersecting: boolean }>) => void;
    constructor(callback: (entries: Array<{ isIntersecting: boolean }>) => void) {
      this.callback = callback;
      observers.push({ callback });
    }
    observe() {}
    disconnect() {}
  }
  const dom = new Window();
  const globals = {
    window: dom,
    document: dom.document,
    HTMLElement: dom.HTMLElement,
    IntersectionObserver: FakeIntersectionObserver,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const previous = Object.keys(globals).map((name) => (
    [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const
  ));
  for (const [name, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const ref = `/api/pi/images/session-1/${'d'.repeat(64)}`;
  fetches.length = 0;

  try {
    await act(async () => {
      root.render(
        <I18nProvider>
          <StatusImage src={ref} alt="Screenshot" variant="thumbnail" lazy />
        </I18nProvider>,
      );
    });
    expect(observers).toHaveLength(1);
    expect(fetches).toHaveLength(0);

    await act(async () => {
      observers[0]?.callback([{ isIntersecting: true }]);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(fetches).toEqual([ref]);
    expect(host.querySelector('img')?.getAttribute('src')?.startsWith('blob:')).toBe(true);
  } finally {
    await act(async () => {
      root.unmount();
    });
    dom.close();
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
});
