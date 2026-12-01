import { expect, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { createChatDraftIdentity, writeChatDraft } from '@/lib/chatDraftPersistence';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { useInputStore } from '@/sync/input-store';
import { installHookTestDom } from '../test-utils/testDom';
import { useSessionHasUnsentInput } from './useSessionHasUnsentInput';

const identityOf = (directory: string, sessionId: string) => {
  const identity = createChatDraftIdentity(getRuntimeKey(), directory, sessionId);
  if (!identity) throw new Error('identity');
  return identity;
};

const attachment = () => ({
  id: 'attachment-1',
  file: new File([], 'notes.txt'),
  filename: 'notes.txt',
  mimeType: 'text/plain',
  size: 3,
  dataUrl: 'data:text/plain;base64,YWJj',
  source: 'local' as const,
});

test('the row mark follows the text and the attachments in the composer', async () => {
  const dom = installHookTestDom();
  const root = createRoot(dom.container);
  const directory = '/workspace-unsent-input';
  const sessionId = 'session-with-draft';
  const state = { shown: false };
  const Harness = () => {
    state.shown = useSessionHasUnsentInput(directory, sessionId);
    return null;
  };
  try {
    await act(async () => root.render(React.createElement(Harness)));
    expect(state.shown).toBe(false);

    await act(async () => writeChatDraft(identityOf(directory, sessionId), 'half typed', []));
    expect(state.shown).toBe(true);

    await act(async () => writeChatDraft(identityOf(directory, sessionId), '', []));
    expect(state.shown).toBe(false);

    await act(async () => useInputStore.getState().setAttachedFiles([attachment()], identityOf(directory, sessionId)));
    expect(state.shown).toBe(true);

    await act(async () => useInputStore.getState().setAttachedFiles([], identityOf(directory, sessionId)));
    expect(state.shown).toBe(false);
  } finally {
    await act(async () => root.unmount());
    dom.restore();
  }
});

test('a blank draft and another session\'s draft leave the row unmarked', async () => {
  const dom = installHookTestDom();
  const root = createRoot(dom.container);
  const directory = '/workspace-unsent-input-blank';
  const state = { shown: false };
  const Harness = () => {
    state.shown = useSessionHasUnsentInput(directory, 'session-blank');
    return null;
  };
  try {
    await act(async () => root.render(React.createElement(Harness)));
    await act(async () => writeChatDraft(identityOf(directory, 'session-blank'), '   ', []));
    expect(state.shown).toBe(false);

    await act(async () => writeChatDraft(identityOf(directory, 'another-session'), 'typing elsewhere', []));
    expect(state.shown).toBe(false);
  } finally {
    await act(async () => root.unmount());
    dom.restore();
  }
});

test('a row without a resolved directory ignores the open composer\'s attachments', async () => {
  const dom = installHookTestDom();
  const root = createRoot(dom.container);
  const state = { shown: false };
  const Harness = () => {
    state.shown = useSessionHasUnsentInput(null, 'session-without-directory');
    return null;
  };
  try {
    await act(async () => root.render(React.createElement(Harness)));
    await act(async () => useInputStore.getState().setAttachedFiles([attachment()]));
    expect(state.shown).toBe(false);
  } finally {
    await act(async () => root.unmount());
    useInputStore.getState().setAttachedFiles([]);
    dom.restore();
  }
});
