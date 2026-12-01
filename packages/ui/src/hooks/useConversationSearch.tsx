import * as React from 'react';

import type {
  ConversationSearchHit,
  SessionMessageSearchRequest,
  ConversationSearchScope,
  MessageSearchHit,
  SearchCoverage,
  SearchLifecycle,
  SearchPage,
} from '@pialo/contracts';
import { isExactSessionIdQuery } from '@pialo/contracts';

import { getRuntimeKey } from '@/lib/runtime-switch';
import { systemPiClock } from '@/lib/timing/pi-timers';
import { rankConversationMetadata, type ConversationMetadata } from '@/lib/search/conversationSearch';
import type { MatchRange } from '@/lib/search/matchSegments';
import { searchConversations, searchGroupMessages, searchSessionMessages, type SessionSearchResult } from '@/lib/search/sessionSearchApi';

export type ConversationSearchFilter = 'everything' | 'titles' | 'user' | 'assistant';

export interface ConversationSearchOptions {
  enabled: boolean;
  query: string;
  filter: ConversationSearchFilter;
  scope: ConversationSearchScope;
  lifecycles: readonly SearchLifecycle[];
  metadataItems: readonly ConversationMetadata[];
}

export type ConversationSearchGroupStatus =
  | 'idle'
  | 'searching'
  | 'ok'
  | 'building'
  | 'partial'
  | 'stale'
  | 'unsupported'
  | 'unavailable'
  | 'target-unavailable'
  | 'error';

export interface ConversationSearchRow extends ConversationMetadata {
  titleRanges: ReadonlyArray<MatchRange>;
  message: MessageSearchHit | null;
  parentMatchTotal: number | null;
  childMatchTotal: number | null;
  hasChildMatches: boolean;
}

export interface ConversationSearchGroup {
  status: ConversationSearchGroupStatus;
  coverage: SearchCoverage | null;
  rows: ConversationSearchRow[];
  nextCursor: string | null;
  total: number | null;
  loadingMore: boolean;
}

export interface ConversationSearchState {
  active: ConversationSearchGroup;
  archived: ConversationSearchGroup;
}

export interface ConversationSearchController {
  getState: () => ConversationSearchState;
  subscribe: (listener: () => void) => () => void;
  update: (options: ConversationSearchOptions) => void;
  refresh: () => void;
  loadMore: (lifecycle: SearchLifecycle) => Promise<void>;
  loadGroupMessages: (
    rootSessionId: string,
    group: 'parent' | 'children',
    cursor?: string,
  ) => Promise<SessionSearchResult<MessageSearchHit>>;
  searchSession: (
    sessionId: string,
    request: SessionMessageSearchRequest,
    signal?: AbortSignal,
  ) => Promise<SessionSearchResult<MessageSearchHit>>;
  dispose: () => void;
}

export interface ConversationSearchClock {
  schedule: (callback: () => void, delay: number) => () => void;
}

export interface ConversationSearchControllerDependencies {
  searchConversations?: typeof searchConversations;
  searchGroupMessages?: typeof searchGroupMessages;
  searchSessionMessages?: typeof searchSessionMessages;
  runtimeKey?: () => string;
  clock?: ConversationSearchClock;
}

const DEBOUNCE_MS = 150;
const BUILDING_RETRY_MS = 500;
const BUILDING_RETRY_LIMIT = 4;
const IDLE_METADATA_LIMIT = 8;

const emptyGroup = (): ConversationSearchGroup => ({
  status: 'idle',
  coverage: null,
  rows: [],
  nextCursor: null,
  total: null,
  loadingMore: false,
});

const emptyState = (): ConversationSearchState => ({ active: emptyGroup(), archived: emptyGroup() });

function roleOf(filter: ConversationSearchFilter): 'any' | 'user' | 'assistant' {
  if (filter === 'user') return 'user';
  if (filter === 'assistant') return 'assistant';
  return 'any';
}

function groupOfLifecycle(state: ConversationSearchState, lifecycle: SearchLifecycle): ConversationSearchGroup {
  return lifecycle === 'archived' ? state.archived : state.active;
}

function localRows(options: ConversationSearchOptions, lifecycle: SearchLifecycle): ConversationSearchRow[] {
  const items = options.metadataItems.filter((item) => item.archived === (lifecycle === 'archived'));
  const query = options.query.trim();
  if (!query) {
    return items.slice(0, IDLE_METADATA_LIMIT).map((item) => ({
      ...item,
      titleRanges: [],
      message: null,
      parentMatchTotal: null,
      childMatchTotal: null,
      hasChildMatches: false,
    }));
  }
  return rankConversationMetadata(items, query, { titlesOnly: options.filter === 'titles' }).map((match) => {
    const item = items.find((candidate) => candidate.sessionId === match.sessionId);
    return {
      ...(item ?? {
        sessionId: match.sessionId,
        title: match.sessionId,
        projectLabel: null,
        worktreeLabel: null,
        directory: null,
        archived: lifecycle === 'archived',
      }),
      titleRanges: match.titleRanges,
      message: null,
      parentMatchTotal: null,
      childMatchTotal: null,
      hasChildMatches: false,
    };
  });
}

