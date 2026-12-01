import React, { act } from 'react';
import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import { createRoot } from 'react-dom/client';

import type { ComposerEditorHandle } from '../editor/ComposerEditor';
import { useComposerFocus } from './useComposerFocus';

async function focusAfterReactivatingChat(dialogOpen: boolean) {
  const dom = new Window({ url: 'http://localhost' });
  const globals = { window: dom, document: dom.document, IS_REACT_ACT_ENVIRONMENT: true };
  const previous = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }

  const host = document.createElement('div');
  const form = document.createElement('form');
  const composer = form.appendChild(document.createElement('textarea'));
  composer.id = 'composer';
  const dialog = document.createElement('div');
  dialog.setAttribute('role', 'dialog');
  dialog.dataset.slot = 'dialog-content';
  dialog.setAttribute(dialogOpen ? 'data-open' : 'data-closed', '');
  const title = dialog.appendChild(document.createElement('input'));
  title.id = 'fork-title';
  document.body.append(host, form, dialog);

  const editorState = {
    composerFormRef: { current: form },
    // SAFETY: the hook only reads the editor's focus method, backed here by real DOM focus.
    composerRef: { current: { focus: () => composer.focus() } as ComposerEditorHandle },
  };
  const mobilePanels = { setMobileControlsPanel: () => {} };
  function Chat({ active }: { active: boolean }) {
    useComposerFocus({
      props: { active },
      sessionScope: { currentSessionId: 'session' },
      preferences: { isMobile: false },
      column: { columnPinned: false },
      editorState,
      mobilePanels,
    });
    return null;
  }

  const root = createRoot(host);
  try {
    await act(async () => root.render(<Chat active={false} />));
    title.focus();
    expect(document.activeElement).toBe(title);
    await act(async () => root.render(<Chat active />));
    await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
    return document.activeElement?.id;
  } finally {
    await act(async () => root.unmount());
    await dom.happyDOM.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
}

test('reactivating chat leaves focus in an open dialog', async () => {
  expect(await focusAfterReactivatingChat(true)).toBe('fork-title');
});

test('reactivating chat focuses the composer when the last dialog is closing', async () => {
  expect(await focusAfterReactivatingChat(false)).toBe('composer');
});
