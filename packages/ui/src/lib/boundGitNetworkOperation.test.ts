import { describe, expect, test } from 'bun:test';
import * as operations from './boundGitNetworkOperation';
import type { GitNetworkContext } from './api/types';

const context: GitNetworkContext = {
  repositoryId: 'repo',
  configRevision: 'config',
  bindingRevision: 0,
  remotes: [{
    name: 'team/origin',
    fetch: { displayUrl: 'https://git.example/team.git', fingerprint: 'fetch', transportMode: 'system' },
    push: { displayUrl: 'git@git.example:team.git', fingerprint: 'push', transportMode: 'managed' },
  }],
};

describe('local Git network operation requests', () => {
  test('sync uses the tracked ref and resolves each direction through its configured transport', () => {
    const request = operations.buildGitNetworkRequest({
      action: 'sync', context, directory: '/repo', remoteName: 'team/origin',
      current: 'local', tracking: 'team/origin/release/next',
    });

    expect(request).toEqual({
      operation: 'sync', directory: '/repo', repositoryId: 'repo', bindingRevision: 0, configRevision: 'config',
      fetch: {
        remote: { name: 'team/origin', endpoint: { displayUrl: 'https://git.example/team.git', fingerprint: 'fetch' } },
        sourceRef: 'refs/heads/release/next', destinationRef: 'refs/remotes/team/origin/release/next', transportMode: 'system',
      },
      pull: { destinationRef: 'refs/heads/local' },
      push: {
        remote: { name: 'team/origin', endpoint: { displayUrl: 'git@git.example:team.git', fingerprint: 'push' } },
        sourceRef: 'refs/heads/local', destinationRef: 'refs/heads/release/next', transportMode: 'managed',
      },
    });
  });

  test('publishes an untracked branch to the chosen remote and sets its upstream', () => {
    const request = operations.buildGitNetworkRequest({
      action: 'push', context, directory: '/repo', remoteName: 'team/origin', current: 'new/branch', tracking: null,
    });

    expect(request).toMatchObject({
      operation: 'push', sourceRef: 'refs/heads/new/branch', destinationRef: 'refs/heads/new/branch', configureUpstream: true,
    });
  });

  test('does not fetch a different remote when asked to pull the tracked branch', () => {
    expect(() => operations.buildGitNetworkRequest({
      action: 'pull', context, directory: '/repo', remoteName: 'team/origin', current: 'local', tracking: 'other/main',
    })).toThrow('tracking-remote-mismatch');
  });

  test('refuses to publish when the selected remote URL changed', () => {
    expect(() => operations.buildGitNetworkRequest({
      action: 'push', context, directory: '/repo', remoteName: 'team/origin', current: 'local', tracking: null,
      displayedRemote: { fetchUrl: 'https://git.example/team.git', pushUrl: 'git@git.example:old.git' },
    })).toThrow('publish-selection-stale');
  });
});
