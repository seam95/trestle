import React from 'react';

import { parsePiSubagentTabDedupeKey } from '@/components/chat/subagents/panel';
import { Icon } from '@/components/icon/Icon';
import { SessionActivityIndicator } from '@/components/session/SessionActivityIndicator';
import { usePiSubagentsStore } from '@/stores/usePiSubagentsStore';
import { useSessionTurnActivity } from '@/sync/global-session-status';

export const ChatTabIcon: React.FC<{ sessionId: string }> = ({ sessionId }) => {
  const activity = useSessionTurnActivity(sessionId);
  return activity
    ? <SessionActivityIndicator state={activity} className="h-3.5 w-3.5" />
    : <Icon name="chat-4" className="h-3.5 w-3.5" />;
};

export const PiSubagentTabIcon: React.FC<{ dedupeKey: string }> = ({ dedupeKey }) => {
  const status = usePiSubagentsStore((state) => {
    const ref = parsePiSubagentTabDedupeKey(dedupeKey);
    if (!ref) return undefined;
    return state.bySession[ref.sessionId]?.subagents.find((item) => item.childSessionId === ref.childSessionId)?.status;
  });

  if (status === 'running' || status === 'queued') {
    return <SessionActivityIndicator state="subagent" className="h-3.5 w-3.5" />;
  }
  if (status === 'completed') {
    return <Icon name="checkbox-circle" className="h-3.5 w-3.5 text-status-success" />;
  }
  if (status === 'failed') {
    return <Icon name="close-circle" className="h-3.5 w-3.5 text-status-error" />;
  }
  return <Icon name="ai-agent" className="h-3.5 w-3.5" />;
};
