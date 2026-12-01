import type { HostDefaultModelUpdate, ThinkingLevel } from '@pialo/contracts';
import { parseModelIdentifier } from '@/lib/modelIdentifier';

export const NONE_VALUE = 'none';

export const THINKING_LEVELS: readonly ThinkingLevel[] = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const isThinkingLevel = (value: string): value is ThinkingLevel => THINKING_LEVELS.some((level) => level === value);

export const defaultModelUpdateFor = (value: string): HostDefaultModelUpdate | null => {
  if (value === NONE_VALUE) return { model: null };
  const model = parseModelIdentifier(value);
  return model ? { model: { provider: model.providerId, id: model.modelId } } : null;
};

export const defaultThinkingUpdateFor = (value: string): HostDefaultModelUpdate | null => {
  if (value === NONE_VALUE) return { thinkingLevel: null };
  return isThinkingLevel(value) ? { thinkingLevel: value } : null;
};
