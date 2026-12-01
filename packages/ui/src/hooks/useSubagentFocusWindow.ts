import * as React from 'react';

import type { SubagentTargetWindow } from '@pialo/contracts';

import { piClient } from '@/lib/pi/client';
import { peekSubagentFocus, settleSubagentFocus, subscribeSubagentFocus, type SubagentFocusRequest } from '@/lib/router/subagentFocus';

export interface SubagentFocusWindowState {
  request: SubagentFocusRequest | null;
  target: SubagentTargetWindow | null;
  error: boolean;
  retry: () => void;
}

export function useSubagentFocusWindow(
  sessionId: string | null,
  directory: string | null,
  childSessionId?: string | null,
): SubagentFocusWindowState {
  const [request, setRequest] = React.useState(() => peekSubagentFocus());
  const [target, setTarget] = React.useState<SubagentTargetWindow | null>(null);
  const [error, setError] = React.useState(false);
  const [retryNonce, setRetryNonce] = React.useState(0);

  React.useEffect(() => {
    const update = () => {
      const next = peekSubagentFocus();
      if (next) setRequest(next);
    };
    update();
    return subscribeSubagentFocus(update);
  }, []);

  React.useEffect(() => {
    if (!request || !sessionId || request.ownerSessionId !== sessionId) return;
    if (childSessionId && request.childSessionId !== childSessionId) return;
    let cancelled = false;
    setError(false);
    setTarget(null);
    piClient.readSubagentTarget({
      ownerSessionId: request.ownerSessionId,
      ownerDirectory: request.ownerDirectory || directory || '',
      childSessionId: request.childSessionId,
      entryId: request.entryId,
    }).then((result) => {
      if (cancelled) return;
      setTarget(result);
      settleSubagentFocus(request);
    }).catch(() => {
      if (cancelled) return;
      setError(true);
    });
    return () => { cancelled = true; };
  }, [childSessionId, directory, request, retryNonce, sessionId]);

  const retry = React.useCallback(() => {
    setError(false);
    setRetryNonce((value) => value + 1);
  }, []);

  const matches = request && request.ownerSessionId === sessionId
    && (!childSessionId || request.childSessionId === childSessionId);

  return {
    request: matches ? request : null,
    target: matches ? target : null,
    error: matches ? error : false,
    retry,
  };
}
