import React from 'react';
import { create } from 'zustand';

import {
  fetchSessionKnowledgeSummary,
  setSessionProjectContextPin,
  type SessionProjectContextPins,
} from '@/lib/sessionKnowledgeApi';
import { captureRuntimeInstance, getRuntimeInstanceGeneration, getRuntimeKey, subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';
import { useSessionUIStore } from '@/sync/session-ui-store';

const NO_PINS: SessionProjectContextPins = { notes: [], plans: [] };

type SessionPinsEntry = { pins: SessionProjectContextPins; revision: number };

const usePinsStore = create<{ bySession: Record<string, SessionPinsEntry> }>(() => ({ bySession: {} }));
const pendingWrites = new Map<string, Promise<boolean>>();
subscribeRuntimeEndpointChanged((detail) => {
  if (detail && detail.runtimeKey !== detail.previousRuntimeKey) usePinsStore.setState({ bySession: {} });
});

const revisionOf = (key: string): number => usePinsStore.getState().bySession[key]?.revision ?? 0;
const writePins = (key: string, pins: SessionProjectContextPins, revision: number) => {
  usePinsStore.setState((state) => ({ bySession: { ...state.bySession, [key]: { pins, revision } } }));
};

export const useSessionKnowledgePins = () => {
  const currentSessionId = useSessionUIStore((state) => state.currentSessionId);
  const currentSessionDirectory = useSessionUIStore((state) => state.currentSessionDirectory);
  const draftOpen = useSessionUIStore((state) => state.newSessionDraft.open);
  const draftPins = useSessionUIStore((state) => state.newSessionDraft.projectContextPins);
  const setDraftProjectContextPin = useSessionUIStore((state) => state.setDraftProjectContextPin);
  const generation = React.useSyncExternalStore(subscribeRuntimeEndpointChanged, getRuntimeInstanceGeneration, getRuntimeInstanceGeneration);
  const key = `${generation}\0${getRuntimeKey()}\0${currentSessionDirectory ?? ''}\0${currentSessionId ?? ''}`;

  React.useEffect(() => {
    if (draftOpen || pendingWrites.has(key)) return;
    const isCurrent = captureRuntimeInstance();
    let cancelled = false;
    const startedAt = revisionOf(key);
    void fetchSessionKnowledgeSummary(currentSessionDirectory, currentSessionId).then((summary) => {
      if (!summary || cancelled || !isCurrent() || pendingWrites.has(key) || revisionOf(key) !== startedAt) return;
      writePins(key, { notes: summary.notes.map((note) => note.id), plans: summary.plans.map((plan) => plan.id) }, startedAt);
    });
    return () => { cancelled = true; };
  }, [currentSessionDirectory, currentSessionId, draftOpen, key]);

  const storedPins = usePinsStore((state) => state.bySession[key]?.pins ?? NO_PINS);
  const pins = draftOpen ? draftPins ?? NO_PINS : storedPins;

  const togglePin = React.useCallback(async (kind: 'note' | 'plan', id: string, pinned: boolean) => {
    if (draftOpen) {
      setDraftProjectContextPin(kind, id, pinned);
      return true;
    }
    if (!currentSessionId || !currentSessionDirectory) return false;
    const isCurrent = captureRuntimeInstance();
    const previous = pendingWrites.get(key);
    const send = async () => {
      if (!isCurrent()) return false;
      const next = await setSessionProjectContextPin(currentSessionDirectory, currentSessionId, kind, id, pinned);
      if (!next || !isCurrent()) return false;
      writePins(key, next, revisionOf(key) + 1);
      return true;
    };
    const write = (previous ? previous.then(send) : send()).finally(() => {
      if (pendingWrites.get(key) === write) pendingWrites.delete(key);
    });
    pendingWrites.set(key, write);
    return write;
  }, [currentSessionDirectory, currentSessionId, draftOpen, key, setDraftProjectContextPin]);

  const pinnedNoteIds = React.useMemo(() => new Set(pins.notes), [pins.notes]);
  const pinnedPlanIds = React.useMemo(() => new Set(pins.plans), [pins.plans]);
  return { pinnedNoteIds, pinnedPlanIds, togglePin };
};
