import { isDeepStrictEqual } from 'node:util';

import type { ToolResultMessage } from '@earendil-works/pi-ai';
import type { AgentSession } from '@earendil-works/pi-coding-agent';
import type { WireJson } from '@pialo/contracts';

import { isRecord, isString } from '../shared/object-guards.js';

export type WaiterPhase =
  | 'expected'
  | 'waiting'
  | 'response-accepted-uncommitted'
  | 'superseded'
  | 'stopped';

export const TOOL_RESPONSE_STOPPED_ERROR = 'Tool response stopped because the turn was interrupted';
export const TOOL_RESPONSE_PENDING_TEXT =
  'The interactive tool is waiting for the user. Answer it from the question card to continue.';
export const ACCEPTED_ANSWER_STOP_GRACE_MS = 1_000;

export type ToolResponseOutcome =
  | { kind: 'answer'; response: WireJson }
  | { kind: 'ack' };

interface Waiter {
  phase: WaiterPhase;
  executeStarted: boolean;
  acceptedResponse: WireJson | undefined;
  commitDetails: WireJson | undefined;
  resolveWait: (outcome: ToolResponseOutcome) => void;
  rejectWait: (error: Error) => void;
  waitPromise: Promise<ToolResponseOutcome>;
  settled: boolean;
  persisted: Promise<void>;
  resolvePersisted: () => void;
}

export interface AcceptedToolResponse {
  handled: boolean;
  persisted: Promise<void> | null;
}

export interface ToolResponseMailbox {
  interactiveTools: Set<string>;
  expect: (toolCallId: string) => void;
  wait: (toolCallId: string, signal?: AbortSignal) => Promise<ToolResponseOutcome>;
  accept: (toolCallId: string, response: WireJson) => AcceptedToolResponse;
  commit: (toolCallId: string, details: WireJson) => void;
  persistTurn: (toolResults: readonly ToolResultMessage[]) => void;
  supersede: () => void;
  prepareAbort: () => Promise<void>[];
  pendingToolCallId: () => string | null;
  hasPending: () => boolean;
  phaseOf: (toolCallId: string) => WaiterPhase | undefined;
  isDanglingTail: (session: AgentSession, toolCallId: string) => boolean;
  dispose: () => void;
}

export interface ToolResponseRegistry {
  forSession: (sessionId: string) => ToolResponseMailbox;
  get: (sessionId: string) => ToolResponseMailbox | undefined;
  remove: (sessionId: string) => void;
  reset: () => void;
}

let waiterSequence = 0;

function createWaiter(): Waiter {
  let resolveWait: (outcome: ToolResponseOutcome) => void = () => {};
  let rejectWait: (error: Error) => void = () => {};
  const waitPromise = new Promise<ToolResponseOutcome>((resolve, reject) => {
    resolveWait = resolve;
    rejectWait = reject;
  });
  waiterSequence += 1;
  let resolvePersisted: () => void = () => {};
  const persisted = new Promise<void>((resolve) => {
    resolvePersisted = resolve;
  });
  void waiterSequence;
  return {
    phase: 'expected',
    executeStarted: false,
    acceptedResponse: undefined,
    resolveWait,
    rejectWait,
    waitPromise,
    settled: false,
    persisted,
    resolvePersisted,
    commitDetails: undefined,
  };
}

function settle(waiters: Iterable<Waiter>, error: Error): void {
  for (const waiter of waiters) {
    if (waiter.settled) continue;
    waiter.settled = true;
    waiter.rejectWait(error);
  }
}

