import { describe, expect, test } from 'bun:test';

import { insertCommandAtSlashWord, removeCommandAtSlashWord } from './commandCompletion';

describe('insertCommandAtSlashWord', () => {
  test('replaces the whole word when the caret sits inside it', () => {
    expect(insertCommandAtSlashWord('/skill:review 检查接口', 10, 'skill:review')).toEqual({
      start: 0,
      end: 13,
      inserted: '/skill:review',
      nextValue: '/skill:review 检查接口',
      cursor: 14,
    });
    expect(insertCommandAtSlashWord('/skill:reviewer 检查接口', 10, 'skill:review')).toEqual({
      start: 0,
      end: 15,
      inserted: '/skill:review',
      nextValue: '/skill:review 检查接口',
      cursor: 14,
    });
  });

  test('adds a separating space when the word ends the message', () => {
    expect(insertCommandAtSlashWord('/skill:rev', 10, 'skill:review')).toEqual({
      start: 0,
      end: 10,
      inserted: '/skill:review ',
      nextValue: '/skill:review ',
      cursor: 14,
    });
  });

  test('keeps the text before and after an inline word', () => {
    expect(insertCommandAtSlashWord('请用 /skill:rev 检查接口', 13, 'skill:review')).toEqual({
      start: 3,
      end: 13,
      inserted: '/skill:review',
      nextValue: '请用 /skill:review 检查接口',
      cursor: 17,
    });
  });

  test('returns null outside a completion word', () => {
    expect(insertCommandAtSlashWord('请用 /src/index.ts', 9, 'review')).toBeNull();
    expect(insertCommandAtSlashWord('$rev', 4, 'review')).toBeNull();
  });
});

describe('removeCommandAtSlashWord', () => {
  test('removes a start-of-message search word and leaves the caret at its start', () => {
    expect(removeCommandAtSlashWord('/com', 4)).toEqual({
      start: 0,
      end: 4,
      nextValue: '',
      cursor: 0,
    });
  });

  test('removes the whole word when the caret sits inside it', () => {
    expect(removeCommandAtSlashWord('/co', 2)).toEqual({
      start: 0,
      end: 3,
      nextValue: '',
      cursor: 0,
    });
  });

  test('keeps the text around an inline word', () => {
    expect(removeCommandAtSlashWord('请用 /skill:re 检查接口', 12)).toEqual({
      start: 3,
      end: 12,
      nextValue: '请用  检查接口',
      cursor: 3,
    });
  });

  test('returns null outside a completion word', () => {
    expect(removeCommandAtSlashWord('请看 /src/index.ts', 9)).toBeNull();
    expect(removeCommandAtSlashWord('plain text', 4)).toBeNull();
  });
});
