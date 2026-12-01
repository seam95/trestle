import type { Project as HostProject, Session } from '@/lib/pi/model';
import { getNormalizedParentDirectory, normalizePath } from '@/lib/pathNormalization';

type Project = {
  id: string;
  normalizedPath: string;
};

type Worktree = {
  path: string;
};

type SessionProjectMetadata = {
  id?: string | null;
  worktree?: string | null;
};

export type SessionOwnershipRecord = Session & {
  directory?: string | null;
  projectID?: string | null;
  project?: SessionProjectMetadata | null;
};

type AuthoritativeProject = Pick<HostProject, 'id' | 'worktree'>;

export type DirectoryOwner = {
  projectId: string;
  projectRoot: string;
  scopeDirectory: string;
  kind: 'project' | 'worktree';
};

export type SessionOwnershipIndex = {
  bySessionId: Map<string, DirectoryOwner>;
  sessionsByProject: Map<string, Session[]>;
  archivedSessionsByProject: Map<string, Session[]>;
  sessionsByScope: Map<string, Set<string>>;
  directoryResolutions: number;
};

const shouldReplaceOwner = (existing: DirectoryOwner | undefined, candidate: DirectoryOwner): boolean => {
  if (!existing) return true;
  if (candidate.kind !== existing.kind) {
    return candidate.kind === 'project';
  }
  if (candidate.projectRoot.length !== existing.projectRoot.length) {
    return candidate.projectRoot.length > existing.projectRoot.length;
  }
  return candidate.projectId.localeCompare(existing.projectId) < 0;
};

const setOwner = (owners: Map<string, DirectoryOwner>, directory: string, candidate: DirectoryOwner): void => {
  if (shouldReplaceOwner(owners.get(directory), candidate)) {
    owners.set(directory, candidate);
  }
};

const resolveSessionDirectory = (session: SessionOwnershipRecord): string | null => {
  return normalizePath(session.directory) ?? normalizePath(session.project?.worktree);
};

const getProjectId = (session: SessionOwnershipRecord): string | null => {
  return session.projectID || session.project?.id || null;
};

export const createSessionOwnershipIndex = (
  sessions: SessionOwnershipRecord[],
  projects: Project[],
  availableWorktreesByProject: Map<string, Worktree[]>,
  archivedSessions: SessionOwnershipRecord[] = [],
  authoritativeProjects: readonly AuthoritativeProject[] = [],
): SessionOwnershipIndex => {
  const ownerByDirectory = new Map<string, DirectoryOwner>();
  const projectByRoot = new Map<string, Project>();

  for (const project of projects) {
    const projectRoot = normalizePath(project.normalizedPath);
    if (!projectRoot) continue;
    const existingProject = projectByRoot.get(projectRoot);
    if (!existingProject || project.id.localeCompare(existingProject.id) < 0) {
      projectByRoot.set(projectRoot, project);
    }
    setOwner(ownerByDirectory, projectRoot, {
      projectId: project.id,
      projectRoot,
      scopeDirectory: projectRoot,
      kind: 'project',
    });
  }

  for (const [projectPath, worktrees] of availableWorktreesByProject) {
    const projectRoot = normalizePath(projectPath);
    const project = projectRoot ? projectByRoot.get(projectRoot) : undefined;
    if (!project || !projectRoot) continue;
    for (const worktree of worktrees) {
      const directory = normalizePath(worktree.path);
      if (!directory) continue;
      setOwner(ownerByDirectory, directory, {
        projectId: project.id,
        projectRoot,
        scopeDirectory: directory,
        kind: 'worktree',
      });
    }
  }

  const canonicalOwnerByProjectId = new Map<string, DirectoryOwner | null>();
  const authoritativeProjectIds = new Set<string>();
  const registerCanonicalOwner = (projectId: string, worktree: string | null | undefined): void => {
    if (projectId === 'global') return;
    const canonicalRoot = normalizePath(worktree ?? null);
    const project = canonicalRoot ? projectByRoot.get(canonicalRoot) : undefined;
    const candidate = project && canonicalRoot ? {
      projectId: project.id,
      projectRoot: canonicalRoot,
      scopeDirectory: canonicalRoot,
      kind: 'project' as const,
    } : null;
    if (!canonicalOwnerByProjectId.has(projectId)) {
      canonicalOwnerByProjectId.set(projectId, candidate);
      return;
    }
    const existing = canonicalOwnerByProjectId.get(projectId);
    if (!existing || !candidate || existing.projectRoot !== candidate.projectRoot) {
      canonicalOwnerByProjectId.set(projectId, null);
    }
  };

  for (const project of authoritativeProjects) {
    if (!project.id) continue;
    authoritativeProjectIds.add(project.id);
    registerCanonicalOwner(project.id, project.worktree);
  }
  for (const session of [...sessions, ...archivedSessions]) {
    const projectId = session.project?.id;
    if (!projectId || authoritativeProjectIds.has(projectId)) continue;
    const canonicalRoot = normalizePath(session.project?.worktree ?? null);
    if (!canonicalRoot || !projectByRoot.has(canonicalRoot)) continue;
    registerCanonicalOwner(projectId, session.project?.worktree);
  }

  const resolvedOwners = new Map<string, DirectoryOwner | null>();
  const bySessionId = new Map<string, DirectoryOwner>();
  const sessionsByProject = new Map<string, Session[]>();
  const archivedSessionsByProject = new Map<string, Session[]>();
  const sessionsByScope = new Map<string, Set<string>>();

  const resolveOwner = (directory: string | null): DirectoryOwner | null => {
    if (!directory) return null;
    if (resolvedOwners.has(directory)) {
      return resolvedOwners.get(directory) ?? null;
    }


    const visited: string[] = [];
    let current: string | null = directory;
    let owner: DirectoryOwner | null = null;
    while (current) {
      if (resolvedOwners.has(current)) {
        owner = resolvedOwners.get(current) ?? null;
        break;
      }
      visited.push(current);
      owner = ownerByDirectory.get(current) ?? null;
      if (owner) break;
      current = getNormalizedParentDirectory(current);
    }
    for (const visitedDirectory of visited) {
      resolvedOwners.set(visitedDirectory, owner);
    }
    return owner;
  };

  const bucket = (
    input: SessionOwnershipRecord[],
    target: Map<string, Session[]>,
    scopeTarget?: Map<string, Set<string>>,
  ): void => {
    for (const session of input) {
      const exactOwner = resolveOwner(resolveSessionDirectory(session));
      const owner = exactOwner ?? (canonicalOwnerByProjectId.get(getProjectId(session) ?? '') ?? null);
      if (!owner) continue;
      bySessionId.set(session.id, owner);
      const projectSessions = target.get(owner.projectId);
      if (projectSessions) {
        projectSessions.push(session);
      } else {
        target.set(owner.projectId, [session]);
      }
      if (!scopeTarget) continue;
      const scopeSessions = scopeTarget.get(owner.scopeDirectory);
      if (scopeSessions) {
        scopeSessions.add(session.id);
      } else {
        scopeTarget.set(owner.scopeDirectory, new Set([session.id]));
      }
    }
  };

  bucket(sessions, sessionsByProject, sessionsByScope);
  bucket(archivedSessions.filter((session) => !session.parentID), archivedSessionsByProject);

  return {
    bySessionId,
    sessionsByProject,
    archivedSessionsByProject,
    sessionsByScope,
    directoryResolutions: resolvedOwners.size,
  };
};
