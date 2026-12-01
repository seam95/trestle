import {
  preserveClientTrackedWorktreeStatus,
  replaceRepositoryWorktrees,
  type ProjectRef,
} from '@/lib/worktrees/worktreeManager';
import type { WorktreeMetadata } from '@/types/worktree';
import { normalizePath } from '@/lib/pathNormalization';

type WorktreeTopologyRefreshDependencies = {
  projects: ReadonlyArray<ProjectRef>;
  getCurrentProjects: () => ReadonlyArray<ProjectRef>;
  rawWorktreesByProjectRef: { current: RawWorktreesByProjectScope };
  getPublishedWorktreesByProject: () => Map<string, WorktreeMetadata[]>;
  resolveProject: (directory: string) => ProjectRef | null;
  listProjectWorktrees: (project: ProjectRef, options: { force: true }) => Promise<WorktreeMetadata[]>;
  partitionWorktreesByRegisteredProject: (
    projects: ReadonlyArray<Pick<ProjectRef, 'path'>>,
    worktreesByProject: ReadonlyMap<string, WorktreeMetadata[]>,
  ) => Map<string, WorktreeMetadata[]>;
  worktreeMapsEqual: (
    a: Map<string, WorktreeMetadata[]>,
    b: Map<string, WorktreeMetadata[]>,
  ) => boolean;
  recordWorktreesSeen: (paths: Iterable<string | null | undefined>, seenAt: number) => void;
  publishTopology: (next: {
    availableWorktrees: WorktreeMetadata[];
    availableWorktreesByProject: Map<string, WorktreeMetadata[]>;
  }) => void;
  getRuntimeKey: () => string;
  now: () => number;
};

const compareWorktreesByLabel = (a: WorktreeMetadata, b: WorktreeMetadata): number => {
  const aLabel = a.branch || a.name || a.label || a.path;
  const bLabel = b.branch || b.name || b.label || b.path;
  const labelCompare = aLabel.localeCompare(bLabel, undefined, { sensitivity: 'base' });
  if (labelCompare !== 0) return labelCompare;
  return a.path.localeCompare(b.path, undefined, { sensitivity: 'base' });
};

const cloneMetadata = (metadata: WorktreeMetadata): WorktreeMetadata => ({
  ...metadata,
  path: normalizePath(metadata.path) ?? metadata.path,
  projectDirectory: normalizePath(metadata.projectDirectory) ?? metadata.projectDirectory,
  worktreeRoot: normalizePath(metadata.worktreeRoot ?? metadata.path) ?? metadata.worktreeRoot,
});

export const refreshProjectWorktreeTopology = async (
  project: ProjectRef,
  currentWorktree: WorktreeMetadata | null,
  deps: WorktreeTopologyRefreshDependencies,
): Promise<WorktreeMetadata[]> => {
  const runtimeKey = deps.getRuntimeKey();
  const normalizedProjectPath = normalizePath(project.path);
  if (!normalizedProjectPath) throw new Error('Unable to resolve worktree project');

  const refreshedWorktrees = await deps.listProjectWorktrees(project, { force: true });
  if (deps.getRuntimeKey() !== runtimeKey) throw new Error('Runtime changed during worktree refresh');

  const currentProjects = deps.getCurrentProjects();
  const currentProject = currentProjects.find((candidate) => candidate.id === project.id) ?? null;
  if (!currentProject || normalizePath(currentProject.path ?? null) !== normalizedProjectPath) {
    throw new Error('Project removed during worktree refresh');
  }

  const currentRawScope = ensureRawWorktreesByProjectScope({
    rawWorktreesByProjectRef: deps.rawWorktreesByProjectRef,
    publishedWorktreesByProject: deps.getPublishedWorktreesByProject(),
    runtimeKey,
  });
  const nextProjectWorktrees = refreshedWorktrees.map((worktree) => cloneMetadata(worktree));
  nextProjectWorktrees.sort(compareWorktreesByLabel);

  const nextRawTopology = replaceRepositoryWorktrees(
    currentRawScope.worktreesByProject,
    normalizedProjectPath,
    nextProjectWorktrees,
    currentWorktree?.projectDirectory,
  );

  markRawWorktreesByProjectMutation(deps.rawWorktreesByProjectRef, runtimeKey);
  deps.rawWorktreesByProjectRef.current = {
    runtimeKey,
    revision: deps.rawWorktreesByProjectRef.current.revision,
    worktreesByProject: nextRawTopology,
  };

  const publishedWorktreesByProject = deps.getPublishedWorktreesByProject();
  const partitionedWorktreesByProject = preserveClientTrackedWorktreeStatus(
    deps.partitionWorktreesByRegisteredProject(currentProjects, nextRawTopology),
    publishedWorktreesByProject,
  );
  const allWorktrees = [...partitionedWorktreesByProject.values()].flat();
  deps.recordWorktreesSeen(allWorktrees.map((worktree) => worktree.path), deps.now());
  if (!deps.worktreeMapsEqual(partitionedWorktreesByProject, publishedWorktreesByProject)) {
    deps.publishTopology({
      availableWorktrees: allWorktrees,
      availableWorktreesByProject: partitionedWorktreesByProject,
    });
  }
  return nextProjectWorktrees;
};

