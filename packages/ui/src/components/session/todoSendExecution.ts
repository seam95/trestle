import { useConfigStore } from '@/stores/useConfigStore';

export type TodoSendExecution = {
  providerID: string;
  modelID: string;
  variant: string;
  runAsGoal?: boolean;
  picked: { model: boolean; variant: boolean };
};

export const resolveExecutionForDirectory = async (
  directory: string,
  execution: TodoSendExecution,
): Promise<TodoSendExecution> => {
  const { picked } = execution;
  if (picked.model) return execution;
  const defaults = await useConfigStore.getState().resolveDirectoryDefaultSelection(directory);
  if (!defaults) return execution;

  const providerID = defaults.providerId;
  const modelID = defaults.modelId;
  const sameModel = providerID === execution.providerID && modelID === execution.modelID;
  return {
    ...execution,
    providerID,
    modelID,
    variant: (picked.variant && sameModel) ? execution.variant : (defaults.variant ?? ''),
  };
};
