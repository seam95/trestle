import { describe, expect, it } from 'vitest';

import {
  asNonEmptyString,
  isBoolean,
  isPlainObject,
  isRecord,
  isString,
} from './guards.js';

class Example {
  constructor() {
    this.value = 1;
  }
}

const nullPrototype = Object.assign(Object.create(null), { value: 1 });
const boxedString = Object('s');
const label = (value) => {
  try {
    return String(value);
  } catch {
    return Object.prototype.toString.call(value);
  }
};

describe('isString', () => {
  it('accepts primitive strings, including the empty string', () => {
    expect(isString('s')).toBe(true);
    expect(isString('')).toBe(true);
    expect(isString('   ')).toBe(true);
  });

  it('rejects objects that only claim to be strings', () => {
    expect(isString(boxedString)).toBe(false);
    expect(isString({ [Symbol.toStringTag]: 'String' })).toBe(false);
  });

  it('rejects every non-string value', () => {
    for (const value of [42, 0, NaN, true, null, undefined, [], {}, nullPrototype, new Example(), new Date(), new Map()]) {
      expect(isString(value), `isString(${label(value)})`).toBe(false);
    }
  });
});

describe('isPlainObject', () => {
  it('accepts only a plain object literal', () => {
    expect(isPlainObject({})).toBe(true);
    expect(isPlainObject({ a: 1 })).toBe(true);
  });

  it('rejects arrays, primitives, and absent values', () => {
    for (const value of [[], [1], 42, 0, 's', '', true, null, undefined]) {
      expect(isPlainObject(value), `isPlainObject(${label(value)})`).toBe(false);
    }
  });

  it('rejects values that merely look object-shaped', () => {
    expect(isPlainObject(boxedString)).toBe(false);
    expect(isPlainObject(new Example())).toBe(false);
    expect(isPlainObject(new Date())).toBe(false);
    expect(isPlainObject(new Map())).toBe(false);
    expect(isPlainObject(nullPrototype)).toBe(false);
  });
});

describe('isRecord', () => {
  it('accept every non-null, non-array object', () => {
    for (const value of [{}, { a: 1 }, boxedString, new Example(), new Date(), new Map(), nullPrototype]) {
      expect(isRecord(value), `isRecord(${label(value)})`).toBe(true);
    }
  });

  it('reject arrays, primitives, and absent values', () => {
    for (const value of [[], [1], 42, 0, NaN, 's', '', true, null, undefined]) {
      expect(isRecord(value), `isRecord(${label(value)})`).toBe(false);
    }
  });
});

describe('isBoolean', () => {
  it('accepts only the primitive booleans', () => {
    expect(isBoolean(true)).toBe(true);
    expect(isBoolean(false)).toBe(true);
  });

  it('rejects the string form and every non-boolean value', () => {
    for (const value of ['true', 'false', 1, 0, '', 's', null, undefined, {}, [], NaN, Object(true)]) {
      expect(isBoolean(value), `isBoolean(${label(value)})`).toBe(false);
    }
  });
});

describe('asNonEmptyString', () => {
  it('trims a string and returns the trimmed value', () => {
    expect(asNonEmptyString('s')).toBe('s');
    expect(asNonEmptyString('  s  ')).toBe('s');
    expect(asNonEmptyString('\n\ttab\t\n')).toBe('tab');
  });

  it('returns null for empty, whitespace-only, and non-string values', () => {
    for (const value of ['', '   ', '\n\t', 42, 0, NaN, true, null, undefined, {}, [], boxedString]) {
      expect(asNonEmptyString(value), `asNonEmptyString(${label(value)})`).toBeNull();
    }
  });
});