export function createToolResponseMailbox(onChange: () => void = () => {}): ToolResponseMailbox {
  const waiters = new Map<string, Waiter>();
  const interactiveTools = new Set<string>();
  let disposed = false;

  const expect = (toolCallId: string): void => {
    if (disposed) return;
    interactiveTools.add(toolCallId);
    const existing = waiters.get(toolCallId);
    if (existing && existing.phase !== 'response-accepted-uncommitted') {
      waiters.set(toolCallId, createWaiter());
      return;
    }
    if (!existing) waiters.set(toolCallId, createWaiter());
    onChange();
  };

  const isDanglingTail = (session: AgentSession, toolCallId: string): boolean => {
    const messages = session.messages;
    let lastAssistant = -1;
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      if (messages[index]?.role === 'assistant') {
        lastAssistant = index;
        break;
      }
    }
    if (lastAssistant === -1) return false;
    const answered = new Set<string>();
    for (let index = lastAssistant + 1; index < messages.length; index += 1) {
      const message = messages[index];
      if (message?.role !== 'toolResult' || !isString(message.toolCallId)) continue;
      if (isRecord(message.details) && message.details.kind === 'ack') continue;
      answered.add(message.toolCallId);
    }
    const assistant = messages[lastAssistant];
    const content = assistant && 'content' in assistant && Array.isArray(assistant.content) ? assistant.content : [];
    return content.some((block) => isRecord(block) && block.type === 'toolCall' && isString(block.id) && block.id === toolCallId)
      && !answered.has(toolCallId);
  };

  const wait = (toolCallId: string, signal?: AbortSignal): Promise<ToolResponseOutcome> => {
    const waiter = waiters.get(toolCallId) ?? createWaiter();
    waiters.set(toolCallId, waiter);
    waiter.executeStarted = true;
    onChange();
    if (waiter.phase === 'expected') waiter.phase = 'waiting';
    if (waiter.phase === 'response-accepted-uncommitted' && waiter.acceptedResponse !== undefined) {
      return Promise.resolve({ kind: 'answer', response: waiter.acceptedResponse });
    }
    if (waiter.phase === 'superseded') return Promise.resolve({ kind: 'ack' });
    if (waiter.phase === 'stopped') return Promise.reject(new Error(TOOL_RESPONSE_STOPPED_ERROR));
    if (!signal) return waiter.waitPromise;
    if (signal.aborted) {
      waiter.phase = 'stopped';
      return Promise.reject(new Error(TOOL_RESPONSE_STOPPED_ERROR));
    }
    return new Promise<ToolResponseOutcome>((resolve, reject) => {
      const onAbort = () => {
        waiter.phase = 'stopped';
        reject(new Error(TOOL_RESPONSE_STOPPED_ERROR));
      };
      signal.addEventListener('abort', onAbort, { once: true });
      void waiter.waitPromise.then(
        (outcome) => {
          signal.removeEventListener('abort', onAbort);
          resolve(outcome);
        },
        (error: Error) => {
          signal.removeEventListener('abort', onAbort);
          reject(error);
        },
      );
    });
  };

  const accept = (toolCallId: string, response: WireJson): AcceptedToolResponse => {
    const waiter = waiters.get(toolCallId);
    if (!waiter) return { handled: false, persisted: null };
    if (waiter.phase === 'response-accepted-uncommitted') {
      return { handled: true, persisted: waiter.persisted };
    }
    if (waiter.phase === 'superseded' || waiter.phase === 'stopped') {
      return { handled: false, persisted: null };
    }
    waiter.phase = 'response-accepted-uncommitted';
    waiter.acceptedResponse = structuredClone(response);
    waiter.settled = true;
    waiter.resolveWait({ kind: 'answer', response: waiter.acceptedResponse });
    onChange();
    return { handled: true, persisted: waiter.persisted };
  };

  const commit = (toolCallId: string, details: WireJson): void => {
    const waiter = waiters.get(toolCallId);
    if (!waiter) return;
    waiter.commitDetails = structuredClone(details);
  };

  const persistTurn = (toolResults: readonly ToolResultMessage[]): void => {
    for (const result of toolResults) {
      const waiter = waiters.get(result.toolCallId);
      if (!waiter || waiter.phase !== 'response-accepted-uncommitted') continue;
      if (!waiter.executeStarted || result.isError === true) continue;
      const committed = waiter.commitDetails ?? waiter.acceptedResponse;
      if (!isDeepStrictEqual(result.details, committed)) continue;
      waiter.resolvePersisted();
    }
  };

  const supersede = (): void => {
    for (const waiter of waiters.values()) {
      if (waiter.phase !== 'expected' && waiter.phase !== 'waiting') continue;
      waiter.phase = 'superseded';
      if (!waiter.settled) {
        waiter.settled = true;
        waiter.resolveWait({ kind: 'ack' });
      }
    }
    onChange();
  };

  const prepareAbort = (): Promise<void>[] => {
    const accepted: Promise<void>[] = [];
    for (const waiter of waiters.values()) {
      if (waiter.phase === 'response-accepted-uncommitted') {
        accepted.push(waiter.persisted);
        continue;
      }
      if (waiter.phase !== 'expected' && waiter.phase !== 'waiting') continue;
      waiter.phase = 'stopped';
      if (!waiter.settled) {
        waiter.settled = true;
        waiter.rejectWait(new Error(TOOL_RESPONSE_STOPPED_ERROR));
      }
    }
    onChange();
    return accepted;
  };

  const pendingToolCallId = (): string | null => {
    for (const [id, waiter] of waiters) {
      if (
        waiter.phase === 'expected'
        || waiter.phase === 'waiting'
      ) {
        return id;
      }
    }
    return null;
  };

  const hasPending = (): boolean => pendingToolCallId() !== null;

  const dispose = (): void => {
    disposed = true;
    settle(waiters.values(), new Error(TOOL_RESPONSE_STOPPED_ERROR));
    waiters.clear();
    interactiveTools.clear();
  };

  return {
    interactiveTools,
    expect,
    wait,
    accept,
    commit,
    persistTurn,
    supersede,
    prepareAbort,
    pendingToolCallId,
    hasPending,
    phaseOf: (toolCallId) => waiters.get(toolCallId)?.phase,
    isDanglingTail,
    dispose,
  };
}

export interface ToolResponseRegistryOptions {
  onChange?: (sessionId: string) => void;
}

export function createToolResponseRegistry(options: ToolResponseRegistryOptions = {}): ToolResponseRegistry {
  const mailboxes = new Map<string, ToolResponseMailbox>();
  return {
    forSession: (sessionId) => {
      const existing = mailboxes.get(sessionId);
      if (existing) return existing;
      const created = createToolResponseMailbox(() => options.onChange?.(sessionId));
      mailboxes.set(sessionId, created);
      return created;
    },
    get: (sessionId) => mailboxes.get(sessionId),
    remove: (sessionId) => {
      mailboxes.get(sessionId)?.dispose();
      mailboxes.delete(sessionId);
    },
    reset: () => {
      for (const mailbox of mailboxes.values()) mailbox.dispose();
      mailboxes.clear();
    },
  };
}

export function toolResponseMessageText(toolCallId: string, response: WireJson): string {
  const text = isRecord(response) && isString(response.text) ? response.text : '';
  return text.length > 0 ? text : `The user answered the interactive tool (${toolCallId}).`;
}

export function isToolResultWithDetails(value: WireJson): value is {
  toolCallId: string;
  details?: WireJson;
  isError?: boolean;
} {
  return isRecord(value) && typeof value.toolCallId === 'string';
}