function rowOfHit(hit: ConversationSearchHit, metadata: ReadonlyMap<string, ConversationMetadata>): ConversationSearchRow {
  const local = metadata.get(hit.root.sessionId);
  const row: ConversationSearchRow = {
    sessionId: hit.root.sessionId,
    title: local?.title ?? hit.root.title ?? hit.root.sessionId,
    projectLabel: local?.projectLabel ?? null,
    worktreeLabel: local?.worktreeLabel ?? null,
    directory: hit.root.directory ?? local?.directory ?? null,
    archived: hit.archived,
    updatedAt: undefined,
    titleRanges: [],
    message: hit.bestParentMatch,
    parentMatchTotal: hit.parentMatchTotal,
    childMatchTotal: hit.childMatchTotal,
    hasChildMatches: hit.hasChildMatches,
  };
  const updatedAt = hit.updatedAt ?? local?.updatedAt;
  if (updatedAt !== undefined) row.updatedAt = updatedAt;
  return row;
}

function mergeRows(
  options: ConversationSearchOptions,
  lifecycle: SearchLifecycle,
  page: SearchPage<ConversationSearchHit>,
): ConversationSearchRow[] {
  if (options.filter === 'user' || options.filter === 'assistant') {
    const metadata = new Map(options.metadataItems.map((item) => [item.sessionId, item]));
    return page.items.map((hit) => rowOfHit(hit, metadata));
  }
  const rows = localRows(options, lifecycle);
  const byId = new Map(rows.map((row) => [row.sessionId, row]));
  const metadata = new Map(options.metadataItems.map((item) => [item.sessionId, item]));
  for (const hit of page.items) {
    const merged = rowOfHit(hit, metadata);
    const existing = byId.get(merged.sessionId);
    if (existing) {
      existing.message = merged.message;
      existing.parentMatchTotal = merged.parentMatchTotal;
      existing.childMatchTotal = merged.childMatchTotal;
      existing.hasChildMatches = merged.hasChildMatches;
      existing.archived = merged.archived;
      existing.updatedAt = merged.updatedAt ?? existing.updatedAt;
    } else {
      byId.set(merged.sessionId, merged);
      rows.push(merged);
    }
  }
  return rows;
}

function groupAfterPage(
  options: ConversationSearchOptions,
  lifecycle: SearchLifecycle,
  page: SearchPage<ConversationSearchHit>,
): ConversationSearchGroup {
  const status: ConversationSearchGroupStatus = page.coverage.state === 'building'
    ? 'building'
    : page.coverage.state === 'partial'
      ? 'partial'
      : 'ok';
  return {
    status,
    coverage: page.coverage,
    rows: mergeRows(options, lifecycle, page),
    nextCursor: page.nextCursor,
    total: page.total,
    loadingMore: false,
  };
}

