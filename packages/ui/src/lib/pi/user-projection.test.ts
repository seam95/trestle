import { describe, expect, test } from 'bun:test';

import { BTW_BOUNDARY_INSTRUCTION, BTW_PROMOTION_NOTICE } from '@/lib/btwInstruction';

import type { WireUserMessage } from '@pialo/contracts';
import { userRecord } from './user-projection';

const message = (content: string, inputDisplay?: WireUserMessage['inputDisplay']): WireUserMessage => {
  const result: WireUserMessage = { role: 'user', timestamp: 1, content };
  if (inputDisplay) result.inputDisplay = inputDisplay;
  return result;
};

const textOf = (record: ReturnType<typeof userRecord>): string => (
  record.parts[0]?.type === 'text' ? record.parts[0].text : ''
);

describe('userRecord', () => {
  test('shows only what the user typed in a btw prompt stored before display text', () => {
    expect(textOf(userRecord(message(`${BTW_BOUNDARY_INSTRUCTION}\n\nwtf is kafka`), 'session', 'm')))
      .toBe('wtf is kafka');
  });

  test('removes the promotion notice from a promoted btw history', () => {
    expect(textOf(userRecord(message(`${BTW_PROMOTION_NOTICE}\n\ncarry on`), 'session', 'm')))
      .toBe('carry on');
  });

  test('keeps an ordinary prompt unchanged', () => {
    expect(textOf(userRecord(message('wtf is kafka'), 'session', 'm'))).toBe('wtf is kafka');
  });

  test('prefers the display text the host saved for the prompt', () => {
    expect(textOf(userRecord(
      message(`${BTW_BOUNDARY_INSTRUCTION}\n\nwtf is kafka`, { text: 'wtf is kafka' }),
      'session',
      'm',
    ))).toBe('wtf is kafka');
  });

  test('shows a sent text attachment as a file part with its name', () => {
    const record = userRecord(
      message('File: pasted-context-1.txt\n\nthe pasted text\n\n[pasted-context-1.txt]', {
        text: '[pasted-context-1.txt]',
        textAttachmentNames: ['pasted-context-1.txt'],
      }),
      'session',
      'm',
    );

    expect(textOf(record)).toBe('[pasted-context-1.txt]');
    const fileParts = record.parts.filter((part) => part.type === 'file');
    expect(fileParts.map((part) => ({ filename: part.filename, mime: part.mime }))).toEqual([
      { filename: 'pasted-context-1.txt', mime: 'text/plain' },
    ]);
  });
});
