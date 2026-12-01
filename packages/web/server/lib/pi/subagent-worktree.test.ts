import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { simpleGit } from 'simple-git';

import type { SubagentWorktreeInfo } from '@pialo/contracts';

import { headCommit, hasChangesOrCommits } from '../git/subagent-probes.js';
import { getWorktrees, removeWorktree } from '../git/service.js';
import {
  prepareSubagentWorktree,
  settleSubagentWorktree,
  subagentWorktreeBranch,
  type SubagentWorktreePort,
} from './subagent-worktree.js';

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-subagent-worktree-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  let dir = tempDirs.pop();
  while (dir !== undefined) {
    fs.rmSync(dir, { recursive: true, force: true });
    dir = tempDirs.pop();
  }
});

const parseWorktrees = (raw: string): Array<{ path: string; branch: string | null }> => {
  const entries: Array<{ path: string; branch: string | null }> = [];
  let current: { path: string; branch: string | null } | null = null;
  for (const line of raw.split('\n')) {
    if (line.startsWith('worktree ')) {
      if (current) entries.push(current);
      current = { path: line.slice('worktree '.length), branch: null };
      continue;
    }
    if (line.startsWith('branch ') && current) {
      current.branch = line.slice('branch '.length).replace('refs/heads/', '');
      continue;
    }
    if (line.trim().length === 0 && current) {
      entries.push(current);
      current = null;
    }
  }
  if (current) entries.push(current);
  return entries;
};

const port: SubagentWorktreePort = {
  headCommit,
  hasChangesOrCommits,
  branchCommit: async (projectDirectory, branch) => {
    try {
      return (await simpleGit(projectDirectory).raw(['rev-parse', `refs/heads/${branch}`])).trim();
    } catch {
      return null;
    }
  },
  waitForReady: async () => {},
  create: async ({ projectDirectory, branch, startRef }) => {
    const directory = path.join(projectDirectory, '.subagent-worktrees', branch.replace(/[^A-Za-z0-9]+/g, '-'));
    await simpleGit(projectDirectory).raw(['worktree', 'add', '-b', branch, directory, startRef]);
    return { directory: fs.realpathSync(directory), branch };
  },
  list: async (projectDirectory) => {
    const raw = await simpleGit(projectDirectory).raw(['worktree', 'list', '--porcelain']);
    return parseWorktrees(raw);
  },
  remove: async ({ projectDirectory, directory, branch }) => {
    await simpleGit(projectDirectory).raw(['worktree', 'remove', directory]);
    if (branch) await simpleGit(projectDirectory).raw(['branch', '-D', branch]).catch(() => undefined);
  },
};

async function gitRepository(): Promise<string> {
  const directory = tempDir();
  fs.writeFileSync(path.join(directory, '.gitignore'), 'ignored.txt\n.subagent-worktrees/\n');
  fs.writeFileSync(path.join(directory, 'README.md'), 'base\n');
  const git = simpleGit(directory);
  await git.init();
  await git.addConfig('user.email', 'fixture@example.com');
  await git.addConfig('user.name', 'Fixture');
  await git.add(['.gitignore', 'README.md']);
  await git.commit('base');
  return directory;
}

async function keptAfter(
  mutate: (worktree: SubagentWorktreeInfo) => void | Promise<void>,
  options: { port?: SubagentWorktreePort } = {},
): Promise<SubagentWorktreeInfo> {
  const repository = await gitRepository();
  const worktree = await prepareSubagentWorktree({
    port,
    projectDirectory: repository,
    branch: 'pialo/subagent-dirty',
  });
  await mutate(worktree);
  return settleSubagentWorktree({
    port: options.port ?? port,
    projectDirectory: repository,
    worktree,
    writerStopped: true,
  });
}

