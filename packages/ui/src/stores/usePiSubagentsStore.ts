import { create, type StoreApi } from 'zustand';
import type { SessionResourcesSnapshot, SessionSummary, WireSubagentSummary } from '@pialo/contracts';

import * as hostApi from '@/lib/pi/host-api';
import { piClient } from '@/lib/pi/client';
import { getRuntimeKey } from '@/lib/runtime-switch';

export interface PiSubagentSessionRecord {
  subagents: WireSubagentSummary[];
  resources: SessionResourcesSnapshot | null;
  loaded: boolean;
  loading: boolean;
  error: string | null;
}

export interface SubagentModalTarget {
  sessionId: string;
  childSessionId: string;
}

interface PiSubagentsStoreState {
  runtimeKey: string;
  bySession: Record<string, PiSubagentSessionRecord>;
  order: string[];
  modalTarget: SubagentModalTarget | null;
  ensureLoaded: (sessionId: string) => void;
  refresh: (sessionId: string) => Promise<void>;
  stop: (sessionId: string, childSessionId: string, executionId?: string) => Promise<void>;
  promote: (sessionId: string, directory: string, childSessionId: string) => Promise<SessionSummary>;
  openModal: (sessionId: string, childSessionId: string) => void;
  closeModal: () => void;
}

const MAX_CACHED_SESSIONS = 32;
const EMPTY_SUBAGENTS: WireSubagentSummary[] = [];
const inFlight = new Map<string, Promise<void>>();
let subscribed = false;

type SetPiSubagentsState = StoreApi<PiSubagentsStoreState>['setState'];
type GetPiSubagentsState = StoreApi<PiSubagentsStoreState>['getState'];

function ensureRuntimeCurrent(set: SetPiSubagentsState, get: GetPiSubagentsState): string {
  const currentRuntimeKey = getRuntimeKey();
  if (get().runtimeKey !== currentRuntimeKey) {
    inFlight.clear();
    set({
      runtimeKey: currentRuntimeKey,
      bySession: {},
      order: [],
      modalTarget: null,
    });
  }
  return currentRuntimeKey;
}

function retainSessionOrder(order: readonly string[], sessionId: string): string[] {
  const next = order.filter((id) => id !== sessionId);
  next.push(sessionId);
  return next.length > MAX_CACHED_SESSIONS ? next.slice(next.length - MAX_CACHED_SESSIONS) : next;
}

function upsertSessionEntry(
  state: PiSubagentsStoreState,
  sessionId: string,
  subagents: WireSubagentSummary[],
  resources: SessionResourcesSnapshot | null,
): Pick<PiSubagentsStoreState, 'bySession' | 'order'> {
  const order = retainSessionOrder(state.order, sessionId);
  const kept = new Set(order);
  const bySession: Record<string, PiSubagentSessionRecord> = {};
  for (const [id, entry] of Object.entries(state.bySession)) {
    if (kept.has(id)) bySession[id] = entry;
  }
  bySession[sessionId] = {
    subagents,
    resources: resources ?? state.bySession[sessionId]?.resources ?? null,
    loaded: true,
    loading: false,
    error: null,
  };
  return { bySession, order };
}

function ensurePushSubscription(set: SetPiSubagentsState, get: GetPiSubagentsState): void {
  if (subscribed) return;
  subscribed = true;
  piClient.subscribePushes((push) => {
    if (push.channel !== 'session.resourcesChanged') return;
    const runtimeKey = ensureRuntimeCurrent(set, get);
    if (runtimeKey !== getRuntimeKey()) return;
    // SAFETY: ws-schemas validates session.resourcesChanged pushes to carry sessionId and resources.
    const { sessionId, resources } = push.data as { sessionId: string; resources: SessionResourcesSnapshot };
    set((state) => upsertSessionEntry(state, sessionId, resources.subagents, resources));
  });
  piClient.subscribeStatus((status) => {
    if (status !== 'open') return;
    const runtimeKey = ensureRuntimeCurrent(set, get);
    if (runtimeKey !== getRuntimeKey()) return;
    const activeIds = Object.keys(get().bySession);
    for (const sessionId of activeIds) {
      void get().refresh(sessionId);
    }
  });
}

export const usePiSubagentsStore = create<PiSubagentsStoreState>((set, get) => ({
  runtimeKey: getRuntimeKey(),
  bySession: {},
  order: [],
  modalTarget: null,

  ensureLoaded: (sessionId) => {
    if (!sessionId) return;
    ensurePushSubscription(set, get);
    const runtimeKey = ensureRuntimeCurrent(set, get);
    const entry = get().bySession[sessionId];
    if (entry?.loaded) return;
    const key = `${runtimeKey}\u0000${sessionId}`;
    if (inFlight.has(key)) return;
    void get().refresh(sessionId);
  },

  refresh: async (sessionId) => {
    if (!sessionId) return;
    ensurePushSubscription(set, get);
    const runtimeKey = ensureRuntimeCurrent(set, get);
    const key = `${runtimeKey}\u0000${sessionId}`;
    const existing = inFlight.get(key);
    if (existing) {
      await existing;
      return;
    }
    const request = (async () => {
      set((state) => {
        const prev = state.bySession[sessionId];
        if (!prev) return state;
        return { bySession: { ...state.bySession, [sessionId]: { ...prev, loading: true, error: null } } };
      });
      try {
        const subagents = await piClient.listSubagents(sessionId);
        if (getRuntimeKey() !== runtimeKey) return;
        set((state) => upsertSessionEntry(state, sessionId, subagents, state.bySession[sessionId]?.resources ?? null));
      } catch (error) {
        if (getRuntimeKey() !== runtimeKey) return;
        set((state) => {
          const prev = state.bySession[sessionId];
          return {
            bySession: {
              ...state.bySession,
              [sessionId]: {
                subagents: prev?.subagents ?? EMPTY_SUBAGENTS,
                resources: prev?.resources ?? null,
                loaded: prev?.loaded ?? false,
                loading: false,
                error: error instanceof Error ? error.message : String(error),
              },
            },
            order: retainSessionOrder(state.order, sessionId),
          };
        });
      } finally {
        inFlight.delete(key);
      }
    })();
    inFlight.set(key, request);
    await request;
  },

  stop: async (sessionId, childSessionId, executionId) => {
    if (!sessionId || !childSessionId) return;
    try {
      await piClient.stopSubagent(sessionId, childSessionId, executionId);
    } finally {
      await get().refresh(sessionId);
    }
  },

  promote: async (sessionId, directory, childSessionId) => {
    const session = await hostApi.promoteSubagent(piClient, { sessionId, directory, childSessionId });
    await get().refresh(sessionId);
    return session;
  },

  openModal: (sessionId, childSessionId) => {
    if (!sessionId || !childSessionId) return;
    get().ensureLoaded(sessionId);
    set({ modalTarget: { sessionId, childSessionId } });
  },

  closeModal: () => {
    set({ modalTarget: null });
  },
}));

export const EMPTY_PI_SUBAGENTS = EMPTY_SUBAGENTS;