type RequestRediscovery = () => void;

export type RawWorktreesByProjectScope = {
  runtimeKey: string | null;
  revision: number;
  worktreesByProject: Map<string, WorktreeMetadata[]>;
};

export const markRawWorktreesByProjectMutation = (
  rawWorktreesByProjectRef: { current: RawWorktreesByProjectScope },
  runtimeKey: string,
): number => {
  if (rawWorktreesByProjectRef.current.runtimeKey !== runtimeKey) {
    return rawWorktreesByProjectRef.current.revision;
  }
  rawWorktreesByProjectRef.current = {
    ...rawWorktreesByProjectRef.current,
    revision: rawWorktreesByProjectRef.current.revision + 1,
  };
  return rawWorktreesByProjectRef.current.revision;
};

const cloneWorktreesByProject = (
  worktreesByProject: ReadonlyMap<string, WorktreeMetadata[]>,
): Map<string, WorktreeMetadata[]> => {
  return new Map(
    [...worktreesByProject.entries()].map(([projectPath, worktrees]) => [projectPath, worktrees.map((worktree) => cloneMetadata(worktree))]),
  );
};

export const ensureRawWorktreesByProjectScope = (args: {
  rawWorktreesByProjectRef: { current: RawWorktreesByProjectScope };
  publishedWorktreesByProject: Map<string, WorktreeMetadata[]>;
  runtimeKey: string;
}): RawWorktreesByProjectScope => {
  const shouldReseed = args.rawWorktreesByProjectRef.current.runtimeKey !== args.runtimeKey
    || (args.rawWorktreesByProjectRef.current.worktreesByProject.size === 0 && args.publishedWorktreesByProject.size > 0);

  if (shouldReseed) {
    args.rawWorktreesByProjectRef.current = {
      runtimeKey: args.runtimeKey,
      revision: args.rawWorktreesByProjectRef.current.runtimeKey === args.runtimeKey
        ? args.rawWorktreesByProjectRef.current.revision
        : 0,
      worktreesByProject: cloneWorktreesByProject(args.publishedWorktreesByProject),
    };
  }

  return args.rawWorktreesByProjectRef.current;
};

export const commitDiscoveredRawWorktreesByProject = (args: {
  rawWorktreesByProjectRef: { current: RawWorktreesByProjectScope };
  runtimeKey: string;
  capturedRevision: number;
  nextRawWorktreesByProject: Map<string, WorktreeMetadata[]>;
  publishedWorktreesByProject: Map<string, WorktreeMetadata[]>;
  partitionWorktreesByRegisteredProject: WorktreeTopologyRefreshDependencies['partitionWorktreesByRegisteredProject'];
  projects: ReadonlyArray<Pick<ProjectRef, 'id' | 'path'>>;
  worktreeMapsEqual: WorktreeTopologyRefreshDependencies['worktreeMapsEqual'];
  recordWorktreesSeen: WorktreeTopologyRefreshDependencies['recordWorktreesSeen'];
  publishTopology: WorktreeTopologyRefreshDependencies['publishTopology'];
  requestRediscovery: RequestRediscovery;
  now: () => number;
}): boolean => {
  if (args.rawWorktreesByProjectRef.current.runtimeKey !== args.runtimeKey) {
    return false;
  }
  if (args.rawWorktreesByProjectRef.current.revision !== args.capturedRevision) {
    args.requestRediscovery();
    return false;
  }
  const partitionedWorktreesByProject = args.partitionWorktreesByRegisteredProject(args.projects, args.nextRawWorktreesByProject);
  const allWorktrees = [...partitionedWorktreesByProject.values()].flat();
  args.recordWorktreesSeen(allWorktrees.map((worktree) => worktree.path), args.now());
  args.rawWorktreesByProjectRef.current = {
    runtimeKey: args.runtimeKey,
    revision: args.capturedRevision,
    worktreesByProject: new Map(args.nextRawWorktreesByProject),
  };
  if (!args.worktreeMapsEqual(partitionedWorktreesByProject, args.publishedWorktreesByProject)) {
    args.publishTopology({
      availableWorktrees: allWorktrees,
      availableWorktreesByProject: partitionedWorktreesByProject,
    });
  }
  return true;
};
