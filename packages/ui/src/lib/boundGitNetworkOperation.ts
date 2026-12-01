import type { GitAPI, GitNetworkContext, GitNetworkOperation, GitNetworkOperationPlan, GitNetworkOperationRequest, GitRemote } from '@/lib/api/types';
import { gitOperationRecoveryOwner, isCompleteSyncSuccess } from '@/lib/gitOperationRecovery';
import { captureRuntimeInstance, getRuntimeKey } from '@/lib/runtime-switch';

type GitNetworkAction = 'fetch' | 'pull' | 'push' | 'sync';
type PlannedGit = Pick<GitAPI, 'planNetworkOperation' | 'executeNetworkOperation' | 'getNetworkOperation'>;

export type GitOperationRead = {
  runtimeKey: string;
  operation: GitNetworkOperation;
  availability: 'available' | 'unavailable';
};

export class GitOperationResultError extends Error {
  constructor(readonly read: GitOperationRead, message?: string) {
    super(message ?? (read.availability === 'available' && 'error' in read.operation
      ? read.operation.error.message
      : read.availability === 'unavailable' ? 'operation-unavailable' : 'operation-result'));
    this.name = 'GitOperationResultError';
  }
}

const acceptOperation = (read: GitOperationRead, operation: GitNetworkOperation): GitOperationRead => {
  const unavailable = { ...read, availability: 'unavailable' } as const;
  if (getRuntimeKey() !== read.runtimeKey || operation.runtimeIdentity.id !== read.operation.runtimeIdentity.id
    || operation.runtimeIdentity.platform !== read.operation.runtimeIdentity.platform) {
    throw new GitOperationResultError(unavailable, 'stale-runtime');
  }
  if (operation.operationId !== read.operation.operationId || JSON.stringify(operation.target) !== JSON.stringify(read.operation.target)
    || read.operation.completedSteps.some((step) => !operation.completedSteps.includes(step))
    || (operation.state === 'succeeded' && operation.target.operation === 'sync' && !isCompleteSyncSuccess(operation.stepResults))) {
    throw new GitOperationResultError(unavailable, 'invalid-terminal-state');
  }
  return { ...read, operation, availability: 'available' };
};

const executePlan = async (
  git: PlannedGit, plan: GitNetworkOperationPlan, runtime: string, isCurrent: () => boolean, onOperation?: (read: GitOperationRead) => void,
): Promise<Extract<GitNetworkOperation, { state: 'succeeded' }>> => {
  let read: GitOperationRead = { runtimeKey: runtime, operation: plan, availability: 'available' };
  if (!isCurrent()) throw new GitOperationResultError({ ...read, availability: 'unavailable' }, 'stale-runtime');
  try {
    const operation = await git.executeNetworkOperation(plan.operationId);
    if (!isCurrent()) throw new GitOperationResultError({ ...read, availability: 'unavailable' }, 'stale-runtime');
    read = acceptOperation(read, operation);
  } catch (error) {
    if (error instanceof GitOperationResultError) {
      onOperation?.(error.read);
      throw error;
    }
    read = { ...read, availability: 'unavailable' };
    if (isCurrent()) {
      try {
        const operation = await git.getNetworkOperation(plan.operationId);
        if (isCurrent()) read = acceptOperation(read, operation);
      } catch { /* Keep the reference if no result can be verified. */ }
    }
  }
  onOperation?.(read);
  try { await gitOperationRecoveryOwner.complete(read, isCurrent); } catch {
    throw new GitOperationResultError(read, 'operation-storage');
  }
  if (read.availability === 'unavailable' || read.operation.state !== 'succeeded') throw new GitOperationResultError(read);
  return read.operation;
};

type CloneRequest = Extract<GitNetworkOperationRequest, { operation: 'clone' }>;
type CloneTransport<T = CloneRequest> = T extends CloneRequest
  ? Pick<T, Exclude<keyof T, 'operation' | 'destinationPath' | 'remoteUrl' | 'gitIdentityId' | 'auxiliaryGrants'>>
  : never;

