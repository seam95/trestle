import React from 'react';

import { useChatColumnActions } from '@/components/chat/chatColumnSession';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { openSubagentSessionTab } from '@/components/chat/subagents/panel';
import { useUIStore } from '@/stores/useUIStore';

export type OpenSessionView = {
  sessionId: string;
  directory: string | undefined;
  label: string;
  readOnly: boolean;
  isMobile: boolean;
};

export const useOpenSessionInView = (): ((view: OpenSessionView) => void) => {
  const setCurrentSession = useSessionUIStore((state) => state.setCurrentSession);
  const column = useChatColumnActions();
  const openContextPanelTab = useUIStore((state) => state.openContextPanelTab);

  return React.useCallback(({ sessionId, directory, label, readOnly, isMobile }: OpenSessionView) => {
    if (!directory) return;
    if (column.pinned) {
      column.openSession(sessionId, directory);
      return;
    }
    if (isMobile) {
      setCurrentSession(sessionId, directory);
      return;
    }
    const parentSessionId = readOnly
      ? useGlobalSessionsStore.getState().entityById.get(sessionId)?.parentID ?? null
      : null;
    if (parentSessionId) {
      openSubagentSessionTab(directory, {
        parentSessionId,
        childSessionId: sessionId,
        directory,
        label,
      });
      return;
    }
    openContextPanelTab(directory, { mode: 'chat', dedupeKey: `session:${sessionId}`, label, readOnly });
  }, [column, openContextPanelTab, setCurrentSession]);
};
