import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { Window } from 'happy-dom';

import type { ConversationSearchGroup, ConversationSearchRow } from '@/hooks/useConversationSearch';

const browser = new Window({ url: 'http://localhost' });
const descriptors = new Map<string, PropertyDescriptor | undefined>();
// React DOM detects input-event support when imported, so install the DOM first.
for (const [key, value] of Object.entries({
  window: browser, document: browser.document, Event: browser.Event, CustomEvent: browser.CustomEvent,
  navigator: browser.navigator, localStorage: browser.localStorage, Element: browser.Element,
  HTMLElement: browser.HTMLElement, Node: browser.Node, MouseEvent: browser.MouseEvent, DOMRect: browser.DOMRect,
  IS_REACT_ACT_ENVIRONMENT: true,
  getComputedStyle: browser.getComputedStyle.bind(browser),
  requestAnimationFrame: (callback: FrameRequestCallback) => { callback(0); return 1; },
  cancelAnimationFrame: () => undefined,
})) {
  descriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true });
}

const { I18nProvider } = await import('@/lib/i18n');
const { createRoot } = await import('react-dom/client');
const { ConversationSearchResults } = await import('./ConversationSearchResults');
const { searchNotice, searchSettledEmpty } = await import('./searchNotice');

const row: ConversationSearchRow = {
  sessionId: 'ses_one',
  title: 'Deepseek alignment',
  projectLabel: null,
  worktreeLabel: null,
  directory: '/workspace',
  archived: false,
  titleRanges: [],
  message: null,
  parentMatchTotal: null,
  childMatchTotal: null,
  hasChildMatches: false,
};

const group = (status: ConversationSearchGroup['status']): ConversationSearchGroup => ({
  status,
  coverage: null,
  rows: [row],
  nextCursor: null,
  total: null,
  loadingMore: false,
});

let host: HTMLDivElement;
let root: Root;

beforeAll(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.render(<React.Fragment />));
});

afterAll(() => {
  act(() => root.unmount());
  host.remove();
  for (const [key, descriptor] of descriptors) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
  }
});

test('a search-level notice is shown once for the whole search', () => {
  expect(searchNotice(['building', 'ok'])).toBe('building');
  expect(searchNotice(['ok', 'building'])).toBe('building');
  expect(searchNotice(['building', 'searching'])).toBe('building');
  expect(searchNotice(['searching', 'ok'])).toBe('searching');
  expect(searchNotice(['ok', 'searching'])).toBe('searching');
  expect(searchNotice(['ok', 'ok'])).toBeNull();
});

test('a global empty claim needs every visible group settled and empty', () => {
  const empty = (status: ConversationSearchGroup['status']): ConversationSearchGroup => ({ ...group(status), rows: [] });
  expect(searchSettledEmpty([])).toBe(true);
  expect(searchSettledEmpty([empty('ok'), empty('ok')])).toBe(true);
  expect(searchSettledEmpty([empty('searching')])).toBe(false);
  expect(searchSettledEmpty([empty('building'), empty('ok')])).toBe(false);
  expect(searchSettledEmpty([empty('ok'), empty('error')])).toBe(false);
  expect(searchSettledEmpty([empty('partial')])).toBe(false);
  expect(searchSettledEmpty([group('ok')])).toBe(false);
});

test('an empty settled group leaves the empty claim to the palette', () => {
  act(() => {
    root.render(
      <I18nProvider>
        <ConversationSearchResults
          group={{ ...group('ok'), rows: [] }}
          lifecycle="active"
          query="deepseek"
          onSelectRow={() => undefined}
          onLoadMore={() => undefined}
          onLoadGroup={async () => ({ status: 'unavailable' })}
          onOpenTarget={() => undefined}
        />
      </I18nProvider>,
    );
  });
  expect(host.textContent).toBe('');
});

test('a group does not repeat a notice the search already shows', () => {
  act(() => {
    root.render(
      <I18nProvider>
        <ConversationSearchResults
          group={group('building')}
          lifecycle="active"
          query="deepseek"
          onSelectRow={() => undefined}
          onLoadMore={() => undefined}
          onLoadGroup={async () => ({ status: 'unavailable' })}
          onOpenTarget={() => undefined}
        />
      </I18nProvider>,
    );
  });
  expect(host.querySelectorAll('[role="status"]')).toHaveLength(0);
  expect(host.textContent).not.toContain('正在建立消息索引');
  expect(host.textContent).toContain('Deepseek alignment');

  act(() => {
    root.render(
      <I18nProvider>
        <ConversationSearchResults
          group={group('searching')}
          lifecycle="archived"
          query="deepseek"
          onSelectRow={() => undefined}
          onLoadMore={() => undefined}
          onLoadGroup={async () => ({ status: 'unavailable' })}
          onOpenTarget={() => undefined}
        />
      </I18nProvider>,
    );
  });
  expect(host.querySelectorAll('[role="status"]')).toHaveLength(0);
});

test('states that belong to one lifecycle still show their own notice', () => {
  act(() => {
    root.render(
      <I18nProvider>
        <ConversationSearchResults
          group={group('partial')}
          lifecycle="archived"
          query="deepseek"
          onSelectRow={() => undefined}
          onLoadMore={() => undefined}
          onLoadGroup={async () => ({ status: 'unavailable' })}
          onOpenTarget={() => undefined}
        />
      </I18nProvider>,
    );
  });
  expect(host.querySelectorAll('[role="status"]')).toHaveLength(1);
});
