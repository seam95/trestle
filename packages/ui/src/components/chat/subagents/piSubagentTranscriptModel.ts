import type { SubagentStatus, TranscriptMessage } from '@pialo/contracts';

import type { Part, ShellMessage, ToolPart } from '@/lib/pi/model';
import { projectPiTranscript, type ProjectedRecord } from '@/lib/pi/projection';

const TASK_MARKER = '\n\nTask:';

function stripTaskPreamble(text: string): string {
  const markerIndex = text.indexOf(TASK_MARKER);
  if (markerIndex < 0) return text.trim();
  return text.slice(markerIndex + TASK_MARKER.length).trim();
}

function stripUserMessagePreamble(
  message: Extract<TranscriptMessage, { role: 'user' }>,
): TranscriptMessage {
  if (!Array.isArray(message.content)) {
    return { ...message, content: stripTaskPreamble(message.content) };
  }
  const fullText = message.content
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('\n');
  if (!fullText.includes(TASK_MARKER)) return message;
  const nonText = message.content.filter((block) => block.type !== 'text');
  return {
    ...message,
    content: [{ type: 'text', text: stripTaskPreamble(fullText) }, ...nonText],
  };
}

function normalizeToolPartState(
  part: ToolPart,
  createdAt: number,
  status: SubagentStatus | undefined,
  interruptedLabel: string,
): ToolPart {
  if (part.state.status !== 'pending' && part.state.status !== 'running') {
    return part;
  }
  if (status === 'running' || status === 'queued') {
    if (part.state.status === 'running') return part;
    return {
      ...part,
      state: {
        status: 'running',
        input: part.state.input,
        time: { start: createdAt },
      },
    };
  }
  if (status === undefined) return part;
  return {
    ...part,
    state: {
      status: 'error',
      input: part.state.input,
      error: interruptedLabel,
      errorType: 'tool',
      metadata: { interrupted: true },
      time: { start: createdAt, end: createdAt },
    },
  };
}

export function shellMessageToToolPart(message: ShellMessage): ToolPart {
  const createdAt = message.time.created;
  const outputText = message.output?.output ?? '';
  const input = { command: message.command };
  const failed = message.status === 'killed'
    || message.status === 'timeout'
    || (message.exit !== undefined && message.exit !== 0);
  if (failed) {
    return {
      id: `${message.id}:bash`,
      sessionID: message.sessionID,
      messageID: message.id,
      type: 'tool',
      callID: `${message.id}:bash`,
      tool: 'bash',
      executed: true,
      state: {
        status: 'error',
        input,
        error: outputText || `Exit code ${message.exit ?? 1}`,
        output: outputText,
        metadata: message.status === 'killed' ? { interrupted: true } : undefined,
        time: { start: createdAt, end: createdAt },
      },
    };
  }
  return {
    id: `${message.id}:bash`,
    sessionID: message.sessionID,
    messageID: message.id,
    type: 'tool',
    callID: `${message.id}:bash`,
    tool: 'bash',
    executed: true,
    state: {
      status: 'completed',
      input,
      output: outputText,
      time: { start: createdAt, end: createdAt },
    },
  };
}

export function extractUserRecordText(parts: readonly Part[]): string {
  return parts
    .flatMap((part) => (part.type === 'text' ? [part.text] : []))
    .join('\n')
    .trim();
}

export function projectSubagentTranscript(
  messages: readonly TranscriptMessage[],
  childSessionId: string,
  status?: SubagentStatus,
  interruptedLabel = 'Stopped',
): ProjectedRecord[] {
  const cleaned = messages.map((message) => (
    message.role === 'user' ? stripUserMessagePreamble(message) : message
  ));
  const projected = projectPiTranscript(cleaned, childSessionId);
  return projected.map((record) => {
    if (record.info.role !== 'assistant') return record;
    const createdAt = record.info.time.created;
    const parts = record.parts.map((part) => (
      part.type === 'tool'
        ? normalizeToolPartState(part, createdAt, status, interruptedLabel)
        : part
    ));
    return { ...record, parts };
  });
}
