import React from 'react';
import { WS_METHODS } from '@pialo/contracts';
import { piClient } from '@/lib/pi/client';
import type { Session } from '@/lib/pi/model';
import { captureRuntimeInstance } from '@/lib/runtime-switch';
import { useConfigStore } from '@/stores/useConfigStore';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useSession } from '@/sync/sync-context';

export interface PendingSubsessionTaskController {
  task: string | null;
  briefOwed: boolean;
  sending: boolean;
  error: string | null;
  send: () => Promise<void>;
}

export function usePendingSubsessionTask(input: {
  sessionId: string | null;
  directory: string | undefined;
  messageCount: number;
  sessionIsWorking: boolean;
  promptReadOnly: boolean;
}): PendingSubsessionTaskController {
  const { sessionId, directory, messageCount, sessionIsWorking, promptReadOnly } = input;
  const syncSession = useSession(sessionId, directory);
  const globalSession = useGlobalSessionsStore(
    React.useCallback((state) => (sessionId ? state.entityById.get(sessionId) : undefined), [sessionId]),
  );
  const session: Session | undefined = syncSession ?? globalSession;
  const knownPendingTask = syncSession?.pendingTask ?? globalSession?.pendingTask ?? null;
  const knownBriefOwed = syncSession?.briefOwed === true || globalSession?.briefOwed === true;
  const [fetched, setFetched] = React.useState<{ sessionId: string; task: string | null; briefOwed: boolean } | null>(null);
  const [sentFor, setSentFor] = React.useState<string | null>(null);
  const [sending, setSending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const eligible = Boolean(
    sessionId
    && !promptReadOnly
    && !sessionIsWorking
    && messageCount === 0
    && (session?.kind === 'subsession' || knownPendingTask !== null || knownBriefOwed),
  );

  React.useEffect(() => {
    setError(null);
    if (!eligible || !sessionId || knownPendingTask !== null || knownBriefOwed || sentFor === sessionId) return;
    let active = true;
    const isCurrent = captureRuntimeInstance();
    void piClient.getSession(sessionId, directory).then((latest) => {
      if (!active || !isCurrent()) return;
      if (latest.pendingTask || latest.briefOwed) {
        setFetched({
          sessionId,
          task: latest.pendingTask ?? null,
          briefOwed: latest.briefOwed === true,
        });
      }
    }).catch(() => undefined);
    return () => { active = false; };
  }, [directory, eligible, knownBriefOwed, knownPendingTask, sentFor, sessionId]);

  const task = eligible && sessionId && sentFor !== sessionId
    ? (knownPendingTask ?? (fetched?.sessionId === sessionId ? fetched.task : null))
    : null;

  const send = React.useCallback(async (): Promise<void> => {
    if (!sessionId || !task || sending) return;
    setSending(true);
    setError(null);
    try {
      const model = session?.model;
      const config = useConfigStore.getState();
      const providerID = model?.providerID || config.currentProviderId;
      const modelID = model?.id || config.currentModelId;
      const variant = model?.variant ?? config.currentVariant ?? null;
      if (providerID && modelID) {
        await useSessionUIStore.getState().sendMessage(
          task,
          providerID,
          modelID,
          undefined,
          undefined,
          variant,
          'normal',
          { sessionId, directory: directory ?? session?.directory, userInitiated: true },
        );
      } else {
        await piClient.connection().request(WS_METHODS.sessionPrompt, {
          sessionId,
          text: task,
        });
      }
      setSentFor(sessionId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSending(false);
    }
  }, [directory, sending, session, sessionId, task]);

  const briefOwed = Boolean(
    task === null
    && eligible
    && (knownBriefOwed || (fetched?.sessionId === sessionId && fetched.briefOwed)),
  );

  return { task, briefOwed, sending, error, send };
}
