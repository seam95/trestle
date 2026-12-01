import type { SessionManager } from '@earendil-works/pi-coding-agent';
import { assistantToolCallsAreExecutable } from '@pialo/contracts';

import { isRecord, isString } from '../shared/object-guards.js';
import type { PiSessionEntry } from './session-lifecycle.js';
import { TOOL_RESPONSE_PENDING_TEXT } from './tool-responses.js';

export interface RepairedToolCall {
  toolCallId: string;
  toolName: string;
}

const GENERIC_REPAIR_TEXT =
  'Operation aborted (the host restarted before this tool call completed)';
const TRUNCATED_REPAIR_TEXT =
  'Tool call was not executed because the response hit the output token limit and its arguments may be truncated.';

interface ToolResultWrite {
  role: 'toolResult';
  toolCallId: string;
  toolName: string;
  content: Array<{ type: 'text'; text: string }>;
  isError: boolean;
  timestamp: number;
  details?: { kind: 'ack' };
}

interface ToolCallView {
  id: string;
  name: string;
}

interface MessageView {
  role: string;
  content?: unknown;
  stopReason?: string;
  toolCallId?: string;
}

function viewOf<Message>(message: Message): MessageView | null {
  if (!isRecord(message) || !isString(message.role)) return null;
  const view: MessageView = { role: message.role };
  if (message.content !== undefined) view.content = message.content;
  if (isString(message.stopReason)) view.stopReason = message.stopReason;
  if (isString(message.toolCallId)) view.toolCallId = message.toolCallId;
  return view;
}

function toolCallsOf(message: MessageView): ToolCallView[] {
  if (message.role !== 'assistant' || !Array.isArray(message.content)) return [];
  const calls: ToolCallView[] = [];
  for (const block of message.content) {
    if (!isRecord(block) || block.type !== 'toolCall') continue;
    if (!isString(block.id) || !isString(block.name)) continue;
    calls.push({ id: block.id, name: block.name });
  }
  return calls;
}

function lastAssistantIndex(messages: readonly MessageView[]): number {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.role === 'assistant') return index;
  }
  return -1;
}

export function isDanglingInteractiveToolCall(
  entry: PiSessionEntry,
  toolCallId: string,
  interactiveToolNames: ReadonlySet<string>,
): boolean {
  if (!entry.toolResponses.isDanglingTail(entry.session, toolCallId)) return false;
  const messages = entry.session.messages;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role !== 'assistant') continue;
    const content = 'content' in message && Array.isArray(message.content) ? message.content : [];
    return content.some((block) => (
      isRecord(block)
      && block.type === 'toolCall'
      && isString(block.id)
      && isString(block.name)
      && block.id === toolCallId
      && interactiveToolNames.has(block.name)
    ));
  }
  return false;
}

interface TailToolCallState {
  calls: ToolCallView[];
  executable: boolean;
}

function tailToolCallState(messages: readonly unknown[]): TailToolCallState | null {
  const views = messages.map(viewOf).filter((message): message is MessageView => message !== null);
  const assistantIndex = lastAssistantIndex(views);
  if (assistantIndex === -1) return null;
  const assistant = views[assistantIndex];
  if (!assistant) return null;
  const calls = toolCallsOf(assistant);
  if (calls.length === 0) return null;
  const answered = new Set<string>();
  for (let index = assistantIndex + 1; index < views.length; index += 1) {
    const message = views[index];
    if (message?.role === 'toolResult' && message.toolCallId) answered.add(message.toolCallId);
  }
  return {
    calls: calls.filter((call) => !answered.has(call.id)),
    executable: assistantToolCallsAreExecutable(assistant.stopReason),
  };
}

export function danglingToolCallsInTail(messages: readonly unknown[]): RepairedToolCall[] {
  const state = tailToolCallState(messages);
  return state?.calls.map((call) => ({ toolCallId: call.id, toolName: call.name })) ?? [];
}

export function repairDanglingToolCalls(
  sessionManager: SessionManager,
  interactiveTools: ReadonlySet<string> = new Set(),
  interactiveToolNames: ReadonlySet<string> = new Set(),
): RepairedToolCall[] {
  const state = tailToolCallState(sessionManager.buildSessionContext().messages);
  if (!state) return [];
  for (const call of state.calls) {
    const interactive = interactiveTools.has(call.id) || interactiveToolNames.has(call.name);
    const result: ToolResultWrite = {
      role: 'toolResult',
      toolCallId: call.id,
      toolName: call.name,
      content: [
        {
          type: 'text',
          text: interactive
            ? TOOL_RESPONSE_PENDING_TEXT
            : state.executable
              ? GENERIC_REPAIR_TEXT
              : TRUNCATED_REPAIR_TEXT,
        },
      ],
      isError: !interactive,
      timestamp: Date.now(),
    };
    if (interactive) result.details = { kind: 'ack' };
    sessionManager.appendMessage(result);
  }
  return state.calls.map((call) => ({ toolCallId: call.id, toolName: call.name }));
}
