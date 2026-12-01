import type { TranscriptMessage } from '@pialo/contracts';

import { isRecord, isString } from '../shared/object-guards.js';

const TERMINAL_CONTEXT_BLOCK = /\n*<terminal_context>\n[\s\S]*?\n<\/terminal_context>\s*$/;
const SNIPPET_CODE_POINTS = 200;
const SNIPPET_LEAD_CODE_POINTS = 60;

export interface ExtractedMessage {
  entryId: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: number | null;
}

type MessageContent =
  | Extract<TranscriptMessage, { role: 'user' }>['content']
  | Extract<TranscriptMessage, { role: 'assistant' }>['content'];

function textBlocks(content: MessageContent): string {
  if (isString(content)) return content;
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  for (const block of content) {
    if (isRecord(block) && block.type === 'text' && isString(block.text)) parts.push(block.text);
  }
  return parts.join('\n');
}

function visibleUserText(content: Extract<TranscriptMessage, { role: 'user' }>['content']): string {
  return textBlocks(content).replace(TERMINAL_CONTEXT_BLOCK, '').trim();
}

function settledAssistantText(message: Extract<TranscriptMessage, { role: 'assistant' }>): string {
  if (message.stopReason !== 'stop' && message.stopReason !== 'length') return '';
  return textBlocks(message.content).trim();
}

export function extractSearchableMessages(
  messages: readonly TranscriptMessage[],
  options: { subagent?: boolean } = {},
): ExtractedMessage[] {
  const extracted: ExtractedMessage[] = [];
  let skippedSubagentPrompt = false;
  for (const message of messages) {
    if (message.role === 'user') {
      if (options.subagent && !skippedSubagentPrompt) {
        skippedSubagentPrompt = true;
        continue;
      }
      const text = visibleUserText(message.content);
      if (text) extracted.push({ entryId: message.entryId, role: 'user', text, timestamp: message.timestamp ?? null });
      continue;
    }
    if (message.role === 'assistant') {
      const text = settledAssistantText(message);
      if (text) extracted.push({ entryId: message.entryId, role: 'assistant', text, timestamp: message.timestamp ?? null });
    }
  }
  return extracted;
}

export interface FoldedText {
  folded: string;
  offsets: number[];
}

export function foldSearchText(text: string): FoldedText {
  let folded = '';
  const offsets: number[] = [];
  let index = 0;
  for (const char of text) {
    const lower = char.toLowerCase();
    folded += lower;
    const lowerLength = Array.from(lower).length;
    for (let offset = 0; offset < lowerLength; offset += 1) offsets.push(index);
    index += 1;
  }
  return { folded, offsets };
}

export function messageMatchesTerms(text: string, terms: readonly string[]): boolean {
  const active = terms.filter((term) => term.length > 0);
  if (active.length === 0) return false;
  const { folded } = foldSearchText(text);
  return active.every((term) => folded.includes(term));
}

export function snippetOf(text: string, terms: readonly string[], maxCodePoints = SNIPPET_CODE_POINTS): string | null {
  const active = terms.filter((term) => term.length > 0);
  if (active.length === 0) return null;
  const { folded, offsets } = foldSearchText(text);
  let matchAt = -1;
  for (const term of active) {
    const at = folded.indexOf(term);
    if (at >= 0 && (matchAt < 0 || at < matchAt)) matchAt = at;
  }
  if (matchAt < 0) return null;
  const codePoints = Array.from(text);
  const target = offsets[matchAt] ?? 0;
  let start = Math.max(0, target - SNIPPET_LEAD_CODE_POINTS);
  const end = Math.min(codePoints.length, start + maxCodePoints);
  if (end - start < maxCodePoints) start = Math.max(0, end - maxCodePoints);
  return codePoints.slice(start, end).join('');
}
