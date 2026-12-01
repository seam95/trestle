import React from 'react';
import { useUIStore } from '@/stores/useUIStore';
import { useChatTurnNavigation } from '../hooks/useChatTurnNavigation';
import type { useChatTimelineController } from '../hooks/useChatTimelineController';
import { useChatKeyboardNavigation } from './chatKeyboardNavigation';

type ColumnTurnNavigation = {
    navigation: ReturnType<typeof useChatTurnNavigation>;
    handlePromptNavigatorSelect: (turnId: string) => void;
    canLoadEarlierPrompts: boolean;
    showPromptNavigator: boolean;
};

export const useColumnTurnNavigation = ({
    pinned,
    isMobile,
    isDesktopExpandedInput,
    currentSessionId,
    timelineController,
    scrollRef,
}: {
    pinned: boolean;
    isMobile: boolean;
    isDesktopExpandedInput: boolean;
    currentSessionId: string | null;
    timelineController: ReturnType<typeof useChatTimelineController>;
    scrollRef: React.RefObject<HTMLDivElement | null>;
}): ColumnTurnNavigation => {
    const navigation = useChatTurnNavigation({
        sessionId: currentSessionId,
        turnIds: timelineController.turnIds,
        activeTurnId: timelineController.activeTurnId,
        scrollToTurn: timelineController.scrollToTurn,
        scrollToMessage: timelineController.scrollToMessage,
        resumeToBottom: timelineController.resumeToBottomInstant,
    });
    const handlePromptNavigatorSelect = React.useCallback((turnId: string) => {
        void navigation.scrollToTurnId(turnId, { behavior: 'auto' });
    }, [navigation]);
    const canLoadEarlierPrompts = timelineController.historySignals.canLoadEarlier;
    const showPromptNavigator = !isMobile
        && !isDesktopExpandedInput
        && timelineController.turnIds.length >= 2;

    React.useEffect(() => {
        if (!showPromptNavigator && !pinned) {
            useUIStore.getState().setPromptNavigatorPanelOpen(false);
        }
    }, [pinned, showPromptNavigator]);

    useChatKeyboardNavigation({ currentSessionId, isDesktopExpandedInput, navigation, scrollRef });

    return { navigation, handlePromptNavigatorSelect, canLoadEarlierPrompts, showPromptNavigator };
};
