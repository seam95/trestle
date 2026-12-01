import React from 'react';

import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import type { GitAPI, GitLogResponse } from '@/lib/api/types';
import {
  EMPTY_GIT_GRAPH_FILTER,
  isCustomRangeInverted,
  toGitLogFilterOptions,
  type GitGraphFilterState,
} from '@/components/views/git/gitGraphFilter';

interface UseGitGraphLogOptions {
  active: boolean;
  directory: string | undefined;
  git: Pick<GitAPI, 'getGitLog'>;
}

const FIRST_PAGE = '0:0';
const initialQuery = { filter: EMPTY_GIT_GRAPH_FILTER, cursor: FIRST_PAGE, refresh: 0, reset: 0 };

type LogQuery = typeof initialQuery;

interface ScopedQuery {
  scope: UseGitGraphLogOptions;
  query: LogQuery;
}

interface GraphResult {
  request: ScopedQuery;
  log: GitLogResponse;
}

interface GraphFailure {
  request: ScopedQuery;
  message: string;
}

const joinPages = (previous: GitLogResponse, next: GitLogResponse): GitLogResponse => {
  const loaded = new Set(previous.all.map((entry) => entry.hash));
  const all = [...previous.all, ...next.all.filter((entry) => !loaded.has(entry.hash))];
  return { ...next, all, latest: all[0] ?? null, total: all.length };
};

export function useGitGraphLog({ active, directory, git }: UseGitGraphLogOptions) {
  const scope = React.useMemo(() => ({ active, directory, git }), [active, directory, git]);
  const [stored, setStored] = React.useState<ScopedQuery | null>(null);
  const [latest, setLatest] = React.useState<GraphResult | null>(null);
  const [failure, setFailure] = React.useState<GraphFailure | null>(null);
  const searchInputRef = React.useRef<HTMLInputElement | null>(null);
  const query = stored?.scope === scope ? stored.query : initialQuery;
  const applied = useDebouncedValue(query.filter);
  const valid = !isCustomRangeInverted(query.filter);
  const request = React.useMemo(() => ({ scope, query }), [scope, query]);

  React.useEffect(() => {
    if (!active || !directory || !git.getGitLog || applied !== query.filter || !valid) return;
    const controller = new AbortController();
    git.getGitLog(directory, {
      ...toGitLogFilterOptions(query.filter),
      maxCount: query.cursor === FIRST_PAGE ? 100 : 25,
      cursor: query.cursor,
      signal: controller.signal,
    }).then((page) => {
      if (controller.signal.aborted) return;
      setLatest((previous) => ({
        request,
        log: query.cursor !== FIRST_PAGE && previous?.request.scope === scope && previous.request.query.filter === query.filter
          ? joinPages(previous.log, page)
          : page,
      }));
    }).catch((caught: unknown) => {
      if (controller.signal.aborted) return;
      setFailure({ request, message: caught instanceof Error ? caught.message : String(caught) });
    });
    return () => controller.abort();
  }, [active, applied, directory, git, query, request, scope, valid]);

  React.useEffect(() => {
    if (!active) return;
    const focusSearch = (event: KeyboardEvent) => {
      const input = searchInputRef.current;
      if (!input || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'f') return;
      event.preventDefault();
      input.focus();
      input.select();
    };
    window.addEventListener('keydown', focusSearch);
    return () => window.removeEventListener('keydown', focusSearch);
  }, [active]);

  const updateQuery = (update: (current: LogQuery) => LogQuery) => {
    setStored((previous) => ({ scope, query: update(previous?.scope === scope ? previous.query : initialQuery) }));
  };
  const log = latest?.request.scope === scope && latest.request.query.filter === query.filter ? latest.log : null;
  const error = failure?.request === request ? failure.message : null;
  const loading = active && Boolean(directory && git.getGitLog) && valid && latest?.request !== request && error === null;
  const nextCursor = log?.nextCursor;

  return {
    log,
    error,
    loading,
    filter: query.filter,
    reset: query.reset,
    searchInputRef,
    updateFilter: (patch: Partial<GitGraphFilterState>) => updateQuery((current) => ({
      ...current, filter: { ...current.filter, ...patch }, cursor: FIRST_PAGE,
    })),
    refresh: () => updateQuery((current) => ({ ...current, cursor: FIRST_PAGE, refresh: current.refresh + 1 })),
    retry: () => updateQuery((current) => ({ ...current, refresh: current.refresh + 1 })),
    loadMore: nextCursor === undefined ? undefined : () => updateQuery((current) => ({ ...current, cursor: nextCursor })),
    clearFilters: () => updateQuery((current) => ({ ...initialQuery, reset: current.reset + 1 })),
  };
}
