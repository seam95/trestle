import { afterAll, expect, mock, test } from 'bun:test';
import React, { act } from 'react';
import { Window } from 'happy-dom';
import type { FilePart, Part, TextPart } from '@/lib/pi/model';
import { ChildStoreManager } from '@/sync/child-store';
import type { SyncRuntime } from '@/sync/sync-runtime-context';
import type { MessageEditDraft } from '../../chatColumnSession';

const dom = new Window();
const installed = new Map<string, PropertyDescriptor | undefined>();
for (const [name, value] of Object.entries({
  window: dom,
  document: dom.document,
  navigator: dom.navigator,
  Node: dom.Node,
  Element: dom.Element,
  HTMLElement: dom.HTMLElement,
  Event: dom.Event,
  CustomEvent: dom.CustomEvent,
  ResizeObserver: dom.ResizeObserver,
  getComputedStyle: dom.getComputedStyle.bind(dom),
  requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
  cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
  IS_REACT_ACT_ENVIRONMENT: true,
})) {
  installed.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}

mock.module('@/components/ui', () => ({ toast: { error: () => undefined, success: () => undefined } }));
mock.module('../../useSessionComposerModel', () => ({ useSessionComposerModel: () => null }));
mock.module('./useComposerMentionAttachments', () => ({ useComposerMentionAttachments: () => ({}) }));

const { createRoot } = await import('react-dom/client');
const { I18nProvider } = await import('@/lib/i18n');
const { SyncRuntimeContext } = await import('@/sync/sync-runtime-context');
const { MessageEditComposer } = await import('./MessageEditComposer');

const syncRuntime: SyncRuntime = {
  childStores: new ChildStoreManager(),
  messageLoader: {} as SyncRuntime['messageLoader'],
  runtimeKey: 'test',
  sdk: null,
  currentDirectory: { get: () => '/project', subscribe: () => () => undefined },
};

const host = document.createElement('div');
document.body.append(host);
const root = createRoot(host);

const partBase = { sessionID: 'session', messageID: 'message' } as const;
const textPart = (text: string): TextPart => ({ ...partBase, id: 'text', type: 'text', text });
const filePart = (filename: string): FilePart => ({ ...partBase, id: 'file', type: 'file', filename, url: 'data:image/png;base64,AA==', mime: 'image/png' });
const render = async (draft: MessageEditDraft) => act(async () => {
  root.render(
    <SyncRuntimeContext.Provider value={syncRuntime}>
      <I18nProvider>
        <MessageEditComposer key={draft.target.messageId} draft={draft} directory="/project" cancel={() => undefined} />
      </I18nProvider>
    </SyncRuntimeContext.Provider>,
  );
});
const editTarget = (messageId: string, parts: Part[], text: string): MessageEditDraft => ({
  target: { sessionId: 'session', messageId, text, parts },
  text,
  position: { status: 'draft' },
});

afterAll(() => {
  act(() => root.unmount());
  for (const [name, descriptor] of installed) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
  dom.close();
});

test('the edit box is the composer with a quoted line on top: quote, text, then a footer holding Cancel and Send', async () => {
  await render(editTarget('first', [textPart('Fix the sidebar')], 'Fix the sidebar'));

  const form = host.querySelector('form')!;
  const column = form.querySelector(':scope > .chat-input-column')!;
  const [quote, textAreaRow, footer] = [...column.firstElementChild!.children];
  expect(form.hasAttribute('data-composer-transient')).toBe(true);
  expect(form.classList.contains('w-full')).toBe(true);
  expect(form.classList.contains('chat-input-column')).toBe(false);
  expect([...column.classList].some((name) => name.startsWith('w-'))).toBe(false);
  expect([quote, textAreaRow, footer].map((row) => row.tagName)).toEqual(['DIV', 'DIV', 'DIV']);
  expect(quote.textContent).toContain('Fix the sidebar');
  const textarea = textAreaRow.querySelector('textarea')!;
  expect(textarea.value).toBe('Fix the sidebar');
  const cancel = footer.querySelector('button[type="button"]')!;
  const send = footer.querySelector('button[type="submit"]')!;
  expect(textarea.compareDocumentPosition(cancel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(cancel.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test('attached filenames join the quoted line instead of adding a row', async () => {
  await render(editTarget('second', [textPart('Look at this'), filePart('shot.png')], 'Look at this'));

  const form = host.querySelector('form')!;
  const column = form.querySelector(':scope > .chat-input-column')!;
  const [quote, , footer] = [...column.firstElementChild!.children];
  expect(quote.textContent).toContain('shot.png');
  expect(quote.textContent).toContain('Look at this');
  expect(footer.querySelectorAll('button')).toHaveLength(2);
  expect(form.querySelector('textarea')?.value).toBe('Look at this');
});
