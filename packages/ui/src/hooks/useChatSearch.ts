import * as React from 'react';

import type { MessageSearchHit, SearchCoverage } from '@pialo/contracts';

import { searchSessionMessages, type SessionSearchResult } from '@/lib/search/sessionSearchApi';
import { systemPiClock } from '@/lib/timing/pi-timers';

const SEARCH_DEBOUNCE_MS = 150;
const SEARCH_PAGE_LIMIT = 100;

export type ChatSearchStatus =
  | 'idle'
  | 'searching'
  | 'ok'
  | 'partial'
  | 'unsupported'
  | 'unavailable'
  | 'error'
  | 'stale'
  | 'target-unavailable';

export interface ChatSearchState {
  isOpen: boolean;
  query: string;
  status: ChatSearchStatus;
  hits: MessageSearchHit[];
  index: number;
  total: number | null;
  nextCursor: string | null;
  coverage: SearchCoverage | null;
}

export interface ChatSearchClock {
  schedule: (callback: () => void, delay: number) => () => void;
}

export interface ChatSearchControllerDependencies {
  searchSessionMessages?: typeof searchSessionMessages;
  clock?: ChatSearchClock;
  onNavigate?: (hit: MessageSearchHit) => Promise<boolean> | boolean;
}

export interface ChatSearchController {
  getState: () => ChatSearchState;
  subscribe: (listener: () => void) => () => void;
  setSession: (sessionId: string | null, directory: string | null) => void;
  open: () => void;
  close: () => void;
  setQuery: (query: string) => void;
  next: () => Promise<void>;
  previous: () => Promise<void>;
  dispose: () => void;
}

const emptyState = (): ChatSearchState => ({
  isOpen: false,
  query: '',
  status: 'idle',
  hits: [],
  index: -1,
  total: null,
  nextCursor: null,
  coverage: null,
});

const failureStatus = (status: Exclude<ChatSearchStatus, 'idle' | 'searching' | 'ok' | 'partial'>): ChatSearchStatus => status;

