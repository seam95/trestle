import { describe, expect, test } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { SessionManager } from '@earendil-works/pi-coding-agent';
import type { TranscriptMessage } from '@pialo/contracts';

import { displayTranscriptOf } from '../pi/session-disk.js';
import {
  extractSearchableMessages,
  messageMatchesTerms,
  snippetOf,
} from './extract.js';

const wellFormed = (value: string): boolean => {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(++index);
      if (next < 0xdc00 || next > 0xdfff || Number.isNaN(next)) return false;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return false;
    }
  }
  return true;
};

const user = (text: string, entryId = 'u1', timestamp = 1): TranscriptMessage => ({
  role: 'user',
  content: text,
  timestamp,
  entryId,
});
const assistant = (text: string, options: Partial<Extract<TranscriptMessage, { role: 'assistant' }>> = {}): TranscriptMessage => ({
  role: 'assistant',
  content: [{ type: 'text', text }],
  timestamp: 2,
  entryId: 'a1',
  api: 'openai-completions',
  provider: 'openai',
  model: 'test',
  stopReason: 'stop',
  usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  ...options,
});

describe('extractSearchableMessages', () => {
  test('keeps user text and settled assistant text', () => {
    const extracted = extractSearchableMessages([user('needle in the question'), assistant('needle in the answer')]);
    expect(extracted.map((message) => message.text)).toEqual(['needle in the question', 'needle in the answer']);
    expect(extracted.map((message) => message.role)).toEqual(['user', 'assistant']);
  });

  test('drops the terminal context block from a user prompt', () => {
    const prompt = 'visible question\n\n<terminal_context>\n- Terminal lines 1-2:\n  1 | secret\n</terminal_context>';
    expect(extractSearchableMessages([user(prompt)]).map((message) => message.text)).toEqual(['visible question']);
  });

  test('drops a prompt that holds only terminal context', () => {
    const prompt = '<terminal_context>\n- Terminal lines 1-2:\n  1 | secret\n</terminal_context>';
    expect(extractSearchableMessages([user(prompt)])).toEqual([]);
  });

  test('drops thinking, tool calls, tool results, custom messages and summaries', () => {
    const messages: TranscriptMessage[] = [
      assistant('visible answer', { content: [
        { type: 'thinking', thinking: 'hidden needle' },
        { type: 'text', text: 'visible answer' },
      ] }),
      assistant('', { stopReason: 'toolUse', content: [
        { type: 'text', text: 'hidden tool step needle' },
        { type: 'toolCall', id: 'tool-1', name: 'read', arguments: {} },
      ] }),
      { role: 'toolResult', toolCallId: 'tool-1', toolName: 'read', content: [{ type: 'text', text: 'hidden tool result needle' }], isError: false, timestamp: 3, entryId: 't1' },
      { role: 'custom', customType: 'note', content: 'hidden custom needle', display: true, timestamp: 4, entryId: 'c1' },
      { role: 'compactionSummary', summary: 'hidden summary needle', tokensBefore: 1, timestamp: 5, entryId: 's1' },
      { role: 'branchSummary', summary: 'hidden branch needle', fromId: 'x', timestamp: 6, entryId: 'b1' },
    ];
    expect(extractSearchableMessages(messages).map((message) => message.text)).toEqual(['visible answer']);
  });

  test('drops a failed, cancelled or unfinished assistant message', () => {
    expect(extractSearchableMessages([
      assistant('failed needle', { stopReason: 'error' }),
      assistant('cancelled needle', { stopReason: 'aborted' }),
      assistant('pending needle', { stopReason: 'pending' }),
    ])).toEqual([]);
  });

  test('drops the starting prompt of a subagent transcript only', () => {
    const messages = [user('role prompt and task with needle'), assistant('answer needle')];
    expect(extractSearchableMessages(messages, { subagent: true }).map((message) => message.text)).toEqual(['answer needle']);
    expect(extractSearchableMessages(messages).map((message) => message.text)).toEqual(['role prompt and task with needle', 'answer needle']);
  });

  test('reads the projected branch after a context edit and ignores a truncated last line', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-extract-'));
    try {
      const manager = SessionManager.create(dir);
      const target = manager.appendMessage({ role: 'user', content: 'old needle', timestamp: 1 });
      manager.appendMessage({ role: 'user', content: 'second needle', timestamp: 2 });
      manager.appendContextEdit(target, { content: 'replacement needle' });
      const file = manager.getSessionFile();
      if (!file) throw new Error('Expected a transcript');
      fs.appendFileSync(file, '{"type":"message","id":"broken');
      const reopened = SessionManager.open(file);

      expect(extractSearchableMessages(displayTranscriptOf(reopened)).map((message) => message.text))
        .toEqual(['replacement needle', 'second needle']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('messageMatchesTerms', () => {
  test('requires every term and supports a phrase term', () => {
    expect(messageMatchesTerms('鉴权失败后重试', ['鉴权', '失败'])).toBe(true);
    expect(messageMatchesTerms('鉴权成功后重试', ['鉴权', '失败'])).toBe(false);
    expect(messageMatchesTerms('the auth token is gone', ['auth token'])).toBe(true);
  });
});

describe('snippetOf', () => {
  test('keeps a valid snippet around the match and caps it at 200 code points', () => {
    const text = `${'前'.repeat(40)}🙂 关键 词${'后'.repeat(400)}`;
    const snippet = snippetOf(text, ['关键']);
    expect(snippet).not.toBeNull();
    expect(wellFormed(snippet ?? '')).toBe(true);
    expect(snippet).toContain('🙂');
    expect(Array.from(snippet ?? '')).toHaveLength(200);
  });

  test('maps a folded character whose lowercase form is longer back to the original', () => {
    const text = `${'İ'.repeat(40)}needle`;
    const snippet = snippetOf(text, ['needle']);
    expect(snippet).not.toBeNull();
    expect(snippet?.startsWith('İ')).toBe(true);
    expect(wellFormed(snippet ?? '')).toBe(true);
  });

  test('returns null when no term is present', () => {
    expect(snippetOf('nothing here', ['needle'])).toBeNull();
  });
});
