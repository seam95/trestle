import type { PiHost } from '../pi/server-wiring.js';

export const createSessionDirectoryReader = (getHost: () => PiHost | null) => async (sessionID: string, directory?: string): Promise<string | null> => {
  const host = getHost();
  if (!host) throw new Error('Pi host is not available');
  return host.sessionManager.directoryOf(sessionID, directory);
};
