import type {
  SubagentTargetWindow,
  TranscriptMessage,
  WireSubagentSummary,
} from '@pialo/contracts';

import { PiHostError } from './errors.js';
import { stripStructuredContentFromMessage } from './event-projection.js';
import type { ImageStore } from './image-store.js';
import { fitJsonToBudget, WIRE_FRAME_BUDGET_BYTES, WIRE_RPC_ENVELOPE_SLACK_BYTES } from './wire-frame-budget.js';

export const TARGET_WINDOW_MESSAGES = 24;

export interface ProjectedSubagentTranscript {
  summary: WireSubagentSummary;
  messages: TranscriptMessage[];
}

export function projectSubagentTranscript(
  images: ImageStore,
  sessionId: string,
  summary: WireSubagentSummary,
  entries: readonly TranscriptMessage[],
): ProjectedSubagentTranscript {
  const projected = images.project(entries, sessionId);
  const payload = {
    summary,
    messages: projected.map((message) => stripStructuredContentFromMessage(message)),
  };
  const fitted = fitJsonToBudget(
    payload,
    (value) => JSON.stringify(value),
    WIRE_FRAME_BUDGET_BYTES - WIRE_RPC_ENVELOPE_SLACK_BYTES,
  );
  if (fitted.overflow) throw new PiHostError('INVALID_PARAMS', 'The subagent transcript cannot fit in one transport response');
  return fitted.value;
}

export function targetWindowOf(
  messages: readonly TranscriptMessage[],
  entryId: string,
): { messages: TranscriptMessage[]; hasMoreBefore: boolean; hasMoreAfter: boolean } | null {
  const index = messages.findIndex((message) => message.entryId === entryId);
  if (index < 0) return null;
  const start = Math.max(0, index - TARGET_WINDOW_MESSAGES);
  const end = Math.min(messages.length, index + TARGET_WINDOW_MESSAGES + 1);
  return {
    messages: messages.slice(start, end),
    hasMoreBefore: start > 0,
    hasMoreAfter: end < messages.length,
  };
}

export function fitTargetWindow(window: SubagentTargetWindow): SubagentTargetWindow {
  const fitted = fitJsonToBudget(
    window,
    (value) => JSON.stringify(value),
    WIRE_FRAME_BUDGET_BYTES - WIRE_RPC_ENVELOPE_SLACK_BYTES,
  );
  if (fitted.overflow) throw new PiHostError('INVALID_PARAMS', 'The subagent target cannot fit in one transport response');
  return fitted.value;
}
