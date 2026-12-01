import { describe, expect, test } from 'bun:test';

import {
  CONVERSATION_SEARCH_PAGE,
  GROUP_MESSAGE_SEARCH_PAGE,
  SESSION_MESSAGE_SEARCH_PAGE,
  isExactSessionIdQuery,
  normalizeSearchQuery,
  parseSearchTerms,
} from './search.js';

describe('parseSearchTerms', () => {
  test('keeps a single Chinese character and splits words on whitespace', () => {
    expect(parseSearchTerms('登录')).toEqual(['登录']);
    expect(parseSearchTerms('登')).toEqual(['登']);
    expect(parseSearchTerms('鉴权 失败')).toEqual(['鉴权', '失败']);
  });

  test('keeps a quoted phrase as one term', () => {
    expect(parseSearchTerms('"auth token"')).toEqual(['auth token']);
    expect(parseSearchTerms('鉴权 "auth token" 失败')).toEqual(['鉴权', 'auth token', '失败']);
  });

  test('lowercases terms and removes duplicates', () => {
    expect(parseSearchTerms('Pi pi PI')).toEqual(['pi']);
    expect(parseSearchTerms('鉴权 鉴权 失败')).toEqual(['鉴权', '失败']);
  });

  test('returns no terms for an empty or quoted-only query', () => {
    expect(parseSearchTerms('   ')).toEqual([]);
    expect(parseSearchTerms('""')).toEqual([]);
  });
});

describe('normalizeSearchQuery', () => {
  test('trims the query and caps it at 200 Unicode code points', () => {
    const long = `  ${'a'.repeat(150)}${'🙂'.repeat(60)}  `;
    const normalized = normalizeSearchQuery(long);
    expect(Array.from(normalized)).toHaveLength(200);
    expect(normalized.isWellFormed()).toBe(true);
    expect(normalized).toBe(`${'a'.repeat(150)}${'🙂'.repeat(50)}`);
  });

  test('keeps a query inside the limit unchanged', () => {
    expect(normalizeSearchQuery('  鉴权 失败  ')).toBe('鉴权 失败');
  });
});

describe('isExactSessionIdQuery', () => {
  test('accepts a complete Pi UUID', () => {
    expect(isExactSessionIdQuery('019a8f5c-7b1e-7c3a-9f0e-1a2b3c4d5e6f')).toBe(true);
    expect(isExactSessionIdQuery('019A8F5C-7B1E-7C3A-9F0E-1A2B3C4D5E6F')).toBe(true);
  });

  test('accepts a complete legacy ses_ id', () => {
    expect(isExactSessionIdQuery('ses_AbC123')).toBe(true);
    expect(isExactSessionIdQuery('ses_ab')).toBe(true);
  });

  test('rejects fragments, ordinary words and ids with extra text', () => {
    expect(isExactSessionIdQuery('019a8f5c-7b1e-7c3a')).toBe(false);
    expect(isExactSessionIdQuery('ses_')).toBe(false);
    expect(isExactSessionIdQuery('login')).toBe(false);
    expect(isExactSessionIdQuery('ses_abc login')).toBe(false);
    expect(isExactSessionIdQuery(' 019a8f5c-7b1e-7c3a-9f0e-1a2b3c4d5e6f ')).toBe(true);
  });
});

describe('search page sizes', () => {
  test('uses the contract defaults and caps', () => {
    expect(CONVERSATION_SEARCH_PAGE).toEqual({ defaultLimit: 20, maxLimit: 100 });
    expect(GROUP_MESSAGE_SEARCH_PAGE).toEqual({ defaultLimit: 8, maxLimit: 100 });
    expect(SESSION_MESSAGE_SEARCH_PAGE).toEqual({ defaultLimit: 100, maxLimit: 200 });
  });
});
