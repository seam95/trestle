import React from 'react';

type ContextWindowLimits = { context: number; output: number };

type AnsweringMessage = { role?: string; providerID?: string; modelID?: string };
type SessionModelLike = { model?: { providerID: string; id: string } };
type ProviderModelLike = { id: string; limit?: { context?: number; output?: number } };
type ProviderLike = { id: string; models: readonly ProviderModelLike[] };

const findAnsweringModelKey = (messages: readonly AnsweringMessage[]): string | null => {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role !== 'assistant' || !message.providerID || !message.modelID) continue;
    return `${message.providerID}/${message.modelID}`;
  }
  return null;
};

const findSessionModelKey = (session: SessionModelLike | undefined): string | null => {
  const model = session?.model;
  return model?.providerID && model.id ? `${model.providerID}/${model.id}` : null;
};

const limitsForAnsweringModel = (key: string | null, providers: readonly ProviderLike[]): ContextWindowLimits => {
  if (!key) return { context: 0, output: 0 };
  const separator = key.indexOf('/');
  const providerId = key.slice(0, separator);
  const modelId = key.slice(separator + 1);
  const model = providers.find((provider) => provider.id === providerId)?.models.find((entry) => entry.id === modelId);
  return { context: model?.limit?.context ?? 0, output: model?.limit?.output ?? 0 };
};
import { useConfigStore } from '@/stores/useConfigStore';
import { useDirectorySync } from '@/sync/sync-context';

export const useContextWindowLimits = (sessionId: string | null, directory?: string): ContextWindowLimits => {
  const currentProviderId = useConfigStore((state) => state.currentProviderId);
  const currentModelId = useConfigStore((state) => state.currentModelId);
  const getCurrentModel = useConfigStore((state) => state.getCurrentModel);
  const providers = useConfigStore((state) => state.providers);

  const sessionModelKey = useDirectorySync(
    React.useCallback((state) => (
      sessionId ? findSessionModelKey(state.session.find((candidate) => candidate.id === sessionId)) : null
    ), [sessionId]),
    directory,
  );
  const answeringModelKey = useDirectorySync(
    React.useCallback((state) => (
      sessionId ? findAnsweringModelKey(state.message[sessionId] ?? []) : null
    ), [sessionId]),
    directory,
  );

  return React.useMemo(() => {
    const onRecord = limitsForAnsweringModel(sessionModelKey, providers);
    if (onRecord.context > 0) return onRecord;
    const answering = limitsForAnsweringModel(answeringModelKey, providers);
    if (answering.context > 0) return answering;
    const limit = getCurrentModel()?.limit;
    return { context: limit?.context ?? 0, output: limit?.output ?? 0 };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the getter's output tracks the selected model ids
  }, [sessionModelKey, answeringModelKey, currentProviderId, currentModelId, getCurrentModel, providers]);
};
