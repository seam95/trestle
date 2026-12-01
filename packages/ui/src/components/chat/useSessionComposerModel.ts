import React from 'react';
import { useShallow } from 'zustand/react/shallow';
import { areModelChoicesEqual, extractSessionRecordModelChoice, findLatestUserModelChoice } from '@/lib/messages/userModelChoice';
import type { Message } from '@/lib/pi/model';
import { useConfigStore } from '@/stores/useConfigStore';
import { useUIStore } from '@/stores/useUIStore';
import { isFollowedSessionModel, resolveSessionComposerModel, sessionRecordModelKey } from '@/sync/composer-model';
import { useSelectionStore } from '@/sync/selection-store';
import { useSessionMessagesSelector, useSessionRenderable, useSessionSelector } from '@/sync/sync-context';
import type { State } from '@/sync/types';

const selectReplyModel = (messages: Message[], state: State) => findLatestUserModelChoice(
    messages, (id) => state.part[id],
);

export function useSessionComposerModel(sessionId: string | null, directory: string | undefined) {
    const record = useSessionSelector(sessionId, directory, extractSessionRecordModelChoice, areModelChoicesEqual);
    const historyId = !record && sessionId ? sessionId : '';
    const historyReady = useSessionRenderable(historyId, directory);
    const history = useSessionMessagesSelector(historyReady ? historyId : '', directory, selectReplyModel, areModelChoicesEqual, true);
    const rememberedEfforts = useUIStore((state) => state.lastUsedEfforts);
    const [saved, picked, followed, effort] = useSelectionStore(useShallow((state) => sessionId ? [
        state.sessionModelSelections.get(sessionId), state.getSessionModelPick(sessionId),
        state.sessionFollowedModels.get(sessionId), state.getSessionModelEffort(sessionId),
    ] as const : []));
    const model = useConfigStore(useShallow((config) => sessionId ? resolveSessionComposerModel(
        directory, record, history, { saved, picked, followed, effort }, config, rememberedEfforts,
    ) : null));

    React.useEffect(() => {
        if (!sessionId || !record?.providerID || !record.modelID) return;
        const key = sessionRecordModelKey(record);
        const selections = useSelectionStore.getState();
        const followed = selections.sessionFollowedModels.get(sessionId);
        if (followed === key) return;
        const saved = selections.sessionModelSelections.get(sessionId);
        const picked = selections.getSessionModelPick(sessionId);
        if (!picked && !isFollowedSessionModel(record, followed)
            && (saved?.providerId !== record.providerID || saved.modelId !== record.modelID)) {
            selections.saveSessionModelSelection(sessionId, record.providerID, record.modelID);
        }
        const effort = selections.getSessionModelEffort(sessionId);
        if (effort?.providerId === record.providerID && effort.modelId === record.modelID && effort.variant === record.variant) {
            selections.setSessionModelEffort(sessionId, record.providerID, record.modelID, undefined);
        }
        selections.markSessionModelFollowed(sessionId, key);
    }, [sessionId, record]);

    return model;
}
