import { afterAll, expect, jest, test } from 'bun:test';
import React, { act, useState } from 'react';
import { Window } from 'happy-dom';

import { EMPTY_GIT_GRAPH_FILTER, type GitGraphFilterState } from './gitGraphFilter';
import { GitGraphFilterBar } from './GitGraphFilterBar';
import { I18nProvider } from '@/lib/i18n';

const browser = new Window({ url: 'http://localhost/' });
Object.assign(globalThis, {
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  Node: browser.Node,
  Element: browser.Element,
  HTMLElement: browser.HTMLElement,
  HTMLInputElement: browser.HTMLInputElement,
  HTMLButtonElement: browser.HTMLButtonElement,
  Event: browser.Event,
  MouseEvent: browser.MouseEvent,
  PointerEvent: browser.PointerEvent,
  KeyboardEvent: browser.KeyboardEvent,
  FocusEvent: browser.FocusEvent,
  customElements: browser.customElements,
  MutationObserver: browser.MutationObserver,
  ResizeObserver: browser.ResizeObserver,
  getComputedStyle: browser.getComputedStyle.bind(browser),
  requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
  cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
  IS_REACT_ACT_ENVIRONMENT: true,
});

const { createRoot } = await import('react-dom/client');

afterAll(() => {
  browser.close();
});

