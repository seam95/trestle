import type { GitLogOptions } from '@/lib/api/types';
import type { MatchRange } from '@/lib/search/matchSegments';

export type GitGraphDatePreset = 'all' | '7d' | '30d' | '90d' | 'custom';

export interface GitGraphFilterState {
  query: string;
  ref: string;
  author: string;
  path: string;
  datePreset: GitGraphDatePreset;
  since: string;
  until: string;
  noMerges: boolean;
}

export const EMPTY_GIT_GRAPH_FILTER: GitGraphFilterState = {
  query: '',
  ref: '',
  author: '',
  path: '',
  datePreset: 'all',
  since: '',
  until: '',
  noMerges: false,
};

const PRESET_DAYS = {
  '7d': 7,
  '30d': 30,
  '90d': 90,
} as const;

const isTextPresent = (value: string): boolean => value.trim().length > 0;

export const hasContentFilter = (filter: GitGraphFilterState): boolean =>
  isTextPresent(filter.query)
  || isTextPresent(filter.author)
  || isTextPresent(filter.path)
  || filter.datePreset !== 'all'
  || filter.noMerges;

export const hasAnyGraphFilter = (filter: GitGraphFilterState): boolean =>
  hasContentFilter(filter) || filter.ref !== '';

export const countAdvancedGraphFilters = (filter: GitGraphFilterState): number => {
  const active: boolean[] = [
    isTextPresent(filter.author),
    isTextPresent(filter.path),
    filter.datePreset !== 'all',
    filter.noMerges,
  ];
  return active.filter(Boolean).length;
};

const toDateInputValue = (value: Date): string =>
  `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;

export interface GitGraphDateRange {
  since?: string;
  until?: string;
}

export const resolveDateRange = (
  filter: Pick<GitGraphFilterState, 'datePreset' | 'since' | 'until'>,
  now: Date = new Date(),
): GitGraphDateRange => {
  if (filter.datePreset === 'custom') {
    return {
      since: filter.since || undefined,
      until: filter.until || undefined,
    };
  }

  if (filter.datePreset === 'all') return {};

  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  start.setDate(start.getDate() - (PRESET_DAYS[filter.datePreset] - 1));
  return { since: toDateInputValue(start) };
};

export const isCustomRangeInverted = (
  filter: Pick<GitGraphFilterState, 'datePreset' | 'since' | 'until'>,
): boolean => filter.datePreset === 'custom'
  && filter.since !== ''
  && filter.until !== ''
  && filter.since > filter.until;

const toLocalDateBoundary = (day: string | undefined, time: '00:00:00' | '23:59:59') => {
  if (!day) return undefined;
  const local = new Date(`${day}T${time}`);
  return Number.isNaN(local.getTime()) ? day : local.toISOString();
};

export const toGitLogFilterOptions = (
  filter: GitGraphFilterState,
  now: Date = new Date(),
): GitLogOptions => {
  const range = resolveDateRange(filter, now);
  return {
    all: true,
    query: filter.query.trim() || undefined,
    ref: filter.ref || undefined,
    author: filter.author.trim() || undefined,
    path: filter.path.trim() || undefined,
    since: toLocalDateBoundary(range.since, '00:00:00'),
    until: toLocalDateBoundary(range.until, '23:59:59'),
    noMerges: filter.noMerges || undefined,
  };
};

export const findMatchRanges = (text: string, needle: string): MatchRange[] => {
  const term = needle.trim().toLowerCase();
  if (term === '') return [];

  const haystack = text.toLowerCase();
  const ranges: MatchRange[] = [];
  let index = haystack.indexOf(term);
  while (index !== -1) {
    ranges.push([index, index + term.length]);
    index = haystack.indexOf(term, index + term.length);
  }
  return ranges;
};