describe('subagent worktree lifecycle', () => {
  test('removes a clean checkout and its branch', async () => {
    const repository = await gitRepository();
    const worktree = await prepareSubagentWorktree({
      port,
      projectDirectory: repository,
      branch: 'pialo/subagent-clean',
    });
    expect(worktree.status).toBe('active');
    expect(fs.existsSync(worktree.path)).toBe(true);
    const settled = await settleSubagentWorktree({
      port,
      projectDirectory: repository,
      worktree,
      writerStopped: true,
    });
    expect(settled.status).toBe('cleaned');
    expect(fs.existsSync(worktree.path)).toBe(false);
  });

  test('keeps a checkout with a new commit', async () => {
    const settled = await keptAfter(async (worktree) => {
      fs.writeFileSync(path.join(worktree.path, 'change.txt'), 'change\n');
      const git = simpleGit(worktree.path);
      await git.addConfig('user.email', 'fixture@example.com');
      await git.addConfig('user.name', 'Fixture');
      await git.add('change.txt');
      await git.commit('change');
    });
    expect(settled.status).toBe('kept');
    expect(fs.existsSync(settled.path)).toBe(true);
  });

  test('keeps a checkout with a staged file', async () => {
    const settled = await keptAfter(async (worktree) => {
      fs.writeFileSync(path.join(worktree.path, 'staged.txt'), 'staged\n');
      await simpleGit(worktree.path).add('staged.txt');
    });
    expect(settled.status).toBe('kept');
  });

  test('keeps a checkout with an untracked file', async () => {
    const settled = await keptAfter((worktree) => {
      fs.writeFileSync(path.join(worktree.path, 'untracked.txt'), 'untracked\n');
    });
    expect(settled.status).toBe('kept');
  });

  test('keeps a checkout with an ignored artifact', async () => {
    const settled = await keptAfter((worktree) => {
      fs.writeFileSync(path.join(worktree.path, 'ignored.txt'), 'artifact\n');
    });
    expect(settled.status).toBe('kept');
  });

  test('keeps a checkout when the status probe fails', async () => {
    const settled = await keptAfter(() => {}, {
      port: { ...port, hasChangesOrCommits: async () => { throw new Error('probe failed'); } },
    });
    expect(settled.status).toBe('kept');
    expect(fs.existsSync(settled.path)).toBe(true);
  });

  test('does not delete a file written after the probe', async () => {
    const settled = await keptAfter((worktree) => {
      fs.writeFileSync(path.join(worktree.path, 'late.txt'), 'late\n');
    }, {
      port: { ...port, hasChangesOrCommits: async () => false },
    });
    expect(settled.status).toBe('kept');
    expect(fs.readFileSync(path.join(settled.path, 'late.txt'), 'utf8')).toBe('late\n');
  });

  test('reuses the checkout on a retry with the same branch', async () => {
    const repository = await gitRepository();
    const branch = subagentWorktreeBranch('parent-1', 'call-1');
    const first = await prepareSubagentWorktree({ port, projectDirectory: repository, branch });
    const second = await prepareSubagentWorktree({ port, projectDirectory: repository, branch });
    expect(fs.realpathSync(second.path)).toBe(first.path);
    expect(second.branch).toBe(first.branch);
  });

  test('refuses a retained checkout whose branch changes while waiting for readiness', async () => {
    const repository = await gitRepository();
    const worktree = await prepareSubagentWorktree({ port, projectDirectory: repository, branch: 'pialo/subagent-switch' });
    const switched: SubagentWorktreePort = {
      ...port,
      waitForReady: async () => { await simpleGit(worktree.path).checkoutLocalBranch('another-branch'); },
    };
    await expect(prepareSubagentWorktree({
      port: switched,
      projectDirectory: repository,
      branch: 'pialo/subagent-switch',
      existing: { ...worktree, status: 'kept' },
    })).rejects.toThrow(/branch/);
  });

  test('refuses a retained checkout that disappeared', async () => {
    const repository = await gitRepository();
    const worktree = await prepareSubagentWorktree({
      port,
      projectDirectory: repository,
      branch: 'pialo/subagent-gone',
    });
    await simpleGit(repository).raw(['worktree', 'remove', '--force', worktree.path]);
    await expect(prepareSubagentWorktree({
      port,
      projectDirectory: repository,
      branch: 'pialo/subagent-gone',
      existing: worktree,
    })).rejects.toThrow(/no longer available/);
  });

  test('waits for checkout readiness before returning', async () => {
    const repository = await gitRepository();
    let release!: () => void;
    let waited = false;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const gated: SubagentWorktreePort = {
      ...port,
      waitForReady: async () => {
        waited = true;
        await gate;
      },
    };
    const pending = prepareSubagentWorktree({ port: gated, projectDirectory: repository, branch: 'pialo/subagent-gated' });
    await vi.waitFor(() => { expect(waited).toBe(true); }, { timeout: 2_000, interval: 10 });
    let finished = false;
    void pending.then(() => { finished = true; });
    expect(finished).toBe(false);
    release();
    const worktree = await pending;
    expect(worktree.status).toBe('active');
  });

  test('keeps a checkout whose branch moved after the probe', async () => {
    const repository = await gitRepository();
    const worktree = await prepareSubagentWorktree({
      port,
      projectDirectory: repository,
      branch: 'pialo/subagent-moved',
    });
    let removed = false;
    const moved: SubagentWorktreePort = {
      ...port,
      branchCommit: async () => 'another-commit',
      remove: async () => { removed = true; },
    };
    const settled = await settleSubagentWorktree({
      port: moved,
      projectDirectory: repository,
      worktree,
      writerStopped: true,
    });
    expect(settled.status).toBe('kept');
    expect(removed).toBe(false);
    expect(fs.existsSync(worktree.path)).toBe(true);
  });

  test('resumes a retained checkout after the subagent commits its work', async () => {
    const repository = await gitRepository();
    const worktree = await prepareSubagentWorktree({
      port,
      projectDirectory: repository,
      branch: 'pialo/subagent-moved-out',
    });
    fs.writeFileSync(path.join(worktree.path, 'moved.txt'), 'moved\n');
    const git = simpleGit(worktree.path);
    await git.addConfig('user.email', 'fixture@example.com');
    await git.addConfig('user.name', 'Fixture');
    await git.add('moved.txt');
    await git.commit('moved');
    const resumed = await prepareSubagentWorktree({
      port,
      projectDirectory: repository,
      branch: 'pialo/subagent-moved-out',
      existing: { ...worktree, status: 'kept' },
    });
    expect(resumed.path).toBe(worktree.path);
    expect(await simpleGit(resumed.path).raw(['log', '-1', '--format=%s'])).toContain('moved');
  });

  test('a non-forcing removal keeps files written after the probe', async () => {
    const repository = await gitRepository();
    const worktree = await prepareSubagentWorktree({
      port,
      projectDirectory: repository,
      branch: 'pialo/subagent-late',
    });
    fs.writeFileSync(path.join(worktree.path, 'late.txt'), 'late\n');
    await expect(removeWorktree(repository, { directory: worktree.path, force: false })).rejects.toThrow();
    expect(fs.readFileSync(path.join(worktree.path, 'late.txt'), 'utf8')).toBe('late\n');
    await removeWorktree(repository, { directory: worktree.path, force: true });
    expect((await getWorktrees(repository)).some((entry) => entry.path === worktree.path)).toBe(false);
  });

  test('keeps a retained checkout for a different parent directory', async () => {
    const repository = await gitRepository();
    const worktree = await prepareSubagentWorktree({
      port,
      projectDirectory: repository,
      branch: 'pialo/subagent-kept',
    });
    const settled = await settleSubagentWorktree({
      port,
      projectDirectory: repository,
      worktree,
      writerStopped: false,
    });
    expect(settled.status).toBe('kept');
  });
});
