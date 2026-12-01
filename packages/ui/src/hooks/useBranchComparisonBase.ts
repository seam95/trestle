import { useEffect, useMemo, useState } from 'react';
import { resolveBranchComparisonBase, type BranchComparisonBaseSource } from '@/components/views/git/baseBranch';
import type { GitBranch } from '@/lib/api/types';
import { getBranchBase } from '@/lib/gitApi';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { gitBaseBranchEntryKey, useGitBaseBranchStore } from '@/stores/useGitBaseBranchStore';
import { useGitStore } from '@/stores/useGitStore';

export interface BranchComparisonRepository {
  branches: GitBranch | null;
  remoteNames: ReadonlySet<string>;
  primaryRemote: string | null | undefined;
}

export function useBranchComparisonBase(
  directory: string | null,
  branch: string | null,
  enabled: boolean,
  repository: BranchComparisonRepository,
) {
  const { branches, remoteNames, primaryRemote } = repository;
  const runtimeKey = useGitStore((state) => state.runtimeKey);
  const statusFetchedAt = useGitStore((state) => enabled && directory
    ? state.directories.get(directory)?.lastStatusFetch ?? 0
    : 0);
  const key = JSON.stringify([runtimeKey, directory, branch]);
  const overrideKey = directory && branch ? gitBaseBranchEntryKey(directory, branch) : null;
  const override = useGitBaseBranchStore((state) => overrideKey ? state.overrides[overrideKey] ?? null : null);
  const [detected, setDetected] = useState<{ key: string; base: string | null } | null>(null);

  useEffect(() => {
    if (!enabled || !directory || !branch) return;
    let cancelled = false;
    const requestRuntime = getRuntimeKey();
    getBranchBase(directory, branch)
      .then(({ base }) => {
        if (cancelled || getRuntimeKey() !== requestRuntime) return;
        setDetected((previous) => previous?.key === key && previous.base === base ? previous : { key, base });
      })
      .catch(() => {
        if (cancelled || getRuntimeKey() !== requestRuntime) return;
        setDetected((previous) => previous?.key === key ? previous : { key, base: null });
      });
    return () => { cancelled = true; };
  }, [branch, directory, enabled, key, statusFetchedAt]);

  const detectedSettled = detected?.key === key;
  const createdFrom = detectedSettled ? detected.base : null;
  const resolution = useMemo(() => {
    if (!branch || !branches) return null;
    const all = branches.all ?? [];
    return resolveBranchComparisonBase({
      chosen: override,
      createdFrom,
      defaultBranch: detectedSettled && primaryRemote ? branches.defaultBranches?.[primaryRemote] ?? null : null,
    }, {
      localBranches: all.filter((name) => !name.startsWith('remotes/')),
      remoteBranches: all.filter((name) => name.startsWith('remotes/')).map((name) => name.slice('remotes/'.length)),
      remoteNames,
      primaryRemote,
      headBranch: branch,
    });
  }, [branch, branches, createdFrom, detectedSettled, override, primaryRemote, remoteNames]);

  const source: BranchComparisonBaseSource | null = resolution?.source ?? null;
  return {
    base: resolution?.ref ?? null,
    source,
    resolved: Boolean(resolution) || (detectedSettled && branches !== null),
    revision: JSON.stringify([runtimeKey, statusFetchedAt]),
  };
}
