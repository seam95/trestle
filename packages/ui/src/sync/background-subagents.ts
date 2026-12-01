import { create } from 'zustand';
import type { SessionResourcesSnapshot, WireSubagentSummary } from '@pialo/contracts';

type BackgroundSubagentsState = {
  sessionIds: ReadonlySet<string>;
};

const EMPTY_SESSION_IDS: ReadonlySet<string> = new Set();

export const useBackgroundSubagentsStore = create<BackgroundSubagentsState>()(() => ({
  sessionIds: EMPTY_SESSION_IDS,
}));

const forgottenSessions = new Set<string>();

const isActiveSubagent = (subagent: WireSubagentSummary): boolean => (
  subagent.status === 'running' || subagent.status === 'queued'
);

const setSessionActive = (sessionId: string, active: boolean): void => {
  const { sessionIds } = useBackgroundSubagentsStore.getState();
  const has = sessionIds.has(sessionId);
  if (has === active) return;
  const next = new Set(sessionIds);
  if (active) next.add(sessionId);
  else next.delete(sessionId);
  useBackgroundSubagentsStore.setState({ sessionIds: next.size === 0 ? EMPTY_SESSION_IDS : next });
};

export const hasRunningSubagent = (sessionId: string): boolean => (
  useBackgroundSubagentsStore.getState().sessionIds.has(sessionId)
);

export const applyBackgroundSubagentResources = (
  sessionId: string,
  resources: SessionResourcesSnapshot,
): void => {
  if (forgottenSessions.has(sessionId)) return;
  setSessionActive(sessionId, resources.subagents.some(isActiveSubagent));
};

export const clearBackgroundSubagents = (sessionId: string): void => {
  setSessionActive(sessionId, false);
};

export const forgetSessionBackgroundSubagents = (sessionId: string): void => {
  forgottenSessions.add(sessionId);
  setSessionActive(sessionId, false);
};

export const resetBackgroundSubagents = (): void => {
  forgottenSessions.clear();
  if (useBackgroundSubagentsStore.getState().sessionIds.size === 0) return;
  useBackgroundSubagentsStore.setState({ sessionIds: EMPTY_SESSION_IDS });
};
