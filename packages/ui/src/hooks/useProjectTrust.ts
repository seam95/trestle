import React from 'react';
import type { PiResourceTrust, ProjectTrustSummary } from '@pialo/contracts';

import { piClient } from '@/lib/pi/client';

export interface ProjectTrustController {
  summary: ProjectTrustSummary | null;
  loading: boolean;
  busy: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  setPiResourceTrust: (trust: PiResourceTrust) => Promise<void>;
  setAliasSkillTrust: (trusted: boolean) => Promise<void>;
  acknowledgeSkills: (names: string[]) => Promise<void>;
  deferReview: () => Promise<void>;
}

const messageOf = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

export function useProjectTrust(directory: string | null): ProjectTrustController {
  const [summary, setSummary] = React.useState<ProjectTrustSummary | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const requestSeq = React.useRef(0);

  const refresh = React.useCallback(async () => {
    const seq = ++requestSeq.current;
    setBusy(false);
    if (!directory) {
      setSummary(null);
      setLoading(false);
      setError(null);
      return;
    }
    setLoading(true);
    try {
      const next = await piClient.projectTrustSummary(directory);
      if (seq !== requestSeq.current) return;
      setSummary(next);
      setError(null);
    } catch (cause) {
      if (seq !== requestSeq.current) return;
      setError(messageOf(cause));
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, [directory]);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  const mutate = React.useCallback(async (
    action: (target: string) => Promise<ProjectTrustSummary>,
  ): Promise<void> => {
    if (!directory) return;
    const seq = ++requestSeq.current;
    setBusy(true);
    try {
      const next = await action(directory);
      if (seq !== requestSeq.current) return;
      setSummary(next);
      setError(null);
    } catch (cause) {
      if (seq !== requestSeq.current) return;
      setError(messageOf(cause));
    } finally {
      if (seq === requestSeq.current) setBusy(false);
    }
  }, [directory]);

  const setPiResourceTrust = React.useCallback(
    (trust: PiResourceTrust) => mutate((target) => piClient.setPiResourceTrust(target, trust)),
    [mutate],
  );

  const setAliasSkillTrust = React.useCallback(
    (trusted: boolean) => mutate((target) => piClient.setAliasSkillTrust(target, trusted)),
    [mutate],
  );

  const acknowledgeSkills = React.useCallback(
    (names: string[]) => mutate((target) => piClient.acknowledgeAliasSkills(target, names)),
    [mutate],
  );

  const deferReview = React.useCallback(
    () => mutate((target) => piClient.deferTrustReview(target)),
    [mutate],
  );

  return {
    summary,
    loading,
    busy,
    error,
    refresh,
    setPiResourceTrust,
    setAliasSkillTrust,
    acknowledgeSkills,
    deferReview,
  };
}
