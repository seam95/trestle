import { expect, test } from 'bun:test';
import type { GitCommitResult } from '@/lib/api/types';
import { commitAndSwitchBranch } from './mobileDirtySwitch';

test('dirty branch switching commits locally, then refreshes and checks out the target branch', async () => {
  const events: string[] = [];
  await commitAndSwitchBranch('Save changes', {
    targetBranch: 'main',
    directory: '/project/nested',
    sourceBranch: 'feature',
    git: {
      createGitCommit: async (directory: string): Promise<GitCommitResult> => {
        events.push(`commit:${directory}`);
        return { success: true, commit: 'abc', branch: 'feature', summary: { changes: 1, insertions: 1, deletions: 0 } };
      },
    },
    toast: { success: () => { events.push('success'); }, error: () => { events.push('error'); } },
    t: (key) => key,
    refreshStatusAndBranches: async () => { events.push('refresh'); },
    closeDialog: () => { events.push('close'); },
    performCheckout: async (branch) => { events.push(`checkout:${branch}`); },
  });
  expect(events).toEqual(['commit:/project/nested', 'success', 'refresh', 'close', 'checkout:main']);
});

test('dirty branch switching does nothing without a target branch', async () => {
  const events: string[] = [];
  await commitAndSwitchBranch('Save changes', {
    targetBranch: null,
    directory: '/project/nested',
    sourceBranch: 'feature',
    git: { createGitCommit: async (): Promise<GitCommitResult> => { events.push('commit'); return { success: true, commit: 'abc', branch: 'feature', summary: { changes: 0, insertions: 0, deletions: 0 } }; } },
    toast: { success: () => { events.push('success'); }, error: () => { events.push('error'); } },
    t: (key) => key,
    refreshStatusAndBranches: async () => { events.push('refresh'); },
    closeDialog: () => { events.push('close'); },
    performCheckout: async () => { events.push('checkout'); },
  });
  expect(events).toEqual([]);
});
