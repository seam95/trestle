import type { WireJson } from '@pialo/contracts';
import { WS_MAX_FRAME_BYTES } from '@pialo/contracts';

export const WIRE_FRAME_BUDGET_BYTES = WS_MAX_FRAME_BYTES;
export const WIRE_RPC_ENVELOPE_SLACK_BYTES = 64 * 1024;
export const WIRE_MESSAGE_BUDGET_BYTES = 8 * 1024 * 1024;

export const WIRE_TRUNCATION_MARKER = ' [truncated for wire transport]';

const MIN_STRING_BYTES = 512;
const MAX_FIT_ATTEMPTS = 12;
const WIRE_ID_FIELDS = new Set(['id', 'sessionId', 'childSessionId', 'hostInstanceId', 'messageId', 'toolCallId', 'entryId', 'oldestEntryId']);

export interface JsonFitResult<Value> {
  value: Value;
  frame: string;
  bytes: number;
  truncated: boolean;
  overflow: boolean;
}

export function utf8Bytes(value: string): number {
  return Buffer.byteLength(value, 'utf8');
}

export function truncateUtf8Text(text: string, maxBytes: number): string {
  if (utf8Bytes(text) <= maxBytes) return text;
  const markerBytes = utf8Bytes(WIRE_TRUNCATION_MARKER);
  const room = Math.max(0, maxBytes - markerBytes);
  let head = Buffer.from(text, 'utf8').subarray(0, room).toString('utf8');
  if (head.endsWith('\uFFFD')) head = head.slice(0, -1);
  return `${head}${WIRE_TRUNCATION_MARKER}`;
}

function isStringValue(value: unknown): value is string {
  return typeof value === 'string';
}

function isUnknownRecord(value: unknown): value is { [key: string]: unknown } {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function limitJsonStrings<Value>(value: Value, maxStringBytes: number): Value {
  if (isStringValue(value)) {
    if (utf8Bytes(value) <= maxStringBytes) return value;
    // SAFETY: the value is a string at runtime and truncation keeps the same JSON kind.
    return truncateUtf8Text(value, maxStringBytes) as Value;
  }
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((item) => {
      const limited = limitJsonStrings(item, maxStringBytes);
      if (limited !== item) changed = true;
      return limited;
    });
    // SAFETY: mapping preserves the array shape; only string contents inside it changed.
    return (changed ? next : value) as Value;
  }
  if (isUnknownRecord(value)) {
    const entries = Object.entries(value);
    const limited: Array<[string, unknown]> = entries.map(([key, item]) => [
      key, WIRE_ID_FIELDS.has(key) ? item : limitJsonStrings(item, maxStringBytes),
    ]);
    if (limited.every(([, item], index) => item === entries[index]?.[1])) return value;
    // SAFETY: keys are unchanged and only string contents inside the values changed.
    return Object.fromEntries(limited) as Value;
  }
  return value;
}

function longestJsonString<Value>(value: Value): number {
  if (isStringValue(value)) return utf8Bytes(value);
  let longest = 0;
  if (Array.isArray(value)) {
    for (const item of value) longest = Math.max(longest, longestJsonString(item));
  } else if (isUnknownRecord(value)) {
    for (const [key, item] of Object.entries(value)) {
      if (!WIRE_ID_FIELDS.has(key)) longest = Math.max(longest, longestJsonString(item));
    }
  }
  return longest;
}

export function fitJsonToBudget<Value>(
  value: Value,
  build: (value: Value) => string,
  budgetBytes: number,
): JsonFitResult<Value> {
  let current = value;
  let frame = build(current);
  let bytes = utf8Bytes(frame);
  if (bytes <= budgetBytes) return { value, frame, bytes, truncated: false, overflow: false };

  const longest = longestJsonString(value);
  if (longest <= MIN_STRING_BYTES) return { value, frame, bytes, truncated: false, overflow: true };
  let cap = Math.max(MIN_STRING_BYTES, Math.floor(longest * (budgetBytes / bytes) * 0.75));
  for (let attempt = 0; attempt < MAX_FIT_ATTEMPTS; attempt += 1) {
    current = limitJsonStrings(current, cap);
    frame = build(current);
    bytes = utf8Bytes(frame);
    if (bytes <= budgetBytes) return { value: current, frame, bytes, truncated: true, overflow: false };
    if (cap <= MIN_STRING_BYTES) break;
    const scaled = Math.floor(cap * (budgetBytes / bytes) * 0.75);
    cap = Math.max(MIN_STRING_BYTES, Math.min(cap - 1, scaled));
  }
  return { value: current, frame, bytes, truncated: true, overflow: bytes > budgetBytes };
}

export type WireRecord = { [key: string]: WireJson };

export function isWireRecord(value: unknown): value is WireRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
