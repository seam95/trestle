import { describe, expect, test } from 'bun:test';

import type { ProjectEntry } from '@/lib/api/types';
import type { SessionWorktreeAttachment } from '@/stores/types/sessionTypes';
import type { WorktreeMetadata } from '@/types/worktree';
import { resolveHeaderWorkspaceInfo } from './headerWorkspace';

const makeProject = (path: string, label?: string): ProjectEntry => ({
  id: `proj:${path}`,
  path,
  label,
});

const makeWorktree = (overrides: Partial<WorktreeMetadata> & { path: string; projectDirectory: string }): WorktreeMetadata => ({
  branch: 'feat/demo',
  label: 'feat-demo',
  worktreeStatus: 'ready',
  ...overrides,
});

const baseInput = {
  isChatContext: false,
  gitBranch: 'main',
  isGitRepo: true,
};

describe('resolveHeaderWorkspaceInfo', () => {
  const repoProject = makeProject('/Users/dev/pialo', 'pialo');

  test('returns null in chat context or when directory is missing', () => {
    expect(resolveHeaderWorkspaceInfo({
      ...baseInput,
      openDirectory: '/Users/dev/pialo',
      isChatContext: true,
      projects: [repoProject],
      availableWorktreesByProject: new Map(),
    })).toBeNull();

    expect(resolveHeaderWorkspaceInfo({
      ...baseInput,
      openDirectory: '',
      projects: [repoProject],
      availableWorktreesByProject: new Map(),
    })).toBeNull();
  });

  test('identifies the project main checkout and subdirectories as main', () => {
    const info = resolveHeaderWorkspaceInfo({
      ...baseInput,
      openDirectory: '/Users/dev/pialo/packages/ui',
      projects: [repoProject],
      availableWorktreesByProject: new Map(),
    });

    expect(info).toEqual({
      kind: 'main',
      branch: 'main',
      worktreeName: null,
      directory: '/Users/dev/pialo/packages/ui',
      worktreeStatus: null,
    });
  });

  test('never misclassifies the project root as a worktree even if metadata references it', () => {
    const rootMeta = makeWorktree({
      path: '/Users/dev/pialo',
      projectDirectory: '/Users/dev/pialo',
      branch: 'main',
      label: 'pialo',
    });

    const info = resolveHeaderWorkspaceInfo({
      ...baseInput,
      openDirectory: '/Users/dev/pialo',
      projects: [repoProject],
      availableWorktreesByProject: new Map(),
      sessionWorktreeMetadata: rootMeta,
    });

    expect(info?.kind).toBe('main');
    expect(info?.worktreeName).toBeNull();
  });

  test('identifies external and nested worktrees with live branch preferred over cached metadata', () => {
    const nestedWt = makeWorktree({
      path: '/Users/dev/pialo/.worktrees/feat-search',
      projectDirectory: '/Users/dev/pialo',
      branch: 'feat/old',
      label: 'feat-search',
    });

    const info = resolveHeaderWorkspaceInfo({
      ...baseInput,
      openDirectory: '/Users/dev/pialo/.worktrees/feat-search/packages/web',
      gitBranch: 'feat/search-v2',
      projects: [repoProject],
      availableWorktreesByProject: new Map([['/Users/dev/pialo', [nestedWt]]]),
    });

    expect(info).toEqual({
      kind: 'worktree',
      branch: 'feat/search-v2',
      worktreeName: 'feat-search',
      directory: '/Users/dev/pialo/.worktrees/feat-search/packages/web',
      worktreeStatus: 'ready',
    });
  });

  test('identifies a newly created worktree from attachment or draft bootstrap before catalog refresh', () => {
    const attachment: SessionWorktreeAttachment = {
      worktreeRoot: '/Users/dev/.pialo/worktrees/pialo/new-task',
      cwd: '/Users/dev/.pialo/worktrees/pialo/new-task',
      branch: 'feat/new-task',
      headState: 'branch',
      worktreeStatus: 'pending',
      worktreeSource: 'created-for-session',
      legacy: false,
      degraded: false,
      attentionReason: null,
    };

    const fromAttachment = resolveHeaderWorkspaceInfo({
      ...baseInput,
      openDirectory: '/Users/dev/.pialo/worktrees/pialo/new-task',
      gitBranch: null,
      isGitRepo: null,
      projects: [repoProject],
      availableWorktreesByProject: new Map(),
      worktreeAttachment: attachment,
    });

    expect(fromAttachment).toEqual({
      kind: 'worktree',
      branch: 'feat/new-task',
      worktreeName: 'new-task',
      directory: '/Users/dev/.pialo/worktrees/pialo/new-task',
      worktreeStatus: 'pending',
    });

    const fromDraft = resolveHeaderWorkspaceInfo({
      ...baseInput,
      openDirectory: '/Users/dev/.pialo/worktrees/pialo/bootstrapping',
      gitBranch: null,
      isGitRepo: null,
      projects: [repoProject],
      availableWorktreesByProject: new Map(),
      draftWorktreeRoot: '/Users/dev/.pialo/worktrees/pialo/bootstrapping',
      draftProjectId: repoProject.id,
    });

    expect(fromDraft).toEqual({
      kind: 'worktree',
      branch: null,
      worktreeName: 'bootstrapping',
      directory: '/Users/dev/.pialo/worktrees/pialo/bootstrapping',
      worktreeStatus: null,
    });
  });

  test('returns null for non-git directories', () => {
    expect(resolveHeaderWorkspaceInfo({
      ...baseInput,
      openDirectory: '/Users/dev/plain-notes',
      gitBranch: null,
      isGitRepo: false,
      projects: [makeProject('/Users/dev/plain-notes', 'plain-notes')],
      availableWorktreesByProject: new Map(),
    })).toBeNull();
  });

  test('a worktree registered as its own project is still a worktree', () => {
    const checkoutProject = makeProject('/Users/dev/pialo-feature', 'pialo-feature');
    const wt = makeWorktree({
      path: '/Users/dev/pialo-feature',
      projectDirectory: '/Users/dev/pialo',
      branch: 'feat/feature',
      label: 'feature',
    });

    const info = resolveHeaderWorkspaceInfo({
      ...baseInput,
      openDirectory: '/Users/dev/pialo-feature',
      gitBranch: 'feat/feature',
      projects: [repoProject, checkoutProject],
      availableWorktreesByProject: new Map([['/Users/dev/pialo', [wt]]]),
    });

    expect(info?.kind).toBe('worktree');
    expect(info?.worktreeName).toBe('feature');
  });

  test('Git decides the checkout type when the session carries no worktree record', () => {
    const checkoutProject = makeProject('/Users/dev/pialo-feature', 'pialo-feature');

    const linked = resolveHeaderWorkspaceInfo({
      ...baseInput,
      openDirectory: '/Users/dev/pialo-feature',
      gitBranch: 'feat/feature',
      projects: [repoProject, checkoutProject],
      availableWorktreesByProject: new Map(),
      checkoutIsLinkedWorktree: true,
    });
    expect(linked?.kind).toBe('worktree');
    expect(linked?.worktreeName).toBe('pialo-feature');

    const primary = resolveHeaderWorkspaceInfo({
      ...baseInput,
      openDirectory: '/Users/dev/pialo-feature',
      gitBranch: 'main',
      projects: [repoProject, checkoutProject],
      availableWorktreesByProject: new Map(),
      checkoutIsLinkedWorktree: false,
    });
    expect(primary?.kind).toBe('main');

    const recordedWorktree = resolveHeaderWorkspaceInfo({
      ...baseInput,
      openDirectory: '/Users/dev/pialo-feature',
      gitBranch: 'main',
      projects: [repoProject, checkoutProject],
      availableWorktreesByProject: new Map([['/Users/dev/pialo', [
        makeWorktree({ path: '/Users/dev/pialo-feature', projectDirectory: '/Users/dev/pialo' }),
      ]]]),
      checkoutIsLinkedWorktree: false,
    });
    expect(recordedWorktree?.kind).toBe('worktree');
  });

  test('a worktree Git reports as missing outranks a cached ready copy', () => {
    const wt = makeWorktree({
      path: '/Users/dev/.pialo/worktrees/pialo/gone',
      projectDirectory: '/Users/dev/pialo',
      branch: 'feat/gone',
      worktreeStatus: 'missing',
    });

    const info = resolveHeaderWorkspaceInfo({
      ...baseInput,
      openDirectory: '/Users/dev/.pialo/worktrees/pialo/gone',
      gitBranch: 'feat/gone',
      projects: [repoProject],
      availableWorktreesByProject: new Map([['/Users/dev/pialo', [wt]]]),
      worktreeAttachment: {
        worktreeRoot: '/Users/dev/.pialo/worktrees/pialo/gone',
        cwd: '/Users/dev/.pialo/worktrees/pialo/gone',
        branch: 'feat/gone',
        headState: 'branch',
        worktreeStatus: 'ready',
        worktreeSource: 'created-for-session',
        legacy: false,
        degraded: false,
        attentionReason: null,
      },
    });

    expect(info?.worktreeStatus).toBe('missing');
  });
});
