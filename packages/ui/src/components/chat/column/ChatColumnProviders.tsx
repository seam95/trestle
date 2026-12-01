import React from 'react';
import { getRuntimeKey } from '@/lib/runtime-switch';
import {
    ChatColumnActionsContext,
    ChatColumnSessionContext,
    MessageEditContext,
    type MessageEditTarget,
    type MessageEditDraft,
    type ChatColumnActions,
    type ChatColumnSession,
} from '../chatColumnSession';
import { MobileCommentComposerContext, type useMobileCommentComposerOwner } from '../composer/comment/MobileCommentComposerContext';
import { ChatQuoteHighlightContext, type useChatQuoteHighlightStore } from '../hooks/chatQuoteHighlightStore';

export const ChatColumnProviders: React.FC<{
    session: ChatColumnSession;
    actions: ChatColumnActions;
    mobileCommentComposer: ReturnType<typeof useMobileCommentComposerOwner>;
    quoteHighlights: ReturnType<typeof useChatQuoteHighlightStore>;
    promptReadOnly: boolean;
    children: React.ReactNode;
}> = ({ session, actions, mobileCommentComposer, quoteHighlights, promptReadOnly, children }) => {
    const [drafts, setDrafts] = React.useState<Map<string, MessageEditDraft>>(() => new Map());
    const scope = JSON.stringify([getRuntimeKey(), session.directory, session.sessionId]);
    const edit = React.useMemo(() => {
        const draft = session.sessionId ? drafts.get(scope) ?? null : null;
        return {
            draft,
            enabled: !promptReadOnly && draft === null,
            start: (target: MessageEditTarget) => setDrafts((current) => {
                const next = new Map(current);
                next.set(scope, { target, text: target.text, position: { status: 'draft' } });
                return next;
            }),
            cancel: (messageId: string) => setDrafts((current) => {
                if (!session.sessionId || current.get(scope)?.target.messageId !== messageId) return current;
                const next = new Map(current);
                next.delete(scope);
                return next;
            }),
        };
    }, [promptReadOnly, scope, session.sessionId, drafts]);
    return (
    <ChatColumnSessionContext.Provider value={session}>
      <MessageEditContext.Provider value={edit}>
        <ChatColumnActionsContext.Provider value={actions}>
            <MobileCommentComposerContext.Provider value={mobileCommentComposer}>
                <ChatQuoteHighlightContext.Provider value={quoteHighlights}>
                    {children}
                </ChatQuoteHighlightContext.Provider>
            </MobileCommentComposerContext.Provider>
        </ChatColumnActionsContext.Provider>
      </MessageEditContext.Provider>
    </ChatColumnSessionContext.Provider>
    );
};
