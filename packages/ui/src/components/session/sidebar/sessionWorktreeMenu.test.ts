import { describe, expect, test } from 'bun:test';
import type { WorktreeMetadata } from '@/types/worktree';
import {
  commitDiscoveredRawWorktreesByProject,
  markRawWorktreesByProjectMutation,
} from './sessionWorktreeMenu';

const rawScope = (runtimeKey: string | null, entries: Array<[string, WorktreeMetadata[]]>) => ({
  current: {
    runtimeKey,
    revision: 0,
    worktreesByProject: new Map<string, WorktreeMetadata[]>(entries),
  },
});

const worktree = (overrides: Partial<WorktreeMetadata> = {}): WorktreeMetadata => ({
  path: '/repo-feature',
  projectDirectory: '/repo',
  branch: 'feature',
  label: 'feature',
  name: 'feature',
  worktreeStatus: 'ready',
  worktreeSource: 'existing',
  ...overrides,
});

describe('commitDiscoveredRawWorktreesByProject', () => {
  test('rejects an older aggregate commit after a newer targeted mutation and requests one bounded rediscovery', () => {
    const rawRef = rawScope('runtime-1', [
      ['/repo', [worktree({ path: '/repo-old', projectDirectory: '/repo', branch: 'old', label: 'old' })]],
    ]);
    const reruns: string[] = [];
    const published: Array<unknown> = [];
    const capturedRevision = rawRef.current.revision;

    markRawWorktreesByProjectMutation(rawRef, 'runtime-1');

    const committed = commitDiscoveredRawWorktreesByProject({
      rawWorktreesByProjectRef: rawRef,
      runtimeKey: 'runtime-1',
      capturedRevision,
      nextRawWorktreesByProject: new Map([
        ['/repo', [worktree({ path: '/repo-stale', projectDirectory: '/repo', branch: 'stale', label: 'stale' })]],
      ]),
      publishedWorktreesByProject: new Map(),
      partitionWorktreesByRegisteredProject: (_projects, worktreesByProject) => new Map(worktreesByProject),
      projects: [{ id: 'owner', path: '/repo' }],
      worktreeMapsEqual: () => false,
      recordWorktreesSeen: () => {},
      publishTopology: (next) => {
        published.push(next);
      },
      requestRediscovery: () => {
        reruns.push('rerun');
      },
      now: () => 123,
    });

    expect(committed).toBe(false);
    expect(reruns).toEqual(['rerun']);
    expect(rawRef.current.worktreesByProject.get('/repo')?.map((entry) => entry.path)).toEqual(['/repo-old']);
    expect(published).toEqual([]);
  });
});