const renderFilterBar = async (initial: GitGraphFilterState = EMPTY_GIT_GRAPH_FILTER) => {
  jest.useFakeTimers();
  const originalSetTimeout = browser.setTimeout;
  const originalClearTimeout = browser.clearTimeout;
  browser.setTimeout = globalThis.setTimeout;
  browser.clearTimeout = globalThis.clearTimeout;
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const snapshots: GitGraphFilterState[] = [];

  function Harness() {
    const [filter, setFilter] = useState(initial);
    return (
      <I18nProvider>
        <GitGraphFilterBar
          filter={filter}
          onChange={(patch) => setFilter((current) => {
            const next = { ...current, ...patch };
            snapshots.push(next);
            return next;
          })}
          onReset={() => {
            snapshots.push(EMPTY_GIT_GRAPH_FILTER);
            setFilter(EMPTY_GIT_GRAPH_FILTER);
          }}
          localBranches={['main', 'feature-ui']}
          remoteBranches={['origin/main']}
          authors={['Ada Lovelace', 'Grace Hopper']}
        />
      </I18nProvider>
    );
  }

  await act(async () => root.render(<Harness />));

  const inputByPlaceholder = (placeholder: string) => {
    const input = container.querySelector<HTMLInputElement>(`input[placeholder="${placeholder}"]`);
    if (!input) throw new Error(`Missing input: ${placeholder}`);
    return input;
  };
  const typeInto = async (input: HTMLInputElement, value: string) => {
    const setter = Object.getOwnPropertyDescriptor(browser.HTMLInputElement.prototype, 'value')?.set;
    await act(async () => {
      setter?.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const advance = async (milliseconds: number) => {
    await act(async () => {
      jest.advanceTimersByTime(milliseconds);
    });
  };
  const buttonByText = (text: string) => {
    const buttons = Array.from(container.querySelectorAll('button'));
    const match = buttons.find((button) => button.textContent?.includes(text));
    if (!match) throw new Error(`Missing button: ${text}`);
    return match;
  };
  const click = async (element: Element | null) => {
    if (!element) throw new Error('Missing element to click');
    await act(async () => {
      element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
  };
  const press = async (input: HTMLInputElement, key: string) => {
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    });
  };

  return {
    container,
    snapshots,
    inputByPlaceholder,
    typeInto,
    advance,
    buttonByText,
    click,
    press,
    async cleanup() {
      await act(async () => root.unmount());
      container.remove();
      browser.setTimeout = originalSetTimeout;
      browser.clearTimeout = originalClearTimeout;
      jest.useRealTimers();
    },
  };
};

test('debounces the search text and commits it on Enter', async () => {
  const bar = await renderFilterBar();
  try {
    const search = bar.inputByPlaceholder('Search commits, hashes, or branches');
    await bar.typeInto(search, 'seal reasoning');
    expect(bar.snapshots).toHaveLength(0);
    await bar.advance(99);
    expect(bar.snapshots).toHaveLength(0);
    await bar.advance(1);
    expect(bar.snapshots.at(-1)?.query).toBe('seal reasoning');

    await bar.typeInto(search, 'block end');
    await bar.press(search, 'Enter');
    expect(bar.snapshots.at(-1)?.query).toBe('block end');
  } finally {
    await bar.cleanup();
  }
});

test('keeps the latest author edit when a pending search is applied', async () => {
  const bar = await renderFilterBar({ ...EMPTY_GIT_GRAPH_FILTER, author: 'Ada' });
  try {
    await bar.typeInto(bar.inputByPlaceholder('Search commits, hashes, or branches'), 'graph');
    await bar.typeInto(bar.inputByPlaceholder('Name or email'), 'Grace');
    await bar.advance(100);
    expect(bar.snapshots.at(-1)).toMatchObject({ query: 'graph', author: 'Grace' });
  } finally {
    await bar.cleanup();
  }
});

test('shows the translated labels in the closed branch and date controls', async () => {
  const bar = await renderFilterBar({ ...EMPTY_GIT_GRAPH_FILTER, datePreset: '7d' });
  try {
    expect(bar.container.querySelector('[aria-label="Branch or tag"]')?.textContent).toBe('All branches');
    expect(bar.container.querySelector('button[aria-label="Date range"]')?.textContent).toBe('Last 7 days');
  } finally {
    await bar.cleanup();
  }
});

test('opens the advanced panel and applies its filters', async () => {
  const bar = await renderFilterBar();
  try {
    expect(bar.container.querySelector('datalist')).toBeNull();
    await bar.click(bar.buttonByText('Filters'));
    expect(bar.container.querySelector('datalist')).not.toBeNull();

    await bar.typeInto(bar.inputByPlaceholder('Name or email'), 'Ada');
    await bar.typeInto(bar.inputByPlaceholder('Path, folder, or file name'), 'packages/ui');
    await bar.click(bar.container.querySelector('[role="checkbox"][aria-label="Hide merge commits"]'));

    expect(bar.snapshots.at(-1)).toMatchObject({
      author: 'Ada',
      path: 'packages/ui',
      noMerges: true,
    });
    expect(bar.buttonByText('Filters (3)')).toBeTruthy();
  } finally {
    await bar.cleanup();
  }
});

test('starts with the advanced panel open when a filter is already active', async () => {
  const bar = await renderFilterBar({ ...EMPTY_GIT_GRAPH_FILTER, author: 'Grace' });
  try {
    expect(bar.container.querySelector('datalist')).not.toBeNull();
    expect(bar.buttonByText('Filters (1)')).toBeTruthy();
  } finally {
    await bar.cleanup();
  }
});

test('resets every filter', async () => {
  const bar = await renderFilterBar({
    ...EMPTY_GIT_GRAPH_FILTER,
    query: 'feat',
    ref: 'main',
    author: 'Ada',
    path: 'src',
    datePreset: '30d',
    noMerges: true,
  });
  try {
    await bar.click(bar.buttonByText('Reset filters'));
    expect(bar.snapshots.at(-1)).toEqual(EMPTY_GIT_GRAPH_FILTER);
  } finally {
    await bar.cleanup();
  }
});

test('warns when the custom range starts after it ends', async () => {
  const bar = await renderFilterBar({
    ...EMPTY_GIT_GRAPH_FILTER,
    datePreset: 'custom',
    since: '2025-03-01',
    until: '2025-02-01',
  });
  try {
    const alert = bar.container.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe('The start date is after the end date.');
  } finally {
    await bar.cleanup();
  }
});
