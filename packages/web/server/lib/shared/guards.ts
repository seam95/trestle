export { isPlainObject, isBoolean, isRecord, isString, asNonEmptyString, isPresent, hasProperties } from './object-guards.js';

export function hasErrorCode<Code extends string | number>(value: unknown, expected: Code): value is { code: Code };
export function hasErrorCode(value: unknown): value is { code: string | number };
export function hasErrorCode(value: unknown, expected?: string | number): value is { code: string | number } {
  if (value === null || (typeof value !== 'object' && typeof value !== 'function') || !('code' in value)) return false;
  const code = value.code;
  return expected === undefined ? typeof code === 'string' || typeof code === 'number' : code === expected;
}