export function createConversationSearchController(
  dependencies: ConversationSearchControllerDependencies = {},
): ConversationSearchController {
  const fetchConversations = dependencies.searchConversations ?? searchConversations;
  const fetchGroupMessages = dependencies.searchGroupMessages ?? searchGroupMessages;
  const fetchSessionMessages = dependencies.searchSessionMessages ?? searchSessionMessages;
  const runtimeKey = dependencies.runtimeKey ?? getRuntimeKey;
  const clock = dependencies.clock ?? {
    schedule: (callback: () => void, delay: number) => {
      const handle = systemPiClock.setTimeout(callback, delay);
      return () => systemPiClock.clearTimeout(handle);
    },
  };

  let options: ConversationSearchOptions = {
    enabled: false,
    query: '',
    filter: 'everything',
    scope: { kind: 'all' },
    lifecycles: ['active', 'archived'],
    metadataItems: [],
  };
  let state = emptyState();
  let listeners: Array<() => void> = [];
  let cancelTimer: (() => void) | null = null;
  let retryAttempts = 0;
  let requestSequence = 0;
  let controller: AbortController | null = null;
  let disposed = false;

  const notify = () => {
    for (const listener of listeners) listener();
  };

  const publish = (next: ConversationSearchState) => {
    state = next;
    notify();
  };

  const cancelPending = () => {
    cancelTimer?.();
    cancelTimer = null;
    controller?.abort();
    controller = null;
  };

  const localState = (): ConversationSearchState => ({
    active: { ...emptyGroup(), status: 'ok', rows: localRows(options, 'active') },
    archived: { ...emptyGroup(), status: 'ok', rows: localRows(options, 'archived') },
  });

  const shouldSearchBody = (): boolean => (
    options.enabled
    && options.query.trim().length > 0
    && options.filter !== 'titles'
    && !isExactSessionIdQuery(options.query)
  );

  const run = async () => {
    if (disposed || !shouldSearchBody()) return;
    cancelPending();
    const sequence = ++requestSequence;
    const requestRuntimeKey = runtimeKey();
    controller = new AbortController();
    const signal = controller.signal;
    const role = roleOf(options.filter);
    const nextState: ConversationSearchState = {
      active: { ...groupOfLifecycle(state, 'active'), status: 'searching', loadingMore: false },
      archived: { ...groupOfLifecycle(state, 'archived'), status: 'searching', loadingMore: false },
    };
    publish(nextState);

    const lifecycles = options.lifecycles.length > 0 ? options.lifecycles : (['active', 'archived'] as const);
    const results = await Promise.all(lifecycles.map(async (lifecycle) => ({
      lifecycle,
      result: await fetchConversations({
        mode: 'roots',
        query: options.query,
        scope: options.scope,
        lifecycle,
        role,
      }, signal),
    })));

    if (disposed || sequence !== requestSequence || runtimeKey() !== requestRuntimeKey) return;
    controller = null;

    const settled = emptyState();
    let building = false;
    for (const { lifecycle, result } of results) {
      const current = options;
      if (result.status === 'ok') {
        settled[lifecycle] = groupAfterPage(current, lifecycle, result.page);
        if (result.page.coverage.state === 'building') building = true;
      } else {
        settled[lifecycle] = {
          ...emptyGroup(),
          status: result.status,
          rows: localRows(current, lifecycle),
        };
      }
    }
    if (!options.lifecycles.includes('active')) settled.active = { ...emptyGroup(), status: 'ok', rows: [] };
    if (!options.lifecycles.includes('archived')) settled.archived = { ...emptyGroup(), status: 'ok', rows: [] };
    publish(settled);

    if (building && retryAttempts < BUILDING_RETRY_LIMIT) {
      retryAttempts += 1;
      cancelTimer = clock.schedule(() => {
        cancelTimer = null;
        void run();
      }, BUILDING_RETRY_MS);
    } else {
      retryAttempts = 0;
    }
  };

  const scheduleRun = () => {
    cancelPending();
    retryAttempts = 0;
    cancelTimer = clock.schedule(() => {
      cancelTimer = null;
      void run();
    }, DEBOUNCE_MS);
  };

  const loadMore = async (lifecycle: SearchLifecycle): Promise<void> => {
    const group = groupOfLifecycle(state, lifecycle);
    if (group.nextCursor === null || group.loadingMore || !shouldSearchBody()) return;
    const sequence = requestSequence;
    const requestRuntimeKey = runtimeKey();
    const cursor = group.nextCursor;
    publish({
      ...state,
      [lifecycle]: { ...group, loadingMore: true },
    });
    const result = await fetchConversations({
      mode: 'roots',
      query: options.query,
      scope: options.scope,
      lifecycle,
      role: roleOf(options.filter),
      cursor,
    });
    if (disposed || sequence !== requestSequence || runtimeKey() !== requestRuntimeKey) return;
    const current = groupOfLifecycle(state, lifecycle);
    if (result.status === 'ok') {
      const page = result.page;
      const rows = [...current.rows];
      const byId = new Map(rows.map((row) => [row.sessionId, row]));
      const metadata = new Map(options.metadataItems.map((item) => [item.sessionId, item]));
      for (const hit of page.items) {
        if (byId.has(hit.root.sessionId)) continue;
        const row = rowOfHit(hit, metadata);
        byId.set(row.sessionId, row);
        rows.push(row);
      }
      const status: ConversationSearchGroupStatus = page.coverage.state === 'building'
        ? 'building'
        : page.coverage.state === 'partial'
          ? 'partial'
          : 'ok';
      publish({
        ...state,
        [lifecycle]: {
          ...current,
          status,
          coverage: page.coverage,
          rows,
          nextCursor: page.nextCursor,
          total: page.total,
          loadingMore: false,
        },
      });
      return;
    }
    publish({
      ...state,
      [lifecycle]: { ...current, status: result.status, loadingMore: false },
    });
  };

  const loadGroupMessages = async (
    rootSessionId: string,
    group: 'parent' | 'children',
    cursor?: string,
  ): Promise<SessionSearchResult<MessageSearchHit>> => {
    const lifecycle: SearchLifecycle = state.archived.rows.some((row) => row.sessionId === rootSessionId)
      ? 'archived'
      : 'active';
    if (!options.enabled || options.query.trim().length === 0) return { status: 'error' };
    const request: Parameters<typeof fetchGroupMessages>[0] = {
      mode: 'group-messages',
      query: options.query,
      scope: options.scope,
      lifecycle,
      role: roleOf(options.filter),
      rootSessionId,
      group,
    };
    if (cursor !== undefined) request.cursor = cursor;
    return fetchGroupMessages(request);
  };

  const update = (next: ConversationSearchOptions) => {
    const previous = options;
    options = next;
    if (!next.enabled || next.query.trim().length === 0) {
      cancelPending();
      retryAttempts = 0;
      publish(localState());
      return;
    }
    const queryChanged = previous.query !== next.query
      || previous.filter !== next.filter
      || JSON.stringify(previous.scope) !== JSON.stringify(next.scope)
      || previous.lifecycles.join(',') !== next.lifecycles.join(',')
      || previous.enabled !== next.enabled;
    if (!queryChanged) {
      if (previous.metadataItems === next.metadataItems) return;
      publish({
        active: { ...state.active, rows: mergeLocalIntoRows(next, 'active', state.active.rows) },
        archived: { ...state.archived, rows: mergeLocalIntoRows(next, 'archived', state.archived.rows) },
      });
      return;
    }
    retryAttempts = 0;
    publish({
      active: { ...emptyGroup(), status: shouldSearchBody() ? 'searching' : 'ok', rows: localRows(next, 'active') },
      archived: { ...emptyGroup(), status: shouldSearchBody() ? 'searching' : 'ok', rows: localRows(next, 'archived') },
    });
    if (!shouldSearchBody()) {
      cancelPending();
      return;
    }
    scheduleRun();
  };

  const mergeLocalIntoRows = (
    next: ConversationSearchOptions,
    lifecycle: SearchLifecycle,
    rows: ConversationSearchRow[],
  ): ConversationSearchRow[] => {
    if (rows.length === 0) return localRows(next, lifecycle);
    const local = new Map(localRows(next, lifecycle).map((row) => [row.sessionId, row]));
    return rows.map((row) => {
      const match = local.get(row.sessionId);
      return match ? { ...row, titleRanges: match.titleRanges } : row;
    });
  };

  const refresh = () => {
    retryAttempts = 0;
    cancelPending();
    if (!options.enabled || options.query.trim().length === 0) {
      publish(localState());
      return;
    }
    publish({
      active: { ...emptyGroup(), status: shouldSearchBody() ? 'searching' : 'ok', rows: localRows(options, 'active') },
      archived: { ...emptyGroup(), status: shouldSearchBody() ? 'searching' : 'ok', rows: localRows(options, 'archived') },
    });
    if (shouldSearchBody()) void run();
  };

  const dispose = () => {
    disposed = true;
    cancelPending();
    listeners = [];
  };

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.push(listener);
      return () => { listeners = listeners.filter((entry) => entry !== listener); };
    },
    update,
    refresh,
    loadMore,
    loadGroupMessages,
    searchSession: (sessionId, request, signal) => fetchSessionMessages(sessionId, request, signal),
    dispose,
  };
}

export interface UseConversationSearchResult {
  state: ConversationSearchState;
  refresh: () => void;
  loadMore: (lifecycle: SearchLifecycle) => Promise<void>;
  loadGroupMessages: (
    rootSessionId: string,
    group: 'parent' | 'children',
    cursor?: string,
  ) => Promise<SessionSearchResult<MessageSearchHit>>;
  searchSession: (
    sessionId: string,
    request: SessionMessageSearchRequest,
    signal?: AbortSignal,
  ) => Promise<SessionSearchResult<MessageSearchHit>>;
}

export function useConversationSearch(options: ConversationSearchOptions): UseConversationSearchResult {
  const [controller] = React.useState(() => createConversationSearchController());
  React.useEffect(() => controller.dispose, [controller]);
  React.useEffect(() => {
    controller.update(options);
  }, [controller, options.enabled, options.query, options.filter, options.scope, options.lifecycles, options.metadataItems]);
  const state = React.useSyncExternalStore(controller.subscribe, controller.getState, controller.getState);
  return {
    state,
    refresh: controller.refresh,
    loadMore: controller.loadMore,
    loadGroupMessages: controller.loadGroupMessages,
    searchSession: controller.searchSession,
  };
}