export const runGitClone = async ({
  destinationPath, git, gitIdentityId, remoteUrl, selection, signal, onOperation,
}: {
  destinationPath: string;
  git: PlannedGit & Pick<GitAPI, 'cancelNetworkOperation'>;
  gitIdentityId?: string;
  remoteUrl: string;
  selection: CloneTransport;
  signal?: AbortSignal;
  onOperation?: (read: GitOperationRead) => void;
}): Promise<{ status: 'succeeded' | 'setup-required' | 'cancelled' }> => {
  const runtime = getRuntimeKey();
  if (signal?.aborted) return { status: 'cancelled' };
  const request: GitNetworkOperationRequest = { operation: 'clone', remoteUrl, destinationPath, ...selection };
  if (gitIdentityId) request.gitIdentityId = gitIdentityId;
  const isCurrent = captureRuntimeInstance();
  const plan = await gitOperationRecoveryOwner.plan(git, request, runtime, isCurrent);
  const planned: GitOperationRead = { runtimeKey: runtime, operation: plan, availability: 'available' };
  onOperation?.(planned);
  if (!isCurrent()) throw new Error('stale-runtime');
  const cancel = () => {
    if (isCurrent()) void git.cancelNetworkOperation(plan.operationId).catch(() => {});
  };
  if (signal?.aborted) {
    const read = acceptOperation(planned, await git.cancelNetworkOperation(plan.operationId));
    onOperation?.(read);
    await gitOperationRecoveryOwner.complete(read, isCurrent);
    return { status: 'cancelled' };
  }
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    await executePlan(git, plan, runtime, isCurrent, onOperation);
    return { status: 'succeeded' };
  } catch (error) {
    if (error instanceof GitOperationResultError && error.read.availability === 'available') {
      const result = error.read.operation;
      if (result.state === 'partial' && result.target.operation === 'clone' && result.completedSteps.includes('checked-out')) {
        return { status: 'setup-required' };
      }
      if (result.state === 'cancelled') return { status: 'cancelled' };
    }
    throw error;
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
};

type GitNetworkSelection = {
  action: GitNetworkAction;
  directory: string;
  remoteName: string;
  current: string;
  tracking: string | null;
  fetchRef?: { sourceRef: string; destinationRef: string };
  displayedRemote?: Pick<GitRemote, 'fetchUrl' | 'pushUrl'>;
};

export const buildGitNetworkRequest = ({
  action, context, directory, remoteName, current, tracking, fetchRef, displayedRemote,
}: GitNetworkSelection & { context: GitNetworkContext }): GitNetworkOperationRequest => {
  const { repositoryId, bindingRevision, configRevision } = context;
  const repository = { directory, repositoryId, bindingRevision, configRevision };
  const remote = context.remotes.find(({ name }) => name === remoteName);
  if (!remote) throw new Error('remote-not-configured');
  if (displayedRemote && (displayedRemote.fetchUrl !== remote.fetch.displayUrl || displayedRemote.pushUrl !== remote.push.displayUrl)) {
    throw new Error('publish-selection-stale');
  }
  const endpoint = ({ transportMode, ...address }: typeof remote.fetch) => ({
    remote: { name: remote.name, endpoint: address }, transportMode,
  });
  const fetch = endpoint(remote.fetch);
  if (action === 'fetch') {
    return fetchRef
      ? { operation: 'fetch', fetchScope: 'ref', ...repository, ...fetch, ...fetchRef }
      : { operation: 'fetch', fetchScope: 'remote', ...repository, ...fetch };
  }
  if (!current || current === 'HEAD') throw new Error('branch-required');
  const prefix = `${remoteName}/`;
  if (tracking && !tracking.startsWith(prefix)) throw new Error('tracking-remote-mismatch');
  const upstream = tracking?.slice(prefix.length);
  const localRef = `refs/heads/${current}`;
  const push = endpoint(remote.push);
  if (action === 'push') {
    if (push.transportMode === 'anonymous') throw new Error('anonymous-read-only');
    return {
      operation: 'push', ...repository, ...push, sourceRef: localRef,
      destinationRef: `refs/heads/${upstream || current}`, configureUpstream: !tracking,
    };
  }
  if (!upstream) throw new Error('tracking-required');
  const upstreamRef = `refs/heads/${upstream}`;
  if (action === 'pull') {
    return { operation: 'pull', ...repository, ...fetch, sourceRef: upstreamRef, destinationRef: localRef };
  }
  if (push.transportMode === 'anonymous') throw new Error('anonymous-read-only');
  return {
    operation: 'sync', ...repository,
    fetch: { ...fetch, sourceRef: upstreamRef, destinationRef: `refs/remotes/${remoteName}/${upstream}` },
    pull: { destinationRef: localRef },
    push: { ...push, sourceRef: localRef, destinationRef: upstreamRef },
  };
};

export const runGitNetworkOperation = async ({
  git, onOperation, ...selection
}: GitNetworkSelection & {
  git: PlannedGit & Pick<GitAPI, 'getNetworkContext' | 'getGitStatus'>;
  onOperation?: (read: GitOperationRead) => void;
}): Promise<GitNetworkOperation> => {
  const runtime = getRuntimeKey();
  const isCurrent = captureRuntimeInstance();
  const [context, status] = await Promise.all([
    git.getNetworkContext(selection.directory),
    selection.action === 'fetch' ? null : git.getGitStatus(selection.directory, { fresh: true }),
  ]);
  if (!isCurrent()) throw new Error('stale-runtime');
  if (status && (status.current !== selection.current || status.tracking !== selection.tracking)) {
    throw new Error('publish-selection-stale');
  }
  const request = buildGitNetworkRequest({ ...selection, context });
  const plan = await gitOperationRecoveryOwner.plan(git, request, runtime, isCurrent);
  onOperation?.({ runtimeKey: runtime, operation: plan, availability: 'available' });
  return executePlan(git, plan, runtime, isCurrent, onOperation);
};
