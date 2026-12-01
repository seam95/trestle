import React from 'react';
import type { WireBackgroundCommand } from '@pialo/contracts';
import { piClient } from '@/lib/pi/client';

const POLL_INTERVAL_MS = 1_000;
const MAX_POLL_INTERVAL_MS = 4_000;

export type BackgroundCommandSnapshot = {
  command: WireBackgroundCommand;
  output: string;
};

export type BackgroundCommandOutputState = {
  output: string;
  command: WireBackgroundCommand | undefined;
  settled: boolean;
};

export type BackgroundCommandPollScheduler = {
  setTimeout: (callback: () => void, delay: number) => number;
  clearTimeout: (timeoutId: number) => void;
};

const defaultScheduler: BackgroundCommandPollScheduler = {
  setTimeout: globalThis.setTimeout.bind(globalThis),
  clearTimeout: globalThis.clearTimeout.bind(globalThis),
};

export const useBackgroundCommandOutput = (
  sessionId: string,
  commandId: string,
  enabled: boolean,
  scheduler: BackgroundCommandPollScheduler = defaultScheduler,
): BackgroundCommandOutputState => {
  const [snapshot, setSnapshot] = React.useState<BackgroundCommandSnapshot | undefined>();
  const scheduleTimeout = scheduler.setTimeout;
  const clearScheduledTimeout = scheduler.clearTimeout;

  React.useEffect(() => {
    if (!enabled) {
      setSnapshot(undefined);
      return;
    }
    let cancelled = false;
    let timer: number | undefined;
    let delay = POLL_INTERVAL_MS;
    const read = async () => {
      try {
        const page = await piClient.backgroundCommandOutput(sessionId, commandId);
        if (cancelled) return;
        setSnapshot(page);
        if (page.command.status !== 'running') return;
        delay = POLL_INTERVAL_MS;
      } catch (error) {
        if (cancelled) return;
        if (piClient.errorCodeOf(error) === 'SESSION_NOT_FOUND') return;
        delay = Math.min(delay * 2, MAX_POLL_INTERVAL_MS);
      }
      if (!cancelled) timer = scheduleTimeout(read, delay);
    };
    void read();
    return () => {
      cancelled = true;
      if (timer !== undefined) clearScheduledTimeout(timer);
    };
  }, [clearScheduledTimeout, commandId, enabled, scheduleTimeout, sessionId]);

  return {
    output: snapshot?.output ?? '',
    command: snapshot?.command,
    settled: snapshot !== undefined && snapshot.command.status !== 'running',
  };
};
