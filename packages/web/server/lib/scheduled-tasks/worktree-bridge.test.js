import { describe, expect, it, vi } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createUnregisteredScheduledWorktreeBridge, fillScheduledWorktreeBridge } from './worktree-bridge.js';
import { deleteBranch, removeWorktree } from '../git/service.js';

const dependencies = (overrides = {}) => ({
  createWorktree: vi.fn(async () => ({ path: '/repo/.worktrees/scheduled-run-1', branch: 'pialo/run', name: 'scheduled-run-1' })),
  disposeInstance: vi.fn(async () => {}),
  removeWorktree: vi.fn(async () => {}),
  deleteBranch: vi.fn(async () => {}),
  isGitRepository: vi.fn(async () => true),
  bootstrapStore: { store: true },
  ...overrides,
});

describe('scheduled task worktree bridge before the git routes register', () => {
  it('refuses to create with a reason a run can report', async () => {
    const bridge = createUnregisteredScheduledWorktreeBridge();
    await expect(bridge.create({ projectDirectory: '/repo' })).rejects.toThrow('worktree bridge not registered yet');
  });

  it('has nothing to remove and claims nothing about the folder', async () => {
    const bridge = createUnregisteredScheduledWorktreeBridge();
    await expect(bridge.remove({ projectDirectory: '/repo', worktreeDirectory: '/repo/.worktrees/x' }))
      .rejects.toThrow('worktree bridge not registered yet');
    expect(bridge.isGitRepository('/repo')).toBe(true);
  });
});

describe('scheduled task worktree bridge', () => {
  it('removes only the generated branch after the agent switches to an existing branch', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'tr-schedule-switched-branch-'));
    const repository = path.join(root, 'repo');
    const worktree = path.join(root, 'run');
    const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    try {
      await mkdir(repository);
      git(repository, 'init', '-b', 'main');
      git(repository, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--allow-empty', '-m', 'initial');
      git(repository, 'branch', 'feature-x');
      git(repository, 'worktree', 'add', '-b', 'pialo/run', worktree);
      git(worktree, 'switch', 'feature-x');
      const bridge = fillScheduledWorktreeBridge({}, dependencies({
        removeWorktree, deleteBranch, disposeInstance: undefined, bootstrapStore: undefined,
      }));
      await bridge.remove({
        projectDirectory: repository, worktreeDirectory: worktree,
        deleteLocalBranch: true, branch: 'pialo/run',
      });
      expect(git(repository, 'show-ref', '--verify', 'refs/heads/feature-x')).toContain('refs/heads/feature-x');
      expect(spawnSync('git', ['show-ref', '--verify', 'refs/heads/pialo/run'], { cwd: repository }).status).toBe(128);
      expect(git(repository, 'worktree', 'list', '--porcelain')).not.toContain(worktree);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('creates a run worktree through the dialog pipeline and normalizes the answer', async () => {
    const createWorktree = vi.fn(async () => ({ path: '/repo/.worktrees/run-1', branch: '', name: undefined }));
    const bridge = fillScheduledWorktreeBridge({}, dependencies({ createWorktree }));

    const created = await bridge.create({ projectDirectory: '/repo', baseBranch: 'release/2.5' });
    expect(createWorktree).toHaveBeenCalledWith('/repo', { mode: 'new', startRef: 'release/2.5' });
    expect(created).toEqual({ directory: '/repo/.worktrees/run-1', branch: null, name: null });
  });

  it('starts from the checkout when no base branch was picked', async () => {
    const createWorktree = vi.fn(async () => ({ path: '/repo/.worktrees/run-2' }));
    const bridge = fillScheduledWorktreeBridge({}, dependencies({ createWorktree }));
    await bridge.create({ projectDirectory: '/repo', baseBranch: '' });
    expect(createWorktree).toHaveBeenCalledWith('/repo', { mode: 'new' });
  });

  it('has no create function when the git routes did not register one', () => {
    const bridge = fillScheduledWorktreeBridge({}, dependencies({ createWorktree: undefined }));
    expect(bridge.create).toBeNull();
    expect(bridge.isGitRepository).toBeInstanceOf(Function);
  });

  it('removes the run worktree with its branch and releases its instance by path', async () => {
    const removeWorktree = vi.fn(async () => {});
    const disposeInstance = vi.fn(async () => {});
    const deps = dependencies({ removeWorktree, disposeInstance });
    const bridge = fillScheduledWorktreeBridge({}, deps);

    await bridge.remove({
      projectDirectory: '/repo',
      worktreeDirectory: '/repo/.worktrees/run-1',
      deleteLocalBranch: true,
      branch: 'pialo/run',
    });

    expect(removeWorktree).toHaveBeenCalledWith('/repo', {
      directory: '/repo/.worktrees/run-1',
      deleteLocalBranch: false,
      disposeInstance,
    }, { bootstrapStore: deps.bootstrapStore });
    expect(deps.deleteBranch).toHaveBeenCalledWith('/repo', 'pialo/run', { force: true, ifExists: true });
  });

  it('finishes branch cleanup without touching a directory that replaced the old worktree', async () => {
    const deps = dependencies();
    const bridge = fillScheduledWorktreeBridge({}, deps);
    await bridge.remove({
      projectDirectory: '/repo', worktreeDirectory: '/repo/replaced',
      branch: 'pialo/run', deleteLocalBranch: true, removeDirectory: false,
    });
    expect(deps.removeWorktree).not.toHaveBeenCalled();
    expect(deps.deleteBranch).toHaveBeenCalledWith('/repo', 'pialo/run', { force: true, ifExists: true });
  });

  it('keeps the branch unless the caller asked for its deletion', async () => {
    const removeWorktree = vi.fn(async () => {});
    const deps = dependencies({ removeWorktree });
    const bridge = fillScheduledWorktreeBridge({}, deps);

    await bridge.remove({ projectDirectory: '/repo', worktreeDirectory: '/repo/.worktrees/run-1', deleteLocalBranch: false, branch: 'pialo/run' });

    expect(removeWorktree.mock.calls[0][1].deleteLocalBranch).toBe(false);
    expect(deps.deleteBranch).not.toHaveBeenCalled();
  });

  it('removes without a disposer when the creation pipeline has none', async () => {
    const removeWorktree = vi.fn(async () => {});
    const bridge = fillScheduledWorktreeBridge({}, dependencies({ removeWorktree, disposeInstance: undefined }));

    await bridge.remove({ projectDirectory: '/repo', worktreeDirectory: '/repo/.worktrees/run-1' });

    expect(removeWorktree.mock.calls[0][1]).toMatchObject({ deleteLocalBranch: false });
    expect(Object.hasOwn(removeWorktree.mock.calls[0][1], 'disposeInstance')).toBe(true);
    expect(removeWorktree.mock.calls[0][1].disposeInstance).toBeUndefined();
  });

  it('lets a failing repository probe stay an error', async () => {
    const isGitRepository = vi.fn(async () => {
      throw new Error('git is unavailable');
    });
    const bridge = fillScheduledWorktreeBridge({}, dependencies({ isGitRepository }));
    await expect(bridge.isGitRepository('/repo')).rejects.toThrow('git is unavailable');
  });

  it('leaves a bridge that is not an object alone', () => {
    expect(fillScheduledWorktreeBridge(null, dependencies())).toBeNull();
    expect(fillScheduledWorktreeBridge(undefined, dependencies())).toBeUndefined();
  });
});
