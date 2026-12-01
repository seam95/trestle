import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { GitDiffResponse } from '@/lib/api/types';
import {
  getCommitFileDiff,
  getCommitFiles,
  getGitCommitDiff,
  getGitRangeDiff,
  getGitRangeFileVersions,
  getGitRangeFiles,
} from '@/lib/gitApi';
import { useI18n } from '@/lib/i18n';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { useGitStore } from '@/stores/useGitStore';

export type MobileComparisonSource =
  | { kind: 'branch'; baseRef: string; headRef: string }
  | { kind: 'commit'; hash: string };

export type MobileComparisonFile = {
  path: string;
  status: string;
  previousPath?: string;
  insertions: number;
  deletions: number;
};

type ComparisonFiles =
  | { key: string; status: 'loading' }
  | { key: string; status: 'ready'; files: MobileComparisonFile[]; revision: number; refreshing: boolean }
  | { key: string; status: 'error'; message: string };

export function useMobileGitComparison(
  directory: string | null,
  source: MobileComparisonSource | null,
  enabled = true,
  revision = '',
) {
  const { t } = useI18n();
  const runtimeKey = useGitStore((state) => state.runtimeKey);
  const key = directory && source ? JSON.stringify([runtimeKey, directory, source]) : null;
  const sourceRef = useRef({ key, source, enabled });
  sourceRef.current = { key, source, enabled };
  const [result, setResult] = useState<ComparisonFiles | null>(null);
  const generation = useRef(0);

  const read = useCallback(async () => {
    const { key: targetKey, source: target, enabled: active } = sourceRef.current;
    if (!active || !targetKey || targetKey !== key || !directory || !target) return;
    const request = ++generation.current;
    const runtime = getRuntimeKey();
    setResult((previous) => previous?.key === key && previous.status === 'ready' ? { ...previous, refreshing: true } : { key, status: 'loading' });
    try {
      let files: MobileComparisonFile[];
      if (target.kind === 'branch') {
        files = (await getGitRangeFiles(directory, { base: target.baseRef, head: target.headRef, includeWorkingTree: true }))
          .map((file) => ({ ...file, insertions: 0, deletions: 0 }));
      } else {
        files = (await getCommitFiles(directory, target.hash)).files
          .map((file) => ({
            path: file.path,
            status: file.changeType,
            previousPath: file.previousPath,
            insertions: file.insertions,
            deletions: file.deletions,
          }));
      }
      if (generation.current !== request || getRuntimeKey() !== runtime) return;
      setResult({ key, status: 'ready', files, revision: request, refreshing: false });
    } catch (error) {
      if (generation.current !== request || getRuntimeKey() !== runtime) return;
      setResult({ key, status: 'error', message: error instanceof Error ? error.message : t('diffView.state.failedToLoadDiff') });
    }
  }, [directory, key, t]);

  const refresh = read;

  useEffect(() => {
    void read();
    return () => {
      generation.current += 1;
    };
  }, [read, revision]);

  const current = result?.key === key ? result : null;
  const files = current?.status === 'ready' ? current.files : null;
  const filesByPath = useMemo(() => new Map((files ?? []).map((file) => [file.path, file])), [files]);

  const fetchDiff = useCallback(async (filePath: string, contextLines = 3): Promise<GitDiffResponse> => {
    const { key: targetKey, source: target, enabled: active } = sourceRef.current;
    const file = filesByPath.get(filePath);
    if (!directory || targetKey !== key || !target || !file || !active) throw new Error(t('diffView.state.failedToLoadDiff'));
    return target.kind === 'branch'
      ? getGitRangeDiff(directory, {
          base: target.baseRef,
          head: target.headRef,
          path: filePath,
          previousPath: file.previousPath,
          contextLines,
          includeWorkingTree: true,
        })
      : getGitCommitDiff(directory, { hash: target.hash, path: filePath, previousPath: file.previousPath, contextLines });
  }, [directory, filesByPath, key, t]);

  const fetchVersions = useCallback(async (filePath: string): Promise<{ original: string; modified: string }> => {
    const { key: targetKey, source: target, enabled: active } = sourceRef.current;
    const file = filesByPath.get(filePath);
    if (!directory || targetKey !== key || !target || !file || !active) throw new Error(t('diffView.state.failedToLoadDiff'));
    return target.kind === 'commit'
      ? getCommitFileDiff(directory, target.hash, filePath, true, file.previousPath)
      : getGitRangeFileVersions(directory, {
          base: target.baseRef,
          head: target.headRef,
          path: filePath,
          previousPath: file.previousPath,
          includeWorkingTree: true,
        });
  }, [directory, filesByPath, key, t]);

  return {
    key,
    revision: current?.status === 'ready' ? current.revision : 0,
    files,
    loading: Boolean(enabled && key && (!current || current.status === 'loading' || (current.status === 'ready' && current.refreshing))),
    error: current?.status === 'error' ? current.message : null,
    refresh,
    fetchDiff,
    fetchVersions,
  };
}
