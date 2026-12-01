import { beforeEach, expect, jest, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { installHookTestDom } from '@/components/session/sidebar/test-utils/testDom';
import { readChatDraft, type ChatDraftIdentity } from '@/lib/chatDraftPersistence';
import { getDeferredSafeStorage } from '@/stores/utils/safeStorage';
import { useInputStore } from '@/sync/input-store';
import { useComposerDraft } from '../useComposerDraft';
import { createComposerText } from '../composerText';

const identity: ChatDraftIdentity = { runtimeKey: 'runtime-clear', directory: '/repo-clear', sessionId: 'session-clear' };

beforeEach(() => {
  getDeferredSafeStorage().removeItem('pialo.chatDrafts.v2');
  useInputStore.setState({ pendingComposerRestore: null, attachmentDraftKey: null, attachmentDrafts: new Map() });
  useInputStore.getState().clearAttachedFiles();
});

test('clearing the composer drops the stored draft without waiting for the typing debounce', async () => {
  jest.useFakeTimers();
  const dom = installHookTestDom();
  const originalRaf = globalThis.requestAnimationFrame;
  const originalCancelRaf = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => undefined;
  const root = createRoot(dom.container);
  const mentionsRef: React.RefObject<Set<string>> = { current: new Set() };
  const probe: { setMessage: ((next: string) => void) | null } = { setMessage: null };

  function Probe() {
    const [text] = React.useState(() => createComposerText(''));
    const [, setRevision] = React.useState(0);
    const setMessage = React.useCallback((next: string) => {
      text.set(next);
      setRevision((revision) => revision + 1);
    }, [text]);
    useComposerDraft({ text, setMessage, confirmedMentionsRef: mentionsRef, identity, initialDraft: { text: '', identity } });
    probe.setMessage = setMessage;
    return null;
  }

  try {
    await act(async () => { root.render(React.createElement(Probe)); });

    await act(async () => { probe.setMessage?.('half typed'); });
    await act(async () => { jest.advanceTimersByTime(500); });
    expect(readChatDraft(identity).text).toBe('half typed');

    await act(async () => { probe.setMessage?.(''); });
    expect(readChatDraft(identity).text).toBe('');
  } finally {
    await act(async () => { root.unmount(); });
    globalThis.requestAnimationFrame = originalRaf;
    globalThis.cancelAnimationFrame = originalCancelRaf;
    jest.useRealTimers();
    dom.restore();
  }
});
