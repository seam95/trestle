import React from 'react';

import { useSessionUIStore } from '@/sync/session-ui-store';
import { useUIStore } from '@/stores/useUIStore';
import { openSubagentSessionTab } from '@/components/chat/subagents/panel';
import { useLeaveWorkStatus } from './leaveWorkStatus';

export const useOpenChildSession = (
  directory: string | null,
  parentSessionId: string | null,
): ((childId: string, label: string, childDirectory?: string) => void) => {
  const isMobile = useUIStore((state) => state.isMobile);
  const openContextPanelTab = useUIStore((state) => state.openContextPanelTab);
  const setCurrentSession = useSessionUIStore((state) => state.setCurrentSession);
  const leaveWorkStatus = useLeaveWorkStatus();

  return React.useCallback((childId: string, label: string, childDirectory?: string) => {
    if (!directory) return;
    if (isMobile) {
      setCurrentSession(childId, childDirectory || directory);
      leaveWorkStatus?.();
      return;
    }
    if (parentSessionId) {
      openSubagentSessionTab(directory, {
        parentSessionId,
        childSessionId: childId,
        directory: childDirectory,
        label,
      });
      return;
    }
    openContextPanelTab(directory, {
      mode: 'chat',
      dedupeKey: `session:${childId}`,
      label,
      readOnly: true,
      targetDirectory: childDirectory && childDirectory !== directory ? childDirectory : null,
    });
  }, [directory, isMobile, leaveWorkStatus, openContextPanelTab, parentSessionId, setCurrentSession]);
};
