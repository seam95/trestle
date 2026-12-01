import React from 'react';
import { usePiSubagents } from '@/hooks/usePiSubagents';
import { buildSubagentList, type SubagentList } from '@/lib/chat/subagentList';
import { useSessionsWithListedChildren } from '@/components/chat/work-status/useSubagentCostRollup';

export const useSubagentList = (sessionId: string | null) => {
  const pi = usePiSubagents(sessionId);
  const sessions = useSessionsWithListedChildren(sessionId);
  const childSessions = React.useMemo(
    () => (sessionId ? sessions.filter((session) => session.parentID === sessionId) : []),
    [sessionId, sessions],
  );

  const list: SubagentList = React.useMemo(
    () => buildSubagentList({
      parentSessionId: sessionId,
      piSubagents: pi.subagents,
      childSessions,
    }),
    [childSessions, pi.subagents, sessionId],
  );

  return {
    ...list,
    loading: pi.loading,
    error: pi.error,
    retry: pi.retry,
    stop: pi.stop,
    transcript: pi.transcript,
    resources: pi.resources,
  };
};
