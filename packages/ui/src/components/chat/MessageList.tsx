import React from 'react';
import type { LegendListRef } from '@legendapp/list/react';

import { useUIStore } from '@/stores/useUIStore';
import { FadeInDisabledProvider } from './message/FadeInOnReveal';
import { streamPerfCount, streamPerfMark } from '@/stores/utils/streamDebug';
import type { StreamPhase } from './message/types';
import type { ChatMessageEntry } from './lib/turns/types';
import { LiveTailSource } from './timeline/LiveTailSource';
import { createLiveTailStore } from './timeline/liveTailStore';
import { TimelineList } from './timeline/TimelineList';
import { useStableEvent } from './timeline/useStableEvent';
import { useTurnExpansion } from './timeline/useTurnExpansion';
import { useDisplayMessages } from './timeline/useDisplayMessages';
import { useTimelineRows } from './timeline/useTimelineRows';
import { useUserSendAnimation } from './timeline/useUserSendAnimation';
import { useTimelineListBinding } from './timeline/useTimelineListBinding';
import { useTimelineRowIndexes } from './timeline/useTimelineRowIndexes';
import { useMessageListHandle } from './timeline/useMessageListHandle';
import type {
    ListMetrics,
    MessageListHandle,
    RetryOverlay,
    TimelineScrollContainerProps,
} from './timeline/types';

export type { MessageListHandle } from './timeline/types';

interface MessageListProps {
    sessionKey: string;
    messages: ChatMessageEntry[];
    sessionIsWorking?: boolean;
    sessionTurnActive?: boolean;
    activeStreamingMessageId?: string | null;
    activeStreamingPhase?: StreamPhase | null;
    retryOverlay?: RetryOverlay | null;
    isLoadingOlder: boolean;
    scrollToBottom?: () => void;
    directory?: string;
    registerList?: (list: LegendListRef | null) => void;
    endPinningReleased?: boolean;
    composerOverlayHeight?: number;
    onIsAtEndChange?: (isAtEnd: boolean) => void;
    onListMetricsChange?: (metrics: ListMetrics) => void;
    onTimelineDataChange?: () => void;
    listHeader?: React.ReactNode;
    listFooter?: React.ReactNode;
    scrollContainerProps?: TimelineScrollContainerProps;
}

const MessageList = React.forwardRef<MessageListHandle, MessageListProps>(({
    sessionKey,
    messages,
    sessionIsWorking = false,
    sessionTurnActive = false,
    activeStreamingMessageId = null,
    activeStreamingPhase = null,
    retryOverlay = null,
    scrollToBottom,
    directory,
    registerList,
    endPinningReleased = false,
    composerOverlayHeight = 0,
    onIsAtEndChange,
    onListMetricsChange,
    onTimelineDataChange,
    listHeader,
    listFooter,
    scrollContainerProps,
}, ref) => {
    streamPerfMark('react.message_list_render');
    streamPerfCount('ui.message_list.render');
    const activityRenderMode = useUIStore((state) => state.activityRenderMode);
    const showReasoningTraces = useUIStore((state) => state.showReasoningTraces);
    const stickyUserHeader = useUIStore((state) => state.stickyUserHeader);
    const stableScrollToBottom = useStableEvent(() => {
        scrollToBottom?.();
    });

    const { turnExpansion, toggleTurnActivity, expandTurnActivity } = useTurnExpansion(activityRenderMode);
    const { displayMessages } = useDisplayMessages(messages, sessionKey, directory, retryOverlay);
    const { projection: _projection, allEntries, trailingStreamingEntry, rows, stickyRowIndices } = useTimelineRows(sessionKey, displayMessages, {
        showReasoningTraces,
        stickyUserHeader,
        activityRenderMode,
        sessionTurnActive,
        activeStreamingMessageId,
        turnExpansion,
    });
    const [liveTail] = React.useState(createLiveTailStore);
    const {
        listRef,
        handleRegisterList,
        stableIsAtEndChange,
        stableTimelineDataChange,
        stableListMetricsChange,
    } = useTimelineListBinding({ registerList, onIsAtEndChange, onTimelineDataChange, onListMetricsChange });
    const { shouldAnimateUserMessage, onUserAnimationConsumed } = useUserSendAnimation(sessionKey, messages);

    const indexes = useTimelineRowIndexes(rows, allEntries);
    useMessageListHandle(ref, {
        sessionKey,
        listRef,
        rows,
        indexes,
        expandTurnActivity,
    });

    const rowContext = React.useMemo(() => ({
        scrollToBottom: stableScrollToBottom,
        onToggleTurnActivity: toggleTurnActivity,
        shouldAnimateUserMessage,
        onUserAnimationConsumed,
        streamingTailKey: trailingStreamingEntry?.key ?? null,
        liveTail,
        sessionIsWorking,
        activeStreamingMessageId,
        activeStreamingPhase,
    }), [
        activeStreamingMessageId,
        activeStreamingPhase,
        liveTail,
        onUserAnimationConsumed,
        sessionIsWorking,
        shouldAnimateUserMessage,
        stableScrollToBottom,
        toggleTurnActivity,
        trailingStreamingEntry?.key,
    ]);

    return (
        <FadeInDisabledProvider disabled>
            <LiveTailSource entry={trailingStreamingEntry} directory={directory} store={liveTail} />
            <TimelineList
                key={sessionKey}
                rows={rows}
                stickyRowIndices={stickyRowIndices}
                registerList={handleRegisterList}
                composerOverlayHeight={composerOverlayHeight}
                onIsAtEndChange={stableIsAtEndChange}
                onListMetricsChange={stableListMetricsChange}
                onTimelineDataChange={stableTimelineDataChange}
                listHeader={listHeader}
                listFooter={listFooter}
                scrollContainerProps={scrollContainerProps}
                rowContext={rowContext}
                endPinningReleased={endPinningReleased}
                showReasoningTraces={showReasoningTraces}
            />
        </FadeInDisabledProvider>
    );
});

MessageList.displayName = 'MessageList';

export default React.memo(MessageList);
