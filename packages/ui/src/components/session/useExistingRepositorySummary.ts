import React from 'react';
import type { GitAPI, GitIdentitySummary } from '@/lib/api/types';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { remoteTraits } from '@/lib/gitIdentity';

export type ExistingRepositoryRemote = {
  name: string;
  fetchUrl: string;
  pushUrl: string;
  host: string | null;
  https: boolean;
  ssh: boolean;
};

export type ExistingRepositorySummary = {
  directory: string;
  remotes: ExistingRepositoryRemote[];
  primaryRemote: ExistingRepositoryRemote | null;
  author: GitIdentitySummary | null;
  authorIsLocal: boolean;
};

type ExistingRepositoryGit = Pick<GitAPI, 'getRemotes' | 'getCurrentGitIdentity' | 'hasLocalIdentity'>;

const choosePrimaryRemote = (remotes: ExistingRepositoryRemote[]): ExistingRepositoryRemote | null =>
  remotes.find((remote) => remote.name === 'origin') ?? (remotes.length === 1 ? remotes[0] : null);

const PROBE_DELAY_MS = 250;

export const useExistingRepositorySummary = (
  directory: string,
  git: ExistingRepositoryGit,
  enabled: boolean,
): ExistingRepositorySummary | null => {
  const [summary, setSummary] = React.useState<ExistingRepositorySummary | null>(null);

  React.useEffect(() => {
    if (!enabled || !directory) {
      setSummary(null);
      return;
    }
    const runtimeKey = getRuntimeKey();
    let cancelled = false;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const remoteList = await git.getRemotes(directory);
          const remotes: ExistingRepositoryRemote[] = remoteList.map((remote) => {
            const fetchTraits = remoteTraits(remote.fetchUrl);
            const pushTraits = remoteTraits(remote.pushUrl || remote.fetchUrl);
            return {
              name: remote.name,
              fetchUrl: remote.fetchUrl,
              pushUrl: remote.pushUrl,
              host: fetchTraits.host,
              https: fetchTraits.https && pushTraits.https,
              ssh: fetchTraits.ssh && pushTraits.ssh,
            };
          });
          const [author, authorIsLocal] = await Promise.all([
            git.getCurrentGitIdentity ? git.getCurrentGitIdentity(directory).catch(() => null) : Promise.resolve(null),
            git.hasLocalIdentity?.(directory).catch(() => false) ?? Promise.resolve(false),
          ]);
          if (cancelled || runtimeKey !== getRuntimeKey()) return;
          setSummary({
            directory,
            remotes,
            primaryRemote: choosePrimaryRemote(remotes),
            author: author?.userName || author?.userEmail ? author : null,
            authorIsLocal: authorIsLocal === true,
          });
        } catch {
          if (!cancelled) setSummary(null);
        }
      })();
    }, PROBE_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [directory, enabled, git]);

  return summary && summary.directory === directory ? summary : null;
};
