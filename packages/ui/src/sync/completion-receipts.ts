export type CompletionReceipt = {
  completionId: string;
  outcome: string;
  unread: boolean;
  notedAt: number;
};

const receipts = new Map<string, CompletionReceipt>();
const listeners = new Set<() => void>();

const emit = () => {
  for (const listener of listeners) listener();
};

export const noteCompletionReceipt = (
  sessionId: string,
  completion: { completionId: string; outcome: string } | null,
  unread: boolean,
): void => {
  if (!completion || completion.outcome === "cancelled" || !unread) {
    if (receipts.delete(sessionId)) emit();
    return;
  }
  const previous = receipts.get(sessionId);
  if (previous?.completionId === completion.completionId && previous.unread === unread) return;
  receipts.set(sessionId, {
    completionId: completion.completionId,
    outcome: completion.outcome,
    unread,
    notedAt: Date.now(),
  });
  emit();
};

export const peekCompletionReceipt = (sessionId: string): CompletionReceipt | null =>
  receipts.get(sessionId) ?? null;

export const clearCompletionReceipt = (sessionId: string, completionId: string): void => {
  const current = receipts.get(sessionId);
  if (current?.completionId !== completionId) return;
  receipts.delete(sessionId);
  emit();
};

export const forgetCompletionReceipts = (sessionIds: Iterable<string>): void => {
  let changed = false;
  for (const sessionId of sessionIds) {
    if (receipts.delete(sessionId)) changed = true;
  }
  if (changed) emit();
};

export const subscribeCompletionReceipts = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
