import { describe, expect, test } from 'vitest';

import {
  fitJsonToBudget,
  truncateUtf8Text,
  utf8Bytes,
  WIRE_FRAME_BUDGET_BYTES,
  WIRE_TRUNCATION_MARKER,
} from './wire-frame-budget.js';

describe('wire frame budget', () => {
  test('a frame inside the budget is returned untouched', () => {
    const value = { id: 'call-1', text: 'short' };
    const fitted = fitJsonToBudget(value, (item) => JSON.stringify(item), 1024);
    expect(fitted.value).toBe(value);
    expect(fitted.truncated).toBe(false);
    expect(fitted.overflow).toBe(false);
  });

  test('an oversized frame keeps its structure and truncates long strings', () => {
    const value = {
      sessionId: 'session-1',
      event: {
        type: 'tool_execution_end',
        toolCallId: 'call-1',
        result: { content: [{ type: 'text', text: 'a'.repeat(50_000) }], details: { kind: 'payload' } },
      },
    };
    const fitted = fitJsonToBudget(value, (item) => JSON.stringify(item), 2048);
    expect(fitted.truncated).toBe(true);
    expect(fitted.overflow).toBe(false);
    expect(fitted.bytes).toBeLessThanOrEqual(2048);
    const projected = fitted.value;
    expect(projected.sessionId).toBe('session-1');
    expect(projected.event.type).toBe('tool_execution_end');
    expect(projected.event.toolCallId).toBe('call-1');
    const text = projected.event.result.content[0]?.text ?? '';
    expect(text.endsWith(WIRE_TRUNCATION_MARKER)).toBe(true);
    expect(text.length).toBeLessThan(50_000);
    expect(projected.event.result.details).toEqual({ kind: 'payload' });
  });

  test('the budget counts escaped bytes, not characters', () => {
    // 每个 \u0001 在 JSON 中转义为 6 个字节，字符数远小于帧字节数。
    const value = { text: '\u0001'.repeat(10_000) };
    expect(utf8Bytes(JSON.stringify(value))).toBeGreaterThan(50_000);
    const fitted = fitJsonToBudget(value, (item) => JSON.stringify(item), 4096);
    expect(fitted.bytes).toBeLessThanOrEqual(4096);
    expect(fitted.value.text.endsWith(WIRE_TRUNCATION_MARKER)).toBe(true);
  });

  test('a string that is short in UTF-8 but long escaped still converges', () => {
    const value = { text: '\u0001'.repeat(60_000) };
    expect(utf8Bytes(JSON.stringify(value))).toBeGreaterThan(64 * 1024);
    const fitted = fitJsonToBudget(value, (item) => JSON.stringify(item), 64 * 1024);
    expect(fitted.overflow).toBe(false);
    expect(fitted.bytes).toBeLessThanOrEqual(64 * 1024);
    expect(fitted.value.text.endsWith(WIRE_TRUNCATION_MARKER)).toBe(true);
  });

  test('a structure that cannot fit reports overflow instead of pretending to fit', () => {
    const value = Object.fromEntries(Array.from({ length: 4000 }, (_, index) => [`key-${index}`, index]));
    const fitted = fitJsonToBudget(value, (item) => JSON.stringify(item), 2048);
    expect(fitted.overflow).toBe(true);
    expect(fitted.bytes).toBeGreaterThan(2048);
  });

  test('many medium-sized text blocks can fit into one complete frame', () => {
    const text = 'x'.repeat(4096);
    const value = Array.from({ length: 4200 }, () => ({ type: 'text', text }));
    const fitted = fitJsonToBudget(value, (item) => JSON.stringify({ data: item }), WIRE_FRAME_BUDGET_BYTES);
    expect(fitted.overflow).toBe(false);
    expect(fitted.bytes).toBeLessThanOrEqual(WIRE_FRAME_BUDGET_BYTES);
    expect(fitted.value[0]?.text.endsWith(WIRE_TRUNCATION_MARKER)).toBe(true);
  });

  test('truncating text never splits a multi-byte character', () => {
    const text = '汉'.repeat(1000);
    const truncated = truncateUtf8Text(text, 100);
    expect(utf8Bytes(truncated)).toBeLessThanOrEqual(100);
    expect(truncated).not.toContain('\uFFFD');
    expect(truncated.endsWith(WIRE_TRUNCATION_MARKER)).toBe(true);
  });
});
