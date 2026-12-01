import type { useComposerSessionScope } from './useComposerSessionScope';
import type { useComposerSelection } from './useComposerSelection';
import type { useComposerPreferences } from './useComposerPreferences';
import type { useComposerMobilePanels } from './useComposerMobilePanels';
import type { useComposerEditorState } from './useComposerEditorState';
import type { useComposerDraftText } from './useComposerDraftText';
import type { useComposerDraftHistory } from './useComposerDraftHistory';
import type { useComposerColumn } from './useComposerColumn';
import React from 'react';
import { useSelectionStore } from '@/sync/selection-store';
import { useInputStore } from '@/sync/input-store';
import { useInlineCommentDraftStore } from '@/stores/useInlineCommentDraftStore';
import { createChatDraftIdentity, clearChatDraft } from '@/lib/chatDraftPersistence';
import { useBtwStore } from '@/stores/useBtwStore';
import { btwPendingComposerKey } from '@/lib/btw';
import { openBtwTab } from '../../btw/openBtwTab';
import { useSessionActivity } from '@/hooks/useSessionActivity';
import { type MobileControlsPanel } from '../../mobileControlsUtils';
import { usePendingComposerText } from '../../composer/state/usePendingComposerText';

type Dependencies = {
    sessionScope: Pick<ReturnType<typeof useComposerSessionScope>, 'currentSessionId' | 'immediateBtwSubmitRef' | 'btwSessionId' | 'activeRuntimeKey' | 'currentSessionDirectoryForSync' | 'currentDirectory' | 'pendingBtwComposerRequest' | 'isBtwActive' | 'btwTakesComposer' | 'isBtwSideScope' | 'chatDraftIdentity' | 'consumePendingBtwComposerRequest' | 'newSessionDraftOpen' | 'btwDirectory'>;
    draftHistory: Pick<ReturnType<typeof useComposerDraftHistory>, 'restoreDraft'>;
    column: Pick<ReturnType<typeof useComposerColumn>, 'focusColumnInput' | 'columnPinned'>;
    editorState: Pick<ReturnType<typeof useComposerEditorState>, 'composerRef'>;
    mobilePanels: Pick<ReturnType<typeof useComposerMobilePanels>, 'setMobileControlsPanel'>;
    draftText: Pick<ReturnType<typeof useComposerDraftText>, 'setInputMode' | 'composerText' | 'setMessage'>;
    preferences: Pick<ReturnType<typeof useComposerPreferences>, 'isMobile'>;
    selection: Pick<ReturnType<typeof useComposerSelection>, 'mailboxTarget' | 'shownSessionId'>;
};

