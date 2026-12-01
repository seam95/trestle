import { getRuntimeKey } from '@/lib/runtime-switch';

const SUBAGENT_FOCUS_TTL_MS = 60_000;

export type SubagentFocusRequest = {
  readonly ownerSessionId: string;
  readonly ownerDirectory: string;
  readonly childSessionId: string;
  readonly entryId: string;
  readonly query: string;
  readonly runtimeKey: string;
  readonly serial: number;
  readonly requestedAt: number;
};

let pending: SubagentFocusRequest | null = null;
let nextSerial = 1;
const listeners = new Set<() => void>();

const notify = () => {
  for (const listener of listeners) listener();
};

export function requestSubagentFocus(input: {
  ownerSessionId: string;
  ownerDirectory: string;
  childSessionId: string;
  entryId: string;
  query?: string;
}): void {
  if (!input.ownerSessionId || !input.childSessionId || !input.entryId) return;
  pending = {
    ...input,
    query: input.query?.trim() ?? '',
    runtimeKey: getRuntimeKey(),
    serial: nextSerial++,
    requestedAt: Date.now(),
  };
  notify();
}

export function peekSubagentFocus(): SubagentFocusRequest | null {
  const request = pending;
  if (!request) return null;
  if (request.runtimeKey !== getRuntimeKey() || Date.now() - request.requestedAt > SUBAGENT_FOCUS_TTL_MS) {
    pending = null;
    return null;
  }
  return request;
}

export function settleSubagentFocus(request: SubagentFocusRequest): void {
  if (pending?.serial !== request.serial) return;
  pending = null;
  notify();
}

export function subscribeSubagentFocus(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function releaseSubagentFocus(): void {
  if (!pending) return;
  pending = null;
  notify();
}
