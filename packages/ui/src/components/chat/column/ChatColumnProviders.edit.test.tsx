import { expect, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { installHookTestDom } from '@/components/session/sidebar/test-utils/testDom';
import { ChatColumnProviders } from './ChatColumnProviders';
import { MessageEditContext, type MessageEditTarget } from '../chatColumnSession';
import { useMobileCommentComposerOwner } from '../composer/comment/MobileCommentComposerContext';
import { useChatQuoteHighlightStore } from '../hooks/chatQuoteHighlightStore';

const target = (sessionId: string): MessageEditTarget => ({ sessionId, messageId: `message-${sessionId}`, text: sessionId, parts: [] });

test('keeps separate message edits when switching chats', () => {
    const dom = installHookTestDom();
    const root = createRoot(dom.container);
    let current: React.ContextType<typeof MessageEditContext> | undefined;
    function Probe() { current = React.useContext(MessageEditContext); return null; }
    function Column({ sessionId }: { sessionId: string }) {
        const mobileCommentComposer = useMobileCommentComposerOwner();
        const quoteHighlights = useChatQuoteHighlightStore();
        return <ChatColumnProviders session={{ sessionId, directory: '/project' }}
            actions={{ pinned: false, openSession: () => {}, openTimelineDialog: () => {}, focusInput: () => {} }}
            mobileCommentComposer={mobileCommentComposer} quoteHighlights={quoteHighlights} promptReadOnly={false}><Probe /></ChatColumnProviders>;
    }
    const render = (sessionId: string) => act(() => { root.render(<Column sessionId={sessionId} />); });
    try {
        render('a');
        act(() => current?.start(target('a')));
        expect(current?.draft?.text).toBe('a');
        render('b');
        expect(current?.enabled).toBe(true);
        act(() => current?.start(target('b')));
        expect(current?.draft?.text).toBe('b');
        render('a');
        expect(current?.draft?.text).toBe('a');
        act(() => current?.cancel('message-a'));
        render('b');
        expect(current?.draft?.text).toBe('b');
    } finally { act(() => root.unmount()); dom.restore(); }
});
