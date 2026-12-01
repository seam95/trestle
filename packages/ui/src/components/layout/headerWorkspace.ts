import type { ProjectEntry } from '@/lib/api/types';
import { normalizePath } from '@/lib/pathNormalization';
import { resolveProjectForDirectory, resolveProjectForSessionDirectory } from '@/lib/projectResolution';
import { checkoutHoldsDirectory, findWorktreeHoldingDirectory } from '@/lib/worktrees/worktreePaths';
import type { SessionWorktreeAttachment } from '@/stores/types/sessionTypes';
import type { WorktreeMetadata } from '@/types/worktree';

export type HeaderWorkspaceKind = 'main' | 'worktree';

export type HeaderWorkspaceStatus = WorktreeMetadata['worktreeStatus'];

export type HeaderWorkspaceInfo = {
  kind: HeaderWorkspaceKind;
  branch: string | null;
  worktreeName: string | null;
  directory: string;
  worktreeStatus: HeaderWorkspaceStatus | null;
};

export type ResolveHeaderWorkspaceInput = {
  openDirectory: string | null | undefined;
  isChatContext: boolean;
  projects: readonly ProjectEntry[];
  availableWorktreesByProject: ReadonlyMap<string, readonly WorktreeMetadata[]>;
  sessionWorktreeMetadata?: WorktreeMetadata | null;
  worktreeAttachment?: SessionWorktreeAttachment | null;
  draftWorktreeRoot?: string | null;
  draftProjectId?: string | null;
  gitBranch?: string | null;
  isGitRepo?: boolean | null;
  checkoutIsLinkedWorktree?: boolean | null;
};

const isDistinctWorktreePath = (
  candidatePath: string | null | undefined,
  projectPath: string | null,
): string | null => {
  const normalized = normalizePath(candidatePath);
  if (!normalized) return null;
  if (projectPath && normalized === projectPath) return null;
  if (projectPath && checkoutHoldsDirectory(projectPath, normalized) && normalized.length <= projectPath.length) {
    return null;
  }
  return normalized;
};

const collectAllWorktrees = (
  availableWorktreesByProject: ReadonlyMap<string, readonly WorktreeMetadata[]>,
): WorktreeMetadata[] => {
  const all: WorktreeMetadata[] = [];
  for (const list of availableWorktreesByProject.values()) {
    for (const item of list) {
      all.push(item);
    }
  }
  return all;
};

export function resolveHeaderWorkspaceInfo(input: ResolveHeaderWorkspaceInput): HeaderWorkspaceInfo | null {
  if (input.isChatContext) return null;

  const directory = normalizePath(input.openDirectory);
  if (!directory) return null;

  let project = resolveProjectForSessionDirectory(input.projects, input.availableWorktreesByProject, directory);
  if (!project && input.sessionWorktreeMetadata?.projectDirectory) {
    project = resolveProjectForDirectory(input.projects, input.sessionWorktreeMetadata.projectDirectory);
  }
  if (!project && input.draftProjectId) {
    project = input.projects.find((candidate) => candidate.id === input.draftProjectId) ?? null;
  }

  const projectPath = normalizePath(project?.path ?? null);

  const catalogWorktree = findWorktreeHoldingDirectory(
    collectAllWorktrees(input.availableWorktreesByProject),
    directory,
  ) ?? null;

  const sessionMetaPath = normalizePath(
    input.sessionWorktreeMetadata?.worktreeRoot ?? input.sessionWorktreeMetadata?.path ?? null,
  );
  const sessionMetaHoldsDirectory = Boolean(
    sessionMetaPath && checkoutHoldsDirectory(sessionMetaPath, directory),
  );

  const attachmentRoot = normalizePath(input.worktreeAttachment?.worktreeRoot ?? null);
  const attachmentHoldsDirectory = Boolean(
    input.worktreeAttachment
      && !input.worktreeAttachment.legacy
      && attachmentRoot
      && checkoutHoldsDirectory(attachmentRoot, directory),
  );

  const draftRoot = normalizePath(input.draftWorktreeRoot ?? null);
  const draftHoldsDirectory = Boolean(draftRoot && checkoutHoldsDirectory(draftRoot, directory));

  let worktreeRoot: string | null = null;
  if (catalogWorktree) {
    worktreeRoot = normalizePath(catalogWorktree.path);
  }
  if (!worktreeRoot && sessionMetaHoldsDirectory) {
    worktreeRoot = isDistinctWorktreePath(sessionMetaPath, projectPath);
  }
  if (!worktreeRoot && attachmentHoldsDirectory && input.worktreeAttachment?.worktreeSource === 'created-for-session') {
    worktreeRoot = isDistinctWorktreePath(attachmentRoot, projectPath);
  }
  if (!worktreeRoot && draftHoldsDirectory) {
    worktreeRoot = isDistinctWorktreePath(draftRoot, projectPath);
  }

  const linkedCheckout = input.checkoutIsLinkedWorktree;
  const kind: HeaderWorkspaceKind = linkedCheckout === true || worktreeRoot ? 'worktree' : 'main';

  const matchedWorktree = kind === 'worktree'
    ? (catalogWorktree ?? (sessionMetaHoldsDirectory ? input.sessionWorktreeMetadata ?? null : null))
    : null;

  const branch = input.gitBranch?.trim()
    || catalogWorktree?.branch?.trim()
    || (sessionMetaHoldsDirectory ? input.sessionWorktreeMetadata?.branch?.trim() : undefined)
    || (attachmentHoldsDirectory ? input.worktreeAttachment?.branch?.trim() : undefined)
    || (input.isGitRepo === true && input.worktreeAttachment?.headState === 'detached' ? 'HEAD' : undefined)
    || null;

  if (kind === 'main') {
    if (input.isGitRepo === false) return null;
    if (!branch && input.isGitRepo !== true) return null;
  }

  const worktreeName = kind === 'worktree'
    ? (
      matchedWorktree?.label?.trim()
      || matchedWorktree?.name?.trim()
      || matchedWorktree?.title?.trim()
      || (worktreeRoot ?? directory).split('/').filter(Boolean).pop()
      || null
    )
    : null;

  const worktreeStatuses = kind === 'worktree'
    ? [
      input.worktreeAttachment?.worktreeStatus,
      matchedWorktree?.worktreeStatus,
      input.sessionWorktreeMetadata?.worktreeStatus,
    ]
    : [];
  const worktreeStatus = worktreeStatuses.includes('missing')
    ? 'missing'
    : worktreeStatuses.find((status) => status != null) ?? null;

  return {
    kind,
    branch,
    worktreeName,
    directory,
    worktreeStatus,
  };
}
