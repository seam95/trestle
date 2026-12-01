import { afterAll, describe, expect, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Window } from 'happy-dom';
import { I18nProvider } from '@/lib/i18n';
import type { ReasoningPart as ReasoningPartModel } from '@/lib/pi/model';
import { ChildStoreManager } from '@/sync/child-store';
import { SessionMessageLoader } from '@/sync/session-message-loader';
import { SyncRuntimeContext, type SyncRuntime } from '@/sync/sync-runtime-context';
import { useUIStore } from '@/stores/useUIStore';
import { loadMarkdownRendererModule } from '../../markdownRendererLoader';
import ReasoningPart from './ReasoningPart';

const browser = new Window({ url: 'http://localhost/' });
const originals = new Map<string, PropertyDescriptor | undefined>();
const globals = {
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  localStorage: browser.localStorage,
  sessionStorage: browser.sessionStorage,
  Node: browser.Node,
  NodeList: browser.NodeList,
  Element: browser.Element,
  HTMLElement: browser.HTMLElement,
  SVGElement: browser.SVGElement,
  Event: browser.Event,
  CustomEvent: browser.CustomEvent,
  MouseEvent: browser.MouseEvent,
  MutationObserver: browser.MutationObserver,
  ResizeObserver: browser.ResizeObserver,
  getComputedStyle: browser.getComputedStyle.bind(browser),
  requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
  cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser),
  IS_REACT_ACT_ENVIRONMENT: true,
};
for (const key of Object.keys(globals)) {
  originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
}
Object.assign(globalThis, globals);

afterAll(() => {
  useUIStore.setState({ expandReasoningWhileStreaming: true });
  for (const [key, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  browser.close();
});

const reasoningPart = (text: string, time: { start: number; end?: number }): ReasoningPartModel => ({
  id: 'msg-1:reasoning:0',
  sessionID: 'session-1',
  messageID: 'msg-1',
  type: 'reasoning',
  text,
  time,
});

const createRuntime = (): SyncRuntime => {
  const childStores = new ChildStoreManager();
  const sdk = {
    getSessionMessages: async () => ({ items: [], cursor: {} }),
  };
  const messageLoader = new SessionMessageLoader(childStores, { sdk, runtimeKey: 'test' });
  return {
    childStores,
    messageLoader,
    runtimeKey: 'test',
    sdk,
    currentDirectory: { get: () => '', subscribe: () => () => undefined },
  };
};

const renderPart = async (
  root: ReturnType<typeof createRoot>,
  runtime: SyncRuntime,
  part: ReasoningPartModel,
) => {
  await act(async () => {
    root.render(
      <I18nProvider>
        <SyncRuntimeContext.Provider value={runtime}>
          <ReasoningPart part={part} messageId="msg-1" streamPhase="streaming" />
        </SyncRuntimeContext.Provider>
      </I18nProvider>,
    );
  });
};

describe('ReasoningPart streaming lifecycle', () => {
  test('opens while reasoning streams and folds once time.end arrives even while the step streams', async () => {
    await loadMarkdownRendererModule();
    const runtime = createRuntime();
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const singleParagraph = 'Checking settings registry for sendAnonymousUsageReports usage.';
    await act(async () => useUIStore.setState({ expandReasoningWhileStreaming: true }));

    await renderPart(root, runtime, reasoningPart(singleParagraph, { start: 100 }));

    const toggle = container.querySelector<HTMLElement>('[role="button"]');
    expect(toggle?.getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelector('[data-busy-dots]')).not.toBeNull();
    expect(container.querySelector('[data-message-text-export-source="true"]')?.textContent).toContain(singleParagraph);

    // Tool execution keeps the message streamPhase at 'streaming', while the
    // reasoning block itself already received time.end.
    await renderPart(root, runtime, reasoningPart(singleParagraph, { start: 100, end: 500 }));

    expect(toggle?.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('[data-busy-dots]')).toBeNull();
    expect(toggle?.textContent).toContain(singleParagraph);

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  test('stays folded while streaming when the preference is off, and opens on click', async () => {
    await loadMarkdownRendererModule();
    const runtime = createRuntime();
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const singleParagraph = 'Checking settings registry for sendAnonymousUsageReports usage.';

    await act(async () => useUIStore.setState({ expandReasoningWhileStreaming: false }));
    try {
      await renderPart(root, runtime, reasoningPart(singleParagraph, { start: 100 }));

      const toggle = container.querySelector<HTMLElement>('[role="button"]');
      expect(toggle?.getAttribute('aria-expanded')).toBe('false');
      expect(container.querySelector('[data-busy-dots]')).not.toBeNull();

      await act(async () => {
        toggle?.click();
      });
      expect(toggle?.getAttribute('aria-expanded')).toBe('true');
      expect(container.querySelector('[data-message-text-export-source="true"]')?.textContent).toContain(singleParagraph);
    } finally {
      await act(async () => useUIStore.setState({ expandReasoningWhileStreaming: true }));
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });
});
