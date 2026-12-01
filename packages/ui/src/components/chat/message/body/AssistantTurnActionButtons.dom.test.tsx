import React, { act } from 'react';
import { afterAll, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

const dom = new Window({ url: 'http://localhost' });
const globals = new Map<string, PropertyDescriptor | undefined>();
for (const [name, value] of Object.entries({
  window: dom,
  document: dom.document,
  navigator: dom.navigator,
  Node: dom.Node,
  Element: dom.Element,
  HTMLElement: dom.HTMLElement,
  HTMLButtonElement: dom.HTMLButtonElement,
  SVGElement: dom.SVGElement,
  Event: dom.Event,
  MouseEvent: dom.MouseEvent,
  PointerEvent: dom.PointerEvent,
  CustomEvent: dom.CustomEvent,
  MutationObserver: dom.MutationObserver,
  ResizeObserver: dom.ResizeObserver,
  getComputedStyle: dom.getComputedStyle.bind(dom),
  requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
  cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
  IS_REACT_ACT_ENVIRONMENT: true,
})) {
  globals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}

const { createRoot } = await import('react-dom/client');
const { I18nProvider } = await import('@/lib/i18n');
const { AssistantTurnActionButtons } = await import('./AssistantTurnActionButtons');

const host = document.createElement('div');
document.body.append(host);
const root = createRoot(host);

afterAll(async () => {
  await act(async () => root.unmount());
  host.remove();
  await dom.happyDOM.close();
  for (const [name, descriptor] of globals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
});

test('clicking the fork action calls its handler once', async () => {
  let calls = 0;
  await act(async () => {
    root.render(
      <I18nProvider>
        <AssistantTurnActionButtons
          onCopyFooter={() => undefined}
          onForkFromHere={() => { calls += 1; }}
          hasCopyableText
          isTouchContext={false}
          isFooterTTSPlaying={false}
          stopFooterTTS={() => undefined}
          turnId="turn-1"
          onToggleContextPin={undefined}
          contextPinned={undefined}
          contextPinPending={undefined}
          footerMenuActions={[]}
        />
      </I18nProvider>,
    );
  });

  const button = [...document.querySelectorAll<HTMLButtonElement>('button')]
    .find((candidate) => /fork|分叉|分支/i.test(candidate.getAttribute('aria-label') ?? ''));
  if (!button) throw new Error('Missing fork action');
  await act(async () => button.click());

  expect(calls).toBe(1);
});
