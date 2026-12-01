import type { ExternalToast } from 'sonner';
import type { DeletePreview, SessionTarget } from '@pialo/contracts';
import type { Session } from '@/lib/pi/model';
import { toast } from '@/components/ui';
import {
  cancelSessionDeletion,
  detachSessionSubsessions,
  previewSessionDeletion,
  retrySessionDeletion,
  confirmSessionDeletion,
  type DeletionOutcome,
} from '@/sync/session-deletion';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { deletionNeedsConfirmation } from '@/lib/pi/host-api';
import { partitionSessionActionFailures, recordSessionActionFailure, takeSessionActionFailure } from '@/sync/session-action-failures';
import { describeSessionActionError } from './sessionActionError';
import type { I18nKey, I18nParams } from '@/lib/i18n';
import { resolveGlobalSessionDirectory, useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { readGlobalSessionLineage } from '@/stores/sessionLineage';
import { useSessionUIStore, type SessionUIState } from '@/sync/session-ui-store';
import { buildActiveSessionNode } from '../list/sessionCollection';
import type { SessionNode } from '../types';

type Translate = (key: I18nKey, params?: I18nParams) => string;

export type SessionSubtreeAction = 'archive' | 'delete';

export type SessionSubtreeStore = Pick<
  SessionUIState,
  'archiveSession' | 'archiveSessions' | 'deleteSession' | 'deleteSessions'
>;

type SessionSubtreeOutcome = {
  succeededIds: string[];
  failedIds: string[];
};

export const collectSessionSubtreeIds = (
  rootId: string,
  knownDescendantIds: readonly string[],
  includeArchived: boolean,
): string[] => {
  const ids = new Set(knownDescendantIds);
  const descendants = readGlobalSessionLineage().descendantsOf(rootId, includeArchived ? 'all' : 'activeThroughArchived');
  for (const descendant of descendants) ids.add(descendant.id);
  ids.delete(rootId);
  return [...ids];
};

export const collectParentIdDescendantIds = (root: SessionNode): string[] => {
  const ids: string[] = [];
  const visit = (node: SessionNode): void => {
    for (const child of node.children) {
      if (child.session.parentID !== node.session.id) continue;
      ids.push(child.session.id);
      visit(child);
    }
  };
  visit(root);
  return ids;
};

export const hasSubsessionsToChooseFor = (descendantCount: number, previewSubsessionCount: number): boolean => (
  descendantCount > 0 || previewSubsessionCount > 0
);

export const affectedSubsessionCountOf = (rootIds: readonly string[], scope: 'active' | 'all' = 'active'): number => {
  const selected = new Set(rootIds);
  const descendants = new Set<string>();
  for (const rootId of rootIds) {
    for (const descendant of readGlobalSessionLineage().descendantsOf(rootId, scope)) {
      if (!selected.has(descendant.id)) descendants.add(descendant.id);
    }
  }
  return descendants.size;
};

export const deletionRootsOf = (ids: readonly string[]): SessionTarget[] => {
  const { entityById } = useGlobalSessionsStore.getState();
  const wanted = new Set(ids);
  const belowAnotherTarget = (sessionId: string): boolean => {
    for (let parent = entityById.get(sessionId)?.parentID; parent; parent = entityById.get(parent)?.parentID) {
      if (wanted.has(parent)) return true;
    }
    return false;
  };
  return ids
    .filter((sessionId) => !belowAnotherTarget(sessionId))
    .map((sessionId) => {
      const session = entityById.get(sessionId);
      return { sessionId, directory: (session ? resolveGlobalSessionDirectory(session) : null) ?? '' };
    });
};

export type DeletionFlowState =
  | { phase: 'idle' }
  | { phase: 'previewing'; roots: SessionTarget[] }
  | { phase: 'ready'; roots: SessionTarget[]; preview: DeletePreview; changed: boolean }
  | { phase: 'deleting'; roots: SessionTarget[]; preview: DeletePreview; changed: boolean }
  | { phase: 'failed'; roots: SessionTarget[]; error: unknown };

export type SubsessionPolicy = 'detach' | 'cascade';

export interface DeletionFlow {
  open: (roots: SessionTarget[]) => Promise<DeletionFlowState>;
  confirm: (subsessionPolicy?: 'delete' | 'detach') => Promise<DeletionOutcome>;
  close: () => void;
  read: () => DeletionFlowState;
  subscribe: (listener: () => void) => () => void;
}

export function createDeletionFlow(dependencies: {
  preview: (roots: SessionTarget[]) => Promise<DeletePreview>;
  confirm: (input: {
    roots: SessionTarget[];
    version: string;
    targets: readonly SessionTarget[];
    subsessionPolicy?: 'delete' | 'detach';
  }) => Promise<DeletionOutcome>;
}): DeletionFlow {
  let state: DeletionFlowState = { phase: 'idle' };
  const listeners = new Set<() => void>();
  let revision = 0;
  const set = (next: DeletionFlowState): void => {
    state = next;
    for (const listener of listeners) listener();
  };
  const open = async (roots: SessionTarget[], changed = false): Promise<DeletionFlowState> => {
    const current = ++revision;
    set({ phase: 'previewing', roots });
    try {
      const preview = await dependencies.preview(roots);
      if (current === revision) set({ phase: 'ready', roots, preview, changed });
    } catch (error) {
      if (current === revision) set({ phase: 'failed', roots, error });
    }
    return state;
  };
  const close = (): void => {
    revision += 1;
    set({ phase: 'idle' });
  };
  const confirm = async (subsessionPolicy?: 'delete' | 'detach'): Promise<DeletionOutcome> => {
    if (state.phase !== 'ready') return { kind: 'failed', error: new Error('The sessions to delete are not known yet') };
    const { roots, preview, changed } = state;
    set({ phase: 'deleting', roots, preview, changed });
    const policy = subsessionPolicy === undefined ? {} : { subsessionPolicy };
    const outcome = await dependencies.confirm({ roots, version: preview.version, targets: preview.sessions, ...policy });
    if (outcome.kind === 'changed') await open(roots, true);
    else if (outcome.kind === 'deleted') close();
    else if (outcome.kind === 'refused' || outcome.kind === 'failed') {
      set({ phase: 'failed', roots, error: outcome.kind === 'refused' ? new Error(outcome.message) : outcome.error });
    } else set({ phase: 'ready', roots, preview, changed });
    return outcome;
  };
  return {
    open,
    confirm,
    close,
    read: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

export const openDeletionFlow = (sessionIds: readonly string[]): DeletionFlow => {
  const flow = createDeletionFlow({ preview: previewSessionDeletion, confirm: confirmSessionDeletion });
  void flow.open(deletionRootsOf(sessionIds).filter((root) => root.directory.length > 0));
  return flow;
};

export const confirmDeletionFlow = async (
  flow: DeletionFlow,
  t: Translate,
  subsessionPolicy?: 'delete' | 'detach',
): Promise<DeletionOutcome> => {
  const outcome = await flow.confirm(subsessionPolicy);
  if (outcome.kind !== 'changed') reportDeletionOutcome(outcome, t);
  return outcome;
};

export const reportDeletionOutcome = (outcome: DeletionOutcome, t: Translate): void => {
  if (outcome.kind === 'deleted' || outcome.kind === 'partial') {
    const count = outcome.deletedIds.length;
    if (count > 0) {
      toast.success(count === 1
        ? t('sessions.sidebar.bulkActions.deletedSingle', { count })
        : t('sessions.sidebar.bulkActions.deletedPlural', { count }));
    }
  }
  if (outcome.kind === 'partial') {
    toast.error(t('sessions.sidebar.dialogs.deleteSession.partial', { pending: outcome.pendingIds.length }), deletionRetryOptions(outcome.batchId, t));
  } else if (outcome.kind === 'refused') {
    toast.error(t('sessions.sidebar.session.delete.error'), { description: outcome.message });
  } else if (outcome.kind === 'failed') {
    toast.error(t('sessions.sidebar.session.delete.error'));
  }
};

export const buildActiveSessionTreeFromCache = (root: Session): SessionNode => {
  const childrenByParentId = new Map<string, Session[]>();
  for (const session of readGlobalSessionLineage().descendantsOf(root.id, 'active')) {
    const parentId = session.parentID;
    if (!parentId) continue;
    const siblings = childrenByParentId.get(parentId) ?? [];
    siblings.push(session);
    childrenByParentId.set(parentId, siblings);
  }
  return buildActiveSessionNode(childrenByParentId, root);
};

export const collectSessionMoveDescendants = (root: Session, knownDescendants: readonly Session[]): Session[] => {
  const descendants = new Map(knownDescendants.map((session) => [session.id, session]));
  for (const descendant of readGlobalSessionLineage().descendantsOf(root.id, 'active')) {
    if (!descendants.has(descendant.id)) descendants.set(descendant.id, descendant);
  }
  descendants.delete(root.id);
  return [...descendants.values()];
};

const failureDescription = (ids: readonly string[], t: Translate): { description: string } | undefined => {
  const error = takeSessionActionFailure(ids);
  return error ? { description: describeSessionActionError(error, t) } : undefined;
};

const reportWhenSettled = (pending: Promise<DeletionOutcome>, t: Translate): void => {
  void pending.then((outcome) => reportDeletionOutcome(outcome, t)).catch(() => undefined);
};

export const deletionRetryOptions = (batchId: string, t: Translate): ExternalToast => ({
  action: {
    label: t('sessions.sidebar.dialogs.deleteSession.retry'),
    onClick: () => { reportWhenSettled(retrySessionDeletion(batchId), t); },
  },
  cancel: {
    label: t('sessions.sidebar.dialogs.deleteSession.keep'),
    onClick: () => { reportWhenSettled(cancelSessionDeletion(batchId), t); },
  },
});

const deleteFailureOptions = (ids: readonly string[], t: Translate): ExternalToast => failureDescription(ids, t) ?? {};

export const undoArchive = async (
  archivedIds: readonly string[],
  reopenId: string | null,
  runtimeKey: string,
  t: Translate,
): Promise<void> => {
  const { restoredIds, failedIds } = await useSessionUIStore.getState()
    .unarchiveSessions([...archivedIds], { expectedRuntimeKey: runtimeKey, undo: true });
  if (failedIds.length > 0) {
    toast.error(t('sessions.sidebar.session.restore.error'), failureDescription(failedIds, t));
  }
  if (!reopenId || !restoredIds.includes(reopenId)) return;
  const ui = useSessionUIStore.getState();
  if (ui.currentSessionId !== null || getRuntimeKey() !== runtimeKey) return;
  const session = useGlobalSessionsStore.getState().entityById.get(reopenId);
  if (session) ui.setCurrentSession(reopenId, resolveGlobalSessionDirectory(session));
};

export const archiveUndoToastOptions = (
  archivedIds: readonly string[],
  reopenId: string | null,
  t: Translate,
): ExternalToast => {
  const runtimeKey = getRuntimeKey();
  return {
    action: {
      label: t('sessions.sidebar.session.archive.undo'),
      onClick: () => { void undoArchive(archivedIds, reopenId, runtimeKey, t); },
    },
  };
};

export type RunSessionSubtreeActionOptions = {
  onConfirmationRequired?: (sessionIds: string[]) => void;
  subsessionPolicy?: SubsessionPolicy | undefined;
  detachSubsessions?: ((roots: SessionTarget[]) => Promise<string[]>) | undefined;
};

export const runSessionSubtreeAction = async (
  action: SessionSubtreeAction,
  session: Session,
  descendantIds: readonly string[],
  store: SessionSubtreeStore,
  t: Translate,
  options?: RunSessionSubtreeActionOptions,
): Promise<SessionSubtreeOutcome> => {
  const hardDelete = action === 'delete';
  const reopenId = useSessionUIStore.getState().currentSessionId === session.id ? session.id : null;
  if (descendantIds.length === 0) {
    const success = hardDelete
      ? await store.deleteSession(session.id)
      : await store.archiveSession(session.id);
    if (success) {
      if (hardDelete) toast.success(t('sessions.sidebar.session.delete.success'));
      else toast.success(t('sessions.sidebar.session.archive.success'), archiveUndoToastOptions([session.id], reopenId, t));
      return { succeededIds: [session.id], failedIds: [] };
    }
    if (hardDelete && options?.onConfirmationRequired) {
      const { matched } = partitionSessionActionFailures([session.id], deletionNeedsConfirmation);
      if (matched.length > 0) {
        options.onConfirmationRequired(matched);
        return { succeededIds: [], failedIds: matched };
      }
    }
    toast.error(hardDelete
      ? t('sessions.sidebar.session.delete.error')
      : t('sessions.sidebar.session.archive.error'), failureDescription([session.id], t));
    return { succeededIds: [], failedIds: [session.id] };
  }

  const ids = [session.id, ...descendantIds];
  if (hardDelete) {
    const { deletedIds, failedIds } = await store.deleteSessions(ids);
    const noConfirmationIds: string[] = [];
    const { matched: confirmationIds, remaining: realFailedIds } = options?.onConfirmationRequired
      ? partitionSessionActionFailures(failedIds, deletionNeedsConfirmation)
      : { matched: noConfirmationIds, remaining: failedIds };
    if (deletedIds.length > 0 && realFailedIds.length === 0 && confirmationIds.length === 0) {
      const totalDeleted = deletedIds.length;
      toast.success(totalDeleted === 1
        ? t('sessions.sidebar.bulkActions.deletedSingle', { count: totalDeleted })
        : t('sessions.sidebar.bulkActions.deletedPlural', { count: totalDeleted }));
    } else {
      if (deletedIds.length > 0) {
        toast.success(deletedIds.length === 1
          ? t('sessions.sidebar.bulkActions.deletedSingle', { count: deletedIds.length })
          : t('sessions.sidebar.bulkActions.deletedPlural', { count: deletedIds.length }));
      }
      if (realFailedIds.length > 0) {
        toast.error(t('sessions.sidebar.session.delete.error'), deleteFailureOptions(realFailedIds, t));
      }
      if (confirmationIds.length > 0) options?.onConfirmationRequired?.(confirmationIds);
    }
    return { succeededIds: deletedIds, failedIds };
  }

  let archiveIds = ids;
  if (options?.subsessionPolicy === 'detach') {
    const directory = resolveGlobalSessionDirectory(session) ?? '';
    if (directory.length === 0) {
      toast.error(t('sessions.sidebar.session.archive.error'));
      return { succeededIds: [], failedIds: [session.id] };
    }
    try {
      await (options.detachSubsessions ?? detachSessionSubsessions)([{ sessionId: session.id, directory }]);
      archiveIds = [session.id];
    } catch (error) {
      recordSessionActionFailure(session.id, error instanceof Error ? error : new Error(String(error)));
      toast.error(t('sessions.sidebar.session.archive.error'), failureDescription([session.id], t));
      return { succeededIds: [], failedIds: [session.id] };
    }
  }
  const { archivedIds, failedIds } = await store.archiveSessions(archiveIds);
  if (archivedIds.length > 0) {
    toast.success(archivedIds.length === 1
      ? t('sessions.sidebar.bulkActions.archivedSingle', { count: archivedIds.length })
      : t('sessions.sidebar.bulkActions.archivedPlural', { count: archivedIds.length }),
    archiveUndoToastOptions(archivedIds, reopenId, t));
  }
  if (failedIds.length > 0) {
    toast.error(failedIds.length === 1
      ? t('sessions.sidebar.bulkActions.failedArchiveSingle', { count: failedIds.length })
      : t('sessions.sidebar.bulkActions.failedArchivePlural', { count: failedIds.length }), failureDescription(failedIds, t));
  }
  return { succeededIds: archivedIds, failedIds };
};
