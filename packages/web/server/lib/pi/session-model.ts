import type { Model } from '@earendil-works/pi-ai';
import { getSupportedThinkingLevels } from '@earendil-works/pi-ai/models';
import type { ModelRef, SessionEventPayload, WireModel } from '@pialo/contracts';

import { PiHostError } from './errors.js';
import { wireModelOf } from './session-disk.js';
import type { PiSessionEntry } from './session-lifecycle.js';
import type { PiRuntimeGeneration } from './runtime-generation.js';

export function resolveSessionModel(
  generation: PiRuntimeGeneration,
  ref: ModelRef,
): Model<string> {
  const model = generation.runtime
    .getAvailableSnapshot()
    .find((candidate) => candidate.provider === ref.provider && candidate.id === ref.id)
    ?? generation.runtime.getModel(ref.provider, ref.id);
  if (!model) {
    throw new PiHostError('MODEL_UNAVAILABLE', `Unknown or unavailable model: ${ref.provider}/${ref.id}`);
  }
  return model;
}

export function publishSessionModel(
  publishEvent: (payload: SessionEventPayload) => void,
  entry: PiSessionEntry,
  model: Model<string>,
): WireModel {
  const wireModel = wireModelOf(model, getSupportedThinkingLevels(model));
  publishEvent({ sessionId: entry.session.sessionId, event: {
    type: 'session_model_changed', model: wireModel, thinkingLevel: entry.session.thinkingLevel,
  } });
  return wireModel;
}
