import { z } from 'zod';
import { runtimeFetch } from './runtime-fetch';
import type { InitFailure } from '@/stores/useConfigStore';

const healthSchema = z.object({
  piHostReady: z.boolean().optional(),
  status: z.string().optional(),
});

export type StartupDiagnostics = {
  error: string | null;
};

export const fetchStartupDiagnostics = async (
  signal: AbortSignal,
  request: typeof runtimeFetch = runtimeFetch,
): Promise<StartupDiagnostics | null> => {
  const response = await request('/health', {
    signal,
    headers: { Accept: 'application/json' },
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(`Startup diagnostics request failed (${response.status})`);
  const health = healthSchema.parse(await response.json());

  if (health.piHostReady !== false) return null;

  return {
    error: health.status && health.status !== 'ok' ? health.status : null,
  };
};

type InitRecoveryDescriptionKey =
  | 'startup.initRecovery.hostUnavailable'
  | 'startup.initRecovery.serverUnreachable'
  | 'startup.initRecovery.unexpected';

export const getInitRecoveryDescriptionKey = (
  diagnostics: StartupDiagnostics | null,
  failure: InitFailure | null,
): InitRecoveryDescriptionKey => {
  if (diagnostics) return 'startup.initRecovery.hostUnavailable';
  switch (failure?.step) {
    case 'serverUnreachable': return 'startup.initRecovery.serverUnreachable';
    case 'hostUnavailable': return 'startup.initRecovery.hostUnavailable';
    default: return 'startup.initRecovery.unexpected';
  }
};
