import React from 'react';
import type { SessionResourcesSnapshot, TranscriptMessage, WireSubagentSummary } from '@pialo/contracts';

import { piClient } from '@/lib/pi/client';
import { EMPTY_PI_SUBAGENTS, usePiSubagentsStore } from '@/stores/usePiSubagentsStore';

export interface PiSubagentsController {
  subagents: WireSubagentSummary[];
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  retry: () => Promise<void>;
  transcript: (childSessionId: string) => Promise<{ summary: WireSubagentSummary; messages: TranscriptMessage[] }>;
  stop: (childSessionId: string, executionId?: string) => Promise<void>;
  resources: SessionResourcesSnapshot | null;
}

export function usePiSubagents(sessionId: string | null): PiSubagentsController {
  const entry = usePiSubagentsStore((state) => (sessionId ? state.bySession[sessionId] : undefined));
  const ensureLoaded = usePiSubagentsStore((state) => state.ensureLoaded);
  const refreshSession = usePiSubagentsStore((state) => state.refresh);
  const stopSession = usePiSubagentsStore((state) => state.stop);

  React.useEffect(() => {
    if (sessionId) ensureLoaded(sessionId);
  }, [ensureLoaded, sessionId]);

  const refresh = React.useCallback(async () => {
    if (!sessionId) return;
    await refreshSession(sessionId);
  }, [refreshSession, sessionId]);

  const transcript = React.useCallback(async (childSessionId: string) => {
    if (!sessionId) throw new Error('A session is required to read a subagent transcript.');
    return piClient.subagentTranscript(sessionId, childSessionId);
  }, [sessionId]);

  const stop = React.useCallback(async (childSessionId: string, executionId?: string) => {
    if (!sessionId) return;
    await stopSession(sessionId, childSessionId, executionId);
  }, [sessionId, stopSession]);

  return {
    subagents: entry?.subagents ?? EMPTY_PI_SUBAGENTS,
    loading: entry?.loading ?? false,
    error: entry?.error ?? null,
    refresh,
    retry: refresh,
    transcript,
    stop,
    resources: entry?.resources ?? null,
  };
}

export function usePiSubagentSummary(
  sessionId: string | null,
  childSessionId: string | undefined,
): WireSubagentSummary | undefined {
  const summary = usePiSubagentsStore((state) => {
    if (!sessionId || !childSessionId) return undefined;
    return state.bySession[sessionId]?.subagents.find((item) => item.childSessionId === childSessionId);
  });
  const ensureLoaded = usePiSubagentsStore((state) => state.ensureLoaded);

  React.useEffect(() => {
    if (sessionId && childSessionId) ensureLoaded(sessionId);
  }, [childSessionId, ensureLoaded, sessionId]);

  return summary;
}
