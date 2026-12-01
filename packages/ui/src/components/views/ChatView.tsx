import React from 'react';
import { ChatContainer } from '@/components/chat/ChatContainer';
import type { ExternalTranscript } from '@/components/chat/column/ExternalTranscriptView';
import { ChatErrorBoundary } from '@/components/chat/ChatErrorBoundary';
import { useSessionUIStore } from '@/sync/session-ui-store';

type ChatViewProps = {
    active?: boolean;
    readOnly?: boolean;
    pinnedSession?: { sessionId: string; directory: string | null };
    externalTranscript?: ExternalTranscript;
    btwBoundaryMessageID?: string | null;
};

export const ChatView: React.FC<ChatViewProps> = ({
    active = true,
    readOnly = false,
    pinnedSession,
    externalTranscript,
    btwBoundaryMessageID,
}) => {
    const currentSessionId = useSessionUIStore((state) => (pinnedSession || externalTranscript ? null : state.currentSessionId));

    return (
        <ChatErrorBoundary sessionId={
            externalTranscript?.sessionId ?? pinnedSession?.sessionId ?? currentSessionId ?? undefined
        }>
            <ChatContainer
                active={active}
                readOnly={readOnly}
                pinnedSession={pinnedSession}
                externalTranscript={externalTranscript}
                btwBoundaryMessageID={btwBoundaryMessageID}
            />
        </ChatErrorBoundary>
    );
};