export function useComposerSessionLifecycle({
    sessionScope, draftHistory, column, editorState, mobilePanels, draftText, preferences, selection,
}: Dependencies) {
    const {
        currentSessionId, immediateBtwSubmitRef, btwSessionId, activeRuntimeKey,
        currentSessionDirectoryForSync, currentDirectory, pendingBtwComposerRequest, isBtwActive,
        btwTakesComposer, isBtwSideScope, chatDraftIdentity, consumePendingBtwComposerRequest, newSessionDraftOpen, btwDirectory,
    } = sessionScope;
    const { restoreDraft } = draftHistory;
    const { focusColumnInput, columnPinned } = column;
    const { composerRef } = editorState;
    const { setMobileControlsPanel } = mobilePanels;
    const { setInputMode, composerText, setMessage } = draftText;
    const { isMobile } = preferences;
    const { mailboxTarget, shownSessionId } = selection;

    const handleExitBtw = React.useCallback(() => {
        if (!currentSessionId || isBtwSideScope) return;
        immediateBtwSubmitRef.current = null;
        const panels = useBtwStore.getState();
        const pending = panels.byParent[currentSessionId];
        if (pending?.pending && !pending.creating && !btwSessionId) {
            const pendingSessionId = btwPendingComposerKey(currentSessionId);
            const identity = createChatDraftIdentity(activeRuntimeKey, currentSessionDirectoryForSync ?? currentDirectory, pendingSessionId);
            if (identity) {
                clearChatDraft(identity, true);
                useInlineCommentDraftStore.getState().clearDrafts({ directory: identity.directory, sessionKey: pendingSessionId });
            }
            useSelectionStore.getState().clearSessionSelections(pendingSessionId);
            useInputStore.getState().consumePendingBtwComposerRequest(currentSessionId);
            panels.clearPanelState(currentSessionId);
            return;
        }
        panels.setPanelState(currentSessionId, { collapsed: true });
    }, [activeRuntimeKey, btwSessionId, currentDirectory, currentSessionDirectoryForSync, currentSessionId, immediateBtwSubmitRef, isBtwSideScope]);

    React.useEffect(() => {
        const request = pendingBtwComposerRequest;
        if (!request || request.parentSessionId !== currentSessionId) return;
        if (!isBtwActive) {
            if (btwTakesComposer) {
                useBtwStore.getState().setPanelState(
                    request.parentSessionId,
                    btwSessionId ? { collapsed: false } : { pending: true, collapsed: false },
                );
                return;
            }
            const directory = currentSessionDirectoryForSync ?? currentDirectory;
            if (directory) openBtwTab(directory, request.parentSessionId, { pending: !btwSessionId });
            return;
        }
        if (!chatDraftIdentity) return;
        const consumed = consumePendingBtwComposerRequest(currentSessionId);
        if (!consumed) return;
        restoreDraft(chatDraftIdentity, consumed.text, new Set());
        if (consumed.autoSubmit && consumed.text.trim()) {
            immediateBtwSubmitRef.current = { identity: chatDraftIdentity, text: consumed.text };
        }
        queueMicrotask(() => focusColumnInput());
    }, [btwSessionId, btwTakesComposer, chatDraftIdentity, consumePendingBtwComposerRequest, currentDirectory, currentSessionDirectoryForSync, currentSessionId, focusColumnInput, immediateBtwSubmitRef, isBtwActive, pendingBtwComposerRequest, restoreDraft]);

    const prevNewSessionDraftOpenRef = React.useRef(newSessionDraftOpen);

    React.useEffect(() => {
        if (!prevNewSessionDraftOpenRef.current && newSessionDraftOpen && !columnPinned) {
            requestAnimationFrame(() => {
                if (isMobile) {
                    composerRef.current?.focus({ preventScroll: true });
                } else {
                    composerRef.current?.focus();
                }
            });
        }
        prevNewSessionDraftOpenRef.current = newSessionDraftOpen;
    }, [columnPinned, newSessionDraftOpen, isMobile, composerRef]);

    const { phase: currentSessionPhase } = useSessionActivity(currentSessionId, currentSessionDirectoryForSync ?? currentDirectory ?? undefined);

    const { phase: btwSessionPhase } = useSessionActivity(btwSessionId, btwDirectory ?? undefined);

    const sessionPhase = isBtwActive ? btwSessionPhase : currentSessionPhase;

    const handleOpenMobilePanel = React.useCallback((panel: MobileControlsPanel) => {
        if (!isMobile) {
            return;
        }
        setMobileControlsPanel(panel);
        composerRef.current?.blur();
    }, [isMobile, composerRef, setMobileControlsPanel]);

    React.useEffect(() => {
        const openModelPicker = () => {
            if (!isMobile) return;
            setMobileControlsPanel('model');
            composerRef.current?.blur();
        };
        window.addEventListener('pialo:model-unavailable', openModelPicker);
        return () => window.removeEventListener('pialo:model-unavailable', openModelPicker);
    }, [isMobile, composerRef, setMobileControlsPanel]);

    const focusComposer = React.useCallback(() => composerRef.current?.focus(), [composerRef]);

    const leaveShellMode = React.useCallback(() => setInputMode('normal'), [setInputMode]);

    usePendingComposerText({
        target: mailboxTarget,
        sessionId: shownSessionId,
        text: composerText,
        setMessage,
        focus: focusComposer,
        holdSlashCommand: isBtwActive,
        onSlashCommand: leaveShellMode,
    });

    return {
        sessionPhase, handleExitBtw, handleOpenMobilePanel,
    };
}
