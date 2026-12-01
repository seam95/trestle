import { describe, expect, test } from 'vitest';

import { packageIdentity, samePackage, type RepoIdentity } from './packages-identity.js';

const repoOf = (directory: string): RepoIdentity | null => {
  if (directory.startsWith('/repo/worktree-a')) return { root: '/repo/worktree-a', id: 'repo-1' };
  if (directory.startsWith('/repo/worktree-b')) return { root: '/repo/worktree-b', id: 'repo-1' };
  if (directory.startsWith('/other/worktree')) return { root: '/other/worktree', id: 'repo-2' };
  return null;
};

describe('package identity', () => {
  test('npm versions and scoped names share one identity', () => {
    expect(packageIdentity('npm:foo@1.2.3')).toBe('npm:foo');
    expect(packageIdentity('npm:foo')).toBe('npm:foo');
    expect(packageIdentity('npm:@scope/foo@2.0.0')).toBe('npm:@scope/foo');
  });

  test('git URLs and refs normalize to the repository', () => {
    expect(packageIdentity('git:https://github.com/org/repo.git@v1')).toBe('git:github.com/org/repo');
    expect(packageIdentity('git:github.com/org/repo')).toBe('git:github.com/org/repo');
    expect(packageIdentity('git:git@github.com:org/repo.git')).toBe('git:github.com/org/repo');
  });

  test('linked worktrees share a local package identity while another repo does not', () => {
    const first = packageIdentity('./packages/foo', { directory: '/repo/worktree-a', repoIdentity: repoOf });
    const second = packageIdentity('./packages/foo', { directory: '/repo/worktree-b', repoIdentity: repoOf });
    const other = packageIdentity('./packages/foo', { directory: '/other/worktree', repoIdentity: repoOf });
    expect(first).toBe('local:repo-1:packages/foo');
    expect(second).toBe(first);
    expect(other).toBe('local:repo-2:packages/foo');
    expect(samePackage('./packages/foo', '/repo/worktree-a/packages/foo', {
      directory: '/repo/worktree-b',
      repoIdentity: repoOf,
    })).toBe(true);
  });

  test('a local source without a repository falls back to its absolute path', () => {
    expect(packageIdentity('./packages/foo', { directory: '/plain/dir' })).toBe('local:/plain/dir/packages/foo');
  });
});
