import { afterAll, expect, test } from 'bun:test';
import React, { act } from 'react';
import { Window } from 'happy-dom';

import type { GitLogEntry, GitLogResponse } from '@/lib/api/types';
import { HistorySection } from './HistorySection';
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
  HTMLCanvasElement: browser.HTMLCanvasElement,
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
Object.defineProperty(browser.HTMLCanvasElement.prototype, 'getContext', {
  configurable: true,
  value: () => ({
    scale: () => undefined,
    clearRect: () => undefined,
    beginPath: () => undefined,
    moveTo: () => undefined,
    lineTo: () => undefined,
    bezierCurveTo: () => undefined,
    arc: () => undefined,
    fill: () => undefined,
    stroke: () => undefined,
    set strokeStyle(_value: string) { void _value; },
    set fillStyle(_value: string) { void _value; },
    set globalAlpha(_value: number) { void _value; },
    set lineWidth(_value: number) { void _value; },
    set lineCap(_value: string) { void _value; },
  }),
});

const { createRoot } = await import('react-dom/client');

afterAll(() => {
  browser.close();
});

const commit = (patch: Partial<GitLogEntry> & { hash: string; message: string }): GitLogEntry => ({
  date: '2026-11-24T10:00:00+00:00',
  refs: '',
  body: '',
  author_name: 'Ada Lovelace',
  author_email: 'ada@example.com',
  filesChanged: 1,
  insertions: 1,
  deletions: 0,
  parents: [],
  ...patch,
});

const history: GitLogEntry[] = [
  commit({ hash: 'aaaa1111', message: 'feat(ui): seal reasoning timing', refs: 'HEAD -> main' }),
  commit({ hash: 'bbbb2222', message: 'fix(chat): block end', parents: ['aaaa1111'] }),
];

const renderSection = async (props: Partial<React.ComponentProps<typeof HistorySection>> & {
  log?: GitLogResponse | null;
}) => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const retries: number[] = [];
  const clears: number[] = [];
  const log: GitLogResponse = props.log === undefined
    ? { all: history, latest: history[0], total: history.length }
    : props.log ?? { all: [], latest: null, total: 0 };

  await act(async () => {
    root.render(
      <I18nProvider>
        <HistorySection
          mode="graph"
          log={log}
          isLogLoading={false}
          logMaxCount={25}
          onLogMaxCountChange={() => undefined}
          expandedCommitHashes={new Set()}
          onToggleCommit={() => undefined}
          commitFilesMap={new Map()}
          loadingCommitHashes={new Set()}
          onCopyHash={() => undefined}
          directory={undefined}
          showHeader={false}
          onRetry={() => retries.push(1)}
          onClearFilters={() => clears.push(1)}
          {...props}
        />
      </I18nProvider>,
    );
  });

  return {
    container,
    retries,
    clears,
    text: () => container.textContent ?? '',
    async clickText(text: string) {
      const element = Array.from(container.querySelectorAll('button'))
        .find((button) => button.textContent?.includes(text));
      if (!element) throw new Error(`Missing button: ${text}`);
      await act(async () => {
        element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      });
    },
    async cleanup() {
      await act(async () => root.unmount());
      container.remove();
    },
  };
};

test('draws lanes when no content filter is active', async () => {
  const view = await renderSection({ showGraphLanes: true });
  try {
    expect(view.container.querySelectorAll('canvas').length).toBe(2);
    expect(view.text()).toContain('feat(ui): seal reasoning timing');
    expect(view.container.querySelector('mark')).toBeNull();
  } finally {
    await view.cleanup();
  }
});

test('drops lanes but keeps ref badges and highlights matches under a filter', async () => {
  const view = await renderSection({
    showGraphLanes: false,
    isFiltered: true,
    highlightQuery: 'feat',
    highlightAuthor: 'ada',
  });
  try {
    expect(view.container.querySelector('canvas')).toBeNull();
    expect(view.text()).toContain('main');
    const marks = Array.from(view.container.querySelectorAll('mark')).map((mark) => mark.textContent);
    expect(marks).toContain('feat');
    expect(marks).toContain('Ada');
    expect(view.text()).toContain('Branch lines are hidden while filters are active.');
    expect(view.text()).toContain('2 commits');
  } finally {
    await view.cleanup();
  }
});

test('shows the filtered empty state with a clear action', async () => {
  const view = await renderSection({
    log: { all: [], latest: null, total: 0 },
    isFiltered: true,
    showGraphLanes: false,
  });
  try {
    expect(view.text()).toContain('No commits match these filters.');
    await view.clickText('Clear filters');
    expect(view.clears).toHaveLength(1);
  } finally {
    await view.cleanup();
  }
});

test('shows the failure detail and retries instead of an empty list', async () => {
  const view = await renderSection({ log: null, errorMessage: 'revision not found' });
  try {
    expect(view.text()).toContain('The commit history could not be loaded.');
    expect(view.text()).toContain('revision not found');
    expect(view.text()).not.toContain('feat(ui): seal reasoning timing');
    await view.clickText('Try again');
    expect(view.retries).toHaveLength(1);
  } finally {
    await view.cleanup();
  }
});

test('hides the load-more button when the server reports no further page', async () => {
  const view = await renderSection({
    log: { all: history, latest: history[0], total: history.length, hasMore: false },
  });
  try {
    expect(view.text()).not.toContain('Load more');
  } finally {
    await view.cleanup();
  }
});

test('offers load more in ordinary history when the page is full', async () => {
  const view = await renderSection({
    mode: 'history',
    logMaxCount: 2,
    log: { all: history, latest: history[0], total: history.length },
  });
  try {
    expect(view.text()).toContain('Load more');
  } finally {
    await view.cleanup();
  }
});
