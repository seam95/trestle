import type { SessionInputState } from '@pialo/contracts';

export type NeedsInputKind = 'question' | 'permission';

export interface NeedsInputClassification {
  kind: NeedsInputKind;
  detail: string;
}

export interface NeedsInputNotification extends NeedsInputClassification {
  interactionId: string;
  tag: string;
}

export interface NeedsInputReconcileResult {
  epoch: number;
  clearTags: string[];
  notify: NeedsInputNotification | null;
}

export interface NeedsInputTracker {
  reconcile: (sessionId: string, input: SessionInputState | null) => NeedsInputReconcileResult;
  isCurrent: (sessionId: string, interactionId: string, epoch: number) => boolean;
}

interface ActiveInput {
  interactionId: string;
  epoch: number;
  tag: string;
}

const MAX_TRACKED_INPUTS = 512;

const interactionIdOf = (input: SessionInputState): string => (
  input.kind === 'tool-response' ? input.toolCallId : input.request.id
);

export const classifyNeedsInput = (input: SessionInputState | null): NeedsInputClassification | null => {
  if (!input) return null;
  if (input.kind === 'dialog' && input.request.purpose === 'approval') {
    return { kind: 'permission', detail: input.request.title };
  }
  return {
    kind: 'question',
    detail: input.kind === 'dialog' ? input.request.title : '',
  };
};

export const createNeedsInputTracker = (): NeedsInputTracker => {
  const active = new Map<string, ActiveInput>();
  let epoch = 0;

  const reconcile = (sessionId: string, input: SessionInputState | null): NeedsInputReconcileResult => {
    const current = active.get(sessionId) ?? null;
    if (!input) {
      if (!current) return { epoch, clearTags: [], notify: null };
      active.delete(sessionId);
      epoch += 1;
      return { epoch, clearTags: [current.tag], notify: null };
    }
    const interactionId = interactionIdOf(input);
    if (current?.interactionId === interactionId) {
      return { epoch: current.epoch, clearTags: [], notify: null };
    }
    active.delete(sessionId);
    epoch += 1;
    const tag = `input-${sessionId}-${interactionId}`;
    const entry: ActiveInput = { interactionId, epoch, tag };
    active.set(sessionId, entry);
    while (active.size > MAX_TRACKED_INPUTS) {
      const oldest = active.keys().next();
      if (oldest.done) break;
      active.delete(oldest.value);
    }
    const classification = classifyNeedsInput(input);
    return {
      epoch,
      clearTags: current ? [current.tag] : [],
      notify: classification ? { ...classification, interactionId, tag } : null,
    };
  };

  const isCurrent = (sessionId: string, interactionId: string, expectedEpoch: number): boolean => {
    const current = active.get(sessionId);
    return current !== undefined
      && current.interactionId === interactionId
      && current.epoch === expectedEpoch;
  };

  return { reconcile, isCurrent };
};
