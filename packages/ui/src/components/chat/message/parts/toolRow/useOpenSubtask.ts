import React from 'react';

import { openPiSubagentTab } from '@/components/chat/subagents/panel';
import { useOpenSessionInView } from '@/components/chat/useOpenSessionInView';
import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory';
import { useI18n } from '@/lib/i18n';
import { usePiSubagentsStore } from '@/stores/usePiSubagentsStore';

type OpenSubtaskTarget = {
    sessionId: string;
    parentSessionId?: string;
    isPiSubagent?: boolean;
    isPiSubsession?: boolean;
    agent: string | undefined;
    isMobile: boolean;
};

export const useOpenSubtask = ({
    sessionId,
    parentSessionId,
    isPiSubagent = false,
    isPiSubsession = false,
    agent,
    isMobile,
}: OpenSubtaskTarget) => {
    const { t } = useI18n();
    const currentDirectory = useEffectiveDirectory();
    const openSessionInView = useOpenSessionInView();

    const agentType = agent ?? 'subagent';
    const agentLabel = agentType.charAt(0).toUpperCase() + agentType.slice(1);
    const label = t('chat.toolPart.openSubtask', { type: agentLabel });

    const openSubtask = React.useCallback((event: React.MouseEvent) => {
        event.stopPropagation();
        if (isPiSubagent && !isPiSubsession && parentSessionId) {
            if (!isMobile && currentDirectory) {
                const description = usePiSubagentsStore.getState().bySession[parentSessionId]?.subagents
                    .find((item) => item.childSessionId === sessionId)?.description?.trim();
                openPiSubagentTab(currentDirectory, {
                    sessionId: parentSessionId,
                    childSessionId: sessionId,
                    label: description || agentLabel,
                });
                return;
            }
            usePiSubagentsStore.getState().openModal(parentSessionId, sessionId);
            return;
        }
        openSessionInView({ sessionId, directory: currentDirectory, label: agentLabel, readOnly: !isPiSubsession, isMobile });
    }, [agentLabel, currentDirectory, isMobile, isPiSubagent, isPiSubsession, openSessionInView, parentSessionId, sessionId]);

    return { label, openSubtask };
};
