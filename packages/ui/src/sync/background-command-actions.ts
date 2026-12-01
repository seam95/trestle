import { create } from 'zustand';
import { piClient } from '@/lib/pi/client';
import { runBackgroundNetworkTask } from '@/lib/background-network';
import { refreshSessionBackgroundCommands } from '@/sync/background-shells';

type StoppingState = {
  ids: ReadonlySet<string>;
};

const useStoppingStore = create<StoppingState>(() => ({ ids: new Set() }));

const requests = new Map<string, Promise<boolean>>();

const requestKey = (sessionId: string, commandId: string): string => `${sessionId}\u0000${commandId}`;

const markStopping = (commandId: string, stopping: boolean): void => {
  useStoppingStore.setState((state) => {
    const ids = new Set(state.ids);
    if (stopping) ids.add(commandId);
    else ids.delete(commandId);
    return { ids };
  });
};

const rereadSessionResources = (sessionId: string): Promise<void> => (
  refreshSessionBackgroundCommands(sessionId, (target) => piClient.sessionResources(target))
);

export const stopBackgroundCommand = (sessionId: string, commandId: string): Promise<boolean> => {
  const key = requestKey(sessionId, commandId);
  const inFlight = requests.get(key);
  if (inFlight) return inFlight;
  const request = (async () => {
    markStopping(commandId, true);
    try {
      const stopped = await runBackgroundNetworkTask(() => piClient.stopBackgroundCommand(sessionId, commandId));
      if (stopped === undefined) return false;
      await rereadSessionResources(sessionId).catch(() => undefined);
      return stopped;
    } catch (error) {
      const code = piClient.errorCodeOf(error);
      if (code === 'HOST_CHANGED' || code === 'DISCONNECTED') return false;
      throw error;
    } finally {
      markStopping(commandId, false);
      requests.delete(key);
    }
  })();
  requests.set(key, request);
  return request;
};

export const stopBackgroundCommands = async (
  commands: readonly { sessionId: string; commandId: string }[],
): Promise<void> => {
  const results = await Promise.allSettled(
    commands.map((command) => stopBackgroundCommand(command.sessionId, command.commandId)),
  );
  if (results.some((result) => result.status === 'rejected')) throw new Error('A background command did not stop.');
};

export const useBackgroundCommandStopping = (commandId: string): boolean => (
  useStoppingStore((state) => state.ids.has(commandId))
);

export const useBackgroundCommandStoppingIds = (): ReadonlySet<string> => (
  useStoppingStore((state) => state.ids)
);

export const resetBackgroundCommandStopping = (): void => {
  requests.clear();
  useStoppingStore.setState({ ids: new Set() });
};
