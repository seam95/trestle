import { createHash } from 'node:crypto';

import type { SubagentWorktreeInfo } from '@pialo/contracts';

import { resolveWorktreeProjectContext } from '../git/service.js';

export async function isLinkedWorktreeDirectory(directory: string): Promise<boolean> {
  try {
    const context = await resolveWorktreeProjectContext(directory, { tolerateWorktreeRootConfigError: true });
    return context.sandbox !== context.primaryWorktree;
  } catch {
    return false;
  }
}

export interface SubagentWorktreePort {
  headCommit: (directory: string) => Promise<string>;
  hasChangesOrCommits: (directory: string, baseCommit: string) => Promise<boolean>;
  branchCommit: (directory: string, branch: string) => Promise<string | null>;
  waitForReady: (directory: string) => Promise<void>;
  create: (input: {
    projectDirectory: string;
    branch: string;
    startRef: string;
  }) => Promise<{ directory: string; branch: string | null }>;
  list: (projectDirectory: string) => Promise<Array<{ path: string; branch: string | null }>>;
  remove: (input: {
    projectDirectory: string;
    directory: string;
    branch: string | null;
    baseCommit: string;
  }) => Promise<void>;
}

export function subagentWorktreeBranch(parentSessionId: string, toolCallId: string): string {
  const digest = createHash('sha256').update(`${parentSessionId}\0${toolCallId}`).digest('hex').slice(0, 16);
  return `pialo/subagent-${digest}`;
}

export async function prepareSubagentWorktree(input: {
  port: SubagentWorktreePort;
  projectDirectory: string;
  branch: string;
  existing?: SubagentWorktreeInfo | undefined;
}): Promise<SubagentWorktreeInfo> {
  if (input.existing !== undefined && input.existing.status !== 'cleaned') {
    const listed = await input.port.list(input.projectDirectory);
    const existing = input.existing;
    const found = listed.find((entry) => entry.path === existing.path || entry.branch === existing.branch);
    if (!found || found.path !== existing.path) {
      throw new Error('The retained subagent worktree is no longer available.');
    }
    if (existing.branch !== null && found.branch !== existing.branch) {
      throw new Error('The retained subagent worktree now belongs to another branch.');
    }
    await input.port.waitForReady(found.path);
    const current = (await input.port.list(input.projectDirectory)).find((entry) => entry.path === existing.path);
    if (!current || current.branch !== found.branch) {
      throw new Error('The retained subagent worktree changed its branch while preparing.');
    }
    return { ...existing, path: current.path, branch: current.branch ?? existing.branch, status: 'active' };
  }
  const listed = await input.port.list(input.projectDirectory);
  const reused = listed.find((entry) => entry.branch === input.branch);
  if (reused) {
    await input.port.waitForReady(reused.path);
    const baseCommit = await input.port.headCommit(input.projectDirectory);
    return { path: reused.path, branch: reused.branch, baseCommit, status: 'active' };
  }
  const baseCommit = await input.port.headCommit(input.projectDirectory);
  const created = await input.port.create({
    projectDirectory: input.projectDirectory,
    branch: input.branch,
    startRef: baseCommit,
  });
  await input.port.waitForReady(created.directory);
  return { path: created.directory, branch: created.branch, baseCommit, status: 'active' };
}

export async function settleSubagentWorktree(input: {
  port: SubagentWorktreePort;
  projectDirectory: string;
  worktree: SubagentWorktreeInfo;
  writerStopped: boolean;
}): Promise<SubagentWorktreeInfo> {
  if (input.worktree.status !== 'active') return input.worktree;
  if (!input.writerStopped) return { ...input.worktree, status: 'kept' };
  let dirty = true;
  try {
    dirty = await input.port.hasChangesOrCommits(input.worktree.path, input.worktree.baseCommit);
  } catch {
    return { ...input.worktree, status: 'kept' };
  }
  if (dirty) return { ...input.worktree, status: 'kept' };
  if (input.worktree.branch !== null) {
    const current = await input.port.branchCommit(input.projectDirectory, input.worktree.branch).catch(() => null);
    if (current !== input.worktree.baseCommit) return { ...input.worktree, status: 'kept' };
  }
  try {
    await input.port.remove({
      projectDirectory: input.projectDirectory,
      directory: input.worktree.path,
      branch: input.worktree.branch,
      baseCommit: input.worktree.baseCommit,
    });
  } catch {
    return { ...input.worktree, status: 'kept' };
  }
  return { ...input.worktree, status: 'cleaned' };
}