export function createChatSearchController(dependencies: ChatSearchControllerDependencies = {}): ChatSearchController {
  const fetchMessages = dependencies.searchSessionMessages ?? searchSessionMessages;
  const clock = dependencies.clock ?? {
    schedule: (callback: () => void, delay: number) => {
      const handle = systemPiClock.setTimeout(callback, delay);
      return () => systemPiClock.clearTimeout(handle);
    },
  };
  const onNavigate = dependencies.onNavigate ?? (() => true);
  let state = emptyState();
  let listeners: Array<() => void> = [];
  let sessionId: string | null = null;
  let directory: string | null = null;
  let cancelTimer: (() => void) | null = null;
  let controller: AbortController | null = null;
  let requestSequence = 0;
  let disposed = false;

  const notify = () => {
    for (const listener of listeners) listener();
  };

  const publish = (next: ChatSearchState) => {
    state = next;
    notify();
  };

  const cancelPending = () => {
    cancelTimer?.();
    cancelTimer = null;
    controller?.abort();
    controller = null;
  };

  const navigate = async (hit: MessageSearchHit | undefined): Promise<void> => {
    if (!hit) return;
    const shown = await Promise.resolve(onNavigate(hit)).catch(() => false);
    if (!shown) publish({ ...state, status: 'target-unavailable' });
  };

  const applyResult = async (result: SessionSearchResult<MessageSearchHit>, append: boolean): Promise<void> => {
    if (result.status !== 'ok') {
      publish({ ...state, status: failureStatus(result.status) });
      return;
    }
    const hits = append ? [...state.hits, ...result.page.items] : result.page.items;
    const status: ChatSearchStatus = result.page.coverage.state === 'partial' ? 'partial' : 'ok';
    const index = hits.length === 0 ? -1 : 0;
    publish({
      ...state,
      status,
      hits,
      index,
      total: result.page.total,
      nextCursor: result.page.nextCursor,
      coverage: result.page.coverage,
    });
    await navigate(hits[0]);
  };

  const search = () => {
    cancelPending();
    const query = state.query.trim();
    if (!sessionId || query.length === 0) {
      publish({ ...state, status: 'idle', hits: [], index: -1, total: null, nextCursor: null, coverage: null });
      return;
    }
    const sequence = ++requestSequence;
    controller = new AbortController();
    const signal = controller.signal;
    publish({ ...state, status: 'searching', hits: [], index: -1, total: null, nextCursor: null, coverage: null });
    const request = directory ? { query, limit: SEARCH_PAGE_LIMIT, directory } : { query, limit: SEARCH_PAGE_LIMIT };
    void fetchMessages(sessionId, request, signal).then(async (result) => {
      if (disposed || sequence !== requestSequence) return;
      controller = null;
      await applyResult(result, false);
    });
  };

  const setQuery = (query: string) => {
    publish({ ...state, query });
    cancelPending();
    if (query.trim().length === 0) {
      publish({ ...state, status: 'idle', hits: [], index: -1, total: null, nextCursor: null, coverage: null });
      return;
    }
    cancelTimer = clock.schedule(() => {
      cancelTimer = null;
      search();
    }, SEARCH_DEBOUNCE_MS);
  };

  const loadNextPage = async (): Promise<boolean> => {
    if (!sessionId || state.nextCursor === null) return false;
    const sequence = requestSequence;
    const cursor = state.nextCursor;
    const request = directory
      ? { query: state.query.trim(), limit: SEARCH_PAGE_LIMIT, cursor, directory }
      : { query: state.query.trim(), limit: SEARCH_PAGE_LIMIT, cursor };
    const result = await fetchMessages(sessionId, request);
    if (disposed || sequence !== requestSequence) return false;
    if (result.status !== 'ok') {
      publish({ ...state, status: failureStatus(result.status) });
      return false;
    }
    const hits = [...state.hits, ...result.page.items];
    publish({
      ...state,
      status: result.page.coverage.state === 'partial' ? 'partial' : 'ok',
      hits,
      total: result.page.total,
      nextCursor: result.page.nextCursor,
      coverage: result.page.coverage,
    });
    return true;
  };

  const next = async (): Promise<void> => {
    if (state.hits.length === 0) return;
    let index = state.index + 1;
    if (index >= state.hits.length) {
      if (!(await loadNextPage())) {
        index = 0;
      }
    }
    const hit = state.hits[index];
    publish({ ...state, index });
    await navigate(hit);
  };

  const previous = async (): Promise<void> => {
    if (state.hits.length === 0) return;
    const index = state.index <= 0 ? state.hits.length - 1 : state.index - 1;
    publish({ ...state, index });
    await navigate(state.hits[index]);
  };

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.push(listener);
      return () => { listeners = listeners.filter((entry) => entry !== listener); };
    },
    setSession: (nextSessionId, nextDirectory) => {
      if (sessionId === nextSessionId && directory === nextDirectory) return;
      sessionId = nextSessionId;
      directory = nextDirectory;
      cancelPending();
      publish({ ...emptyState(), isOpen: state.isOpen, query: state.query });
      if (state.isOpen && state.query.trim()) search();
    },
    open: () => {
      if (state.isOpen) return;
      publish({ ...state, isOpen: true });
      if (state.query.trim()) search();
    },
    close: () => {
      cancelPending();
      publish({ ...state, isOpen: false, status: 'idle', hits: [], index: -1, total: null, nextCursor: null, coverage: null });
    },
    setQuery,
    next,
    previous,
    dispose: () => {
      disposed = true;
      cancelPending();
      listeners = [];
    },
  };
}

export function useChatSearch(options: {
  sessionId: string | null;
  directory: string | null;
  onNavigate: (hit: MessageSearchHit) => Promise<boolean> | boolean;
}): ChatSearchController & { state: ChatSearchState } {
  const [controller] = React.useState(() => createChatSearchController({ onNavigate: options.onNavigate }));
  React.useEffect(() => controller.dispose, [controller]);
  React.useEffect(() => {
    controller.setSession(options.sessionId, options.directory);
  }, [controller, options.sessionId, options.directory]);
  const state = React.useSyncExternalStore(controller.subscribe, controller.getState, controller.getState);
  return { ...controller, state };
}
