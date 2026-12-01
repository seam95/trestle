import { describe, expect, test } from 'bun:test';

import {
  EMPTY_GIT_GRAPH_FILTER,
  countAdvancedGraphFilters,
  findMatchRanges,
  hasAnyGraphFilter,
  hasContentFilter,
  isCustomRangeInverted,
  resolveDateRange,
  toGitLogFilterOptions,
  type GitGraphFilterState,
} from './gitGraphFilter';

const withFilter = (patch: Partial<GitGraphFilterState>): GitGraphFilterState => ({
  ...EMPTY_GIT_GRAPH_FILTER,
  ...patch,
});

describe('gitGraphFilter predicates', () => {
  test('treats blank text as no filter', () => {
    expect(hasContentFilter(withFilter({ query: '   ', author: ' ', path: '\t' }))).toBe(false);
    expect(hasAnyGraphFilter(EMPTY_GIT_GRAPH_FILTER)).toBe(false);
  });

  test('counts a chosen branch as a filter without breaking lanes', () => {
    const filter = withFilter({ ref: 'origin/main' });
    expect(hasContentFilter(filter)).toBe(false);
    expect(hasAnyGraphFilter(filter)).toBe(true);
  });

  test('treats each content filter as breaking lanes', () => {
    expect(hasContentFilter(withFilter({ query: 'feat' }))).toBe(true);
    expect(hasContentFilter(withFilter({ author: 'Ada' }))).toBe(true);
    expect(hasContentFilter(withFilter({ path: 'src' }))).toBe(true);
    expect(hasContentFilter(withFilter({ datePreset: '30d' }))).toBe(true);
    expect(hasContentFilter(withFilter({ noMerges: true }))).toBe(true);
  });
});

describe('gitGraphFilter advanced count', () => {
  test('counts only the filters inside the advanced panel', () => {
    expect(countAdvancedGraphFilters(EMPTY_GIT_GRAPH_FILTER)).toBe(0);
    expect(countAdvancedGraphFilters(withFilter({ query: 'feat', ref: 'main' }))).toBe(0);
    expect(countAdvancedGraphFilters(withFilter({
      author: 'Ada',
      path: 'src',
      datePreset: '7d',
      noMerges: true,
    }))).toBe(4);
  });
});

describe('gitGraphFilter date presets', () => {
  const now = new Date(2026, 11, 31, 15, 30);

  test('returns no range for all time', () => {
    expect(resolveDateRange(withFilter({ datePreset: 'all' }), now)).toEqual({});
  });

  test('counts today inside the preset window across a year boundary', () => {
    expect(resolveDateRange(withFilter({ datePreset: '7d' }), now)).toEqual({ since: '2026-12-25' });
    expect(resolveDateRange(withFilter({ datePreset: '90d' }), now)).toEqual({ since: '2026-10-03' });
  });

  test('passes a custom range through untouched', () => {
    expect(resolveDateRange(withFilter({
      datePreset: 'custom',
      since: '2025-01-02',
      until: '2025-02-03',
    }), now)).toEqual({ since: '2025-01-02', until: '2025-02-03' });
  });

  test('detects an inverted custom range', () => {
    const inverted = withFilter({ datePreset: 'custom', since: '2025-03-01', until: '2025-02-01' });
    expect(isCustomRangeInverted(inverted)).toBe(true);
    expect(isCustomRangeInverted(withFilter({ datePreset: 'custom', since: '2025-02-01' }))).toBe(false);
    expect(isCustomRangeInverted(withFilter({ datePreset: '30d', since: '2025-03-01', until: '2025-02-01' }))).toBe(false);
  });
});

describe('gitGraphFilter request options', () => {
  test('sends unfiltered graph history as an all-branch request', () => {
    expect(toGitLogFilterOptions(EMPTY_GIT_GRAPH_FILTER)).toEqual({
      all: true,
      query: undefined,
      ref: undefined,
      author: undefined,
      path: undefined,
      since: undefined,
      until: undefined,
      noMerges: undefined,
    });
  });

  test('trims text filters and keeps the rest', () => {
    expect(toGitLogFilterOptions(withFilter({
      query: '  seal reasoning  ',
      ref: 'origin/main',
      author: ' Ada ',
      path: ' packages/ui ',
      datePreset: 'custom',
      since: '2025-01-01',
      until: '2025-02-01',
      noMerges: true,
    }))).toEqual({
      all: true,
      query: 'seal reasoning',
      ref: 'origin/main',
      author: 'Ada',
      path: 'packages/ui',
      since: new Date(2025, 0, 1).toISOString(),
      until: new Date(2025, 1, 1, 23, 59, 59).toISOString(),
      noMerges: true,
    });
  });
});

describe('findMatchRanges', () => {
  test('finds every case-insensitive occurrence', () => {
    expect(findMatchRanges('Feat(ui): feat again', 'FEAT')).toEqual([[0, 4], [10, 14]]);
  });

  test('returns nothing for an empty or missing needle', () => {
    expect(findMatchRanges('anything', '   ')).toEqual([]);
    expect(findMatchRanges('anything', 'missing')).toEqual([]);
  });

  test('does not loop on adjacent matches', () => {
    expect(findMatchRanges('aaaa', 'aa')).toEqual([[0, 2], [2, 4]]);
  });
});
