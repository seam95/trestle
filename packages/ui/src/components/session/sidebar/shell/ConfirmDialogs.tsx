import React from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useI18n } from '@/lib/i18n';
import { affectedSubsessionCountOf, hasSubsessionsToChooseFor, type DeletionFlow, type SubsessionPolicy } from '../sessions/sessionSubtreeActions';
import { useDeletionScope, type DeleteSessionConfirmState } from '../sessions/useSessionActions';

export type { DeleteSessionConfirmState };

const SCOPE_LIST_LIMIT = 5;

export const SubsessionPolicyChoice: React.FC<{
  value: SubsessionPolicy;
  hardDelete: boolean;
  onChange: (next: SubsessionPolicy) => void;
}> = ({ value, hardDelete, onChange }) => {
  const { t } = useI18n();
  const options: Array<{ policy: SubsessionPolicy; label: string }> = hardDelete
    ? [
      { policy: 'detach', label: t('sessions.sidebar.dialogs.deleteSession.policyDetach') },
      { policy: 'cascade', label: t('sessions.sidebar.dialogs.deleteSession.policyDelete') },
    ]
    : [
      { policy: 'cascade', label: t('sessions.sidebar.dialogs.archiveSession.policyTogether') },
      { policy: 'detach', label: t('sessions.sidebar.dialogs.archiveSession.policyDetach') },
    ];
  return (
    <div className="space-y-2" role="radiogroup">
      {options.map((option) => (
        <label key={option.policy} className="flex cursor-pointer items-start gap-2 typography-meta text-foreground">
          <input
            type="radio"
            name="session-subsession-policy"
            className="mt-0.5"
            checked={value === option.policy}
            onChange={() => onChange(option.policy)}
          />
          <span>{option.label}</span>
        </label>
      ))}
    </div>
  );
};

export const DeletionScope: React.FC<{ flow: DeletionFlow | null }> = ({ flow }) => {
  const { t } = useI18n();
  const { state, subsessions, known } = useDeletionScope(flow);
  return (
    <div className="min-w-0 space-y-1">
      {state.phase === 'previewing' ? (
        <p className="typography-meta text-muted-foreground">{t('sessions.sidebar.dialogs.deleteSession.previewing')}</p>
      ) : null}
      {state.phase === 'failed' ? (
        <div className="flex items-center justify-between gap-2">
          <p className="typography-micro text-[var(--status-error)]">{t('sessions.sidebar.dialogs.deleteSession.previewFailed')}</p>
          {flow ? (
            <button
              type="button"
              onClick={() => void flow.open(state.roots)}
              className="shrink-0 typography-micro font-medium text-foreground underline underline-offset-2 hover:text-foreground/80 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              {t('sessions.sidebar.dialogs.deleteSession.retry')}
            </button>
          ) : null}
        </div>
      ) : null}
      {state.phase === 'ready' && state.changed ? (
        <p className="typography-micro text-[var(--status-warning)]">{t('sessions.sidebar.dialogs.deleteSession.scopeChanged')}</p>
      ) : null}
      {known && subsessions.length > 0 ? (
        <>
          <p className="typography-meta text-foreground">
            {subsessions.length === 1
              ? t('sessions.sidebar.dialogs.deleteSession.subsessionsOne')
              : t('sessions.sidebar.dialogs.deleteSession.subsessionsMany', { count: subsessions.length })}
          </p>
          <ul className="max-h-32 overflow-y-auto typography-micro text-muted-foreground">
            {subsessions.slice(0, SCOPE_LIST_LIMIT).map((session) => (
              <li key={session.sessionId} className="truncate" dir="auto">
                {session.title || session.sessionId}
                {session.archived ? ` · ${t('sessions.sidebar.dialogs.deleteSession.archivedTag')}` : ''}
              </li>
            ))}
          </ul>
          {subsessions.length > SCOPE_LIST_LIMIT ? (
            <p className="typography-micro text-muted-foreground">{t('sessions.sidebar.dialogs.deleteSession.more', { count: subsessions.length - SCOPE_LIST_LIMIT })}</p>
          ) : null}
        </>
      ) : null}
    </div>
  );
};

export function SessionDeleteConfirmDialog(props: {
  value: DeleteSessionConfirmState;
  setValue: (next: DeleteSessionConfirmState) => void;
  onConfirm: () => Promise<void> | void;
}): React.ReactNode {
  const { t } = useI18n();
  const { value, setValue, onConfirm } = props;
  const untitledSession = t('sessions.sidebar.session.untitled');
  const flow = value?.flow ?? null;
  const { state: scope, ready, subsessions } = useDeletionScope(flow);
  const policy = value?.subsessionPolicy ?? (value?.archivedBucket ? 'detach' : 'cascade');
  const offerPolicy = subsessions.length > 0;
  const archived = value?.archivedBucket === true;
  const sessionTitle = value?.session.title || untitledSession;
  const description = value?.archivedBucket
    ? (subsessions.length > 0
      ? subsessions.length === 1
        ? t('sessions.sidebar.dialogs.deleteSession.withOneSubtask', { sessionTitle, count: subsessions.length })
        : t('sessions.sidebar.dialogs.deleteSession.withManySubtasks', { sessionTitle, count: subsessions.length })
      : t('sessions.sidebar.dialogs.deleteSession.single', { sessionTitle }))
    : (subsessions.length > 0
      ? subsessions.length === 1
        ? t('sessions.sidebar.dialogs.archiveSession.withOneSubtask', { sessionTitle, count: subsessions.length })
        : t('sessions.sidebar.dialogs.archiveSession.withManySubtasks', { sessionTitle, count: subsessions.length })
      : t('sessions.sidebar.dialogs.archiveSession.single', { sessionTitle }));

  return (
    <Dialog open={Boolean(value)} onOpenChange={(open) => { if (!open) setValue(null); }}>
      <DialogContent showCloseButton={false} className="max-w-sm gap-5">
        <DialogHeader>
          <DialogTitle>{value?.archivedBucket
            ? t('sessions.sidebar.dialogs.deleteSession.title')
            : t('sessions.sidebar.dialogs.archiveSession.title')}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
          <DeletionScope flow={flow} />
          {value && offerPolicy ? (
            <SubsessionPolicyChoice
              value={policy}
              hardDelete={value.archivedBucket}
              onChange={(next) => setValue({ ...value, subsessionPolicy: next })}
            />
          ) : null}
        </DialogHeader>
        <DialogFooter>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setValue(null)}
              className="inline-flex h-8 items-center justify-center rounded-md border border-border px-3 typography-ui-label text-foreground hover:bg-interactive-hover/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {t('sessions.sidebar.dialogs.cancel')}
            </button>
            <button
              type="button"
              disabled={flow !== null && !ready}
              onClick={() => void onConfirm()}
              className="inline-flex h-8 items-center justify-center rounded-md bg-destructive px-3 typography-ui-label text-destructive-foreground hover:bg-destructive/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive/50 disabled:opacity-50"
            >
              {scope.phase === 'deleting'
                ? t('sessions.sidebar.dialogs.deleteSession.deleting')
                : archived ? t('sessions.sidebar.bulkActions.delete') : t('sessions.sidebar.bulkActions.archive')}
            </button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export type BulkDeleteSessionsConfirmState = {
  sessionIds: string[];
  sessionCount: number;
  archivedBucket: boolean;
  subsessionPolicy?: SubsessionPolicy;
  flow?: DeletionFlow | null;
  rootCount?: number;
} | null;

export function BulkSessionDeleteConfirmDialog(props: {
  value: BulkDeleteSessionsConfirmState;
  setValue: (next: BulkDeleteSessionsConfirmState) => void;
  onConfirm: () => Promise<void> | void;
}): React.ReactNode {
  const { t } = useI18n();
  const { value, setValue, onConfirm } = props;
  const flow = value?.flow ?? null;
  const { state: scope, ready, subsessions } = useDeletionScope(flow);
  const archived = value?.archivedBucket === true;
  const n = (archived ? value?.rootCount : value?.sessionCount) ?? 0;
  const policy = value?.subsessionPolicy ?? (archived ? 'detach' : 'cascade');
  const affectedSubsessions = affectedSubsessionCountOf(value?.sessionIds ?? [], archived ? 'all' : 'active');
  const offerPolicy = value !== null && hasSubsessionsToChooseFor(affectedSubsessions, subsessions.length);
  const title = archived
    ? (n === 1
      ? t('sessions.sidebar.dialogs.deleteSession.title')
      : t('sessions.sidebar.dialogs.deleteSessions.title'))
    : (n === 1
      ? t('sessions.sidebar.dialogs.archiveSession.title')
      : t('sessions.sidebar.dialogs.archiveSessions.title'));
  const description = archived
    ? (n === 1
      ? t('sessions.sidebar.dialogs.deleteSessions.singleDescription', { count: n })
      : t('sessions.sidebar.dialogs.deleteSessions.pluralDescription', { count: n }))
    : (n === 1
      ? t('sessions.sidebar.dialogs.archiveSessions.singleDescription', { count: n })
      : t('sessions.sidebar.dialogs.archiveSessions.pluralDescription', { count: n }));

  return (
    <Dialog open={Boolean(value)} onOpenChange={(open) => { if (!open) setValue(null); }}>
      <DialogContent showCloseButton={false} className="max-w-sm gap-5">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
          {archived ? <DeletionScope flow={flow} /> : null}
          {value && offerPolicy ? (
            <SubsessionPolicyChoice
              value={policy}
              hardDelete={archived}
              onChange={(next) => setValue({ ...value, subsessionPolicy: next })}
            />
          ) : null}
        </DialogHeader>
        <DialogFooter>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setValue(null)}
              className="inline-flex h-8 items-center justify-center rounded-md border border-border px-3 typography-ui-label text-foreground hover:bg-interactive-hover/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {t('sessions.sidebar.dialogs.cancel')}
            </button>
            <button
              type="button"
              disabled={flow !== null && !ready}
              onClick={() => void onConfirm()}
              className="inline-flex h-8 items-center justify-center rounded-md bg-destructive px-3 typography-ui-label text-destructive-foreground hover:bg-destructive/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive/50 disabled:opacity-50"
            >
              {scope.phase === 'deleting'
                ? t('sessions.sidebar.dialogs.deleteSession.deleting')
                : archived ? t('sessions.sidebar.bulkActions.delete') : t('sessions.sidebar.bulkActions.archive')}
            </button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export type DeleteFolderConfirmState = {
  scopeKey: string;
  folderId: string;
  folderName: string;
  subFolderCount: number;
  sessionCount: number;
} | null;

export function FolderDeleteConfirmDialog(props: {
  value: DeleteFolderConfirmState;
  setValue: (next: DeleteFolderConfirmState) => void;
  onConfirm: () => void;
}): React.ReactNode {
  const { t } = useI18n();
  const { value, setValue, onConfirm } = props;

  return (
    <Dialog open={Boolean(value)} onOpenChange={(open) => { if (!open) setValue(null); }}>
      <DialogContent showCloseButton={false} className="max-w-sm gap-5">
        <DialogHeader>
          <DialogTitle>{t('sessions.sidebar.dialogs.deleteFolder.title')}</DialogTitle>
          <DialogDescription>
            {value && (value.subFolderCount > 0 || value.sessionCount > 0)
              ? value.subFolderCount > 0
                ? value.subFolderCount === 1
                  ? t('sessions.sidebar.dialogs.deleteFolder.withOneSubfolder', {
                    folderName: value.folderName,
                    count: value.subFolderCount,
                  })
                  : t('sessions.sidebar.dialogs.deleteFolder.withManySubfolders', {
                    folderName: value.folderName,
                    count: value.subFolderCount,
                  })
                : t('sessions.sidebar.dialogs.deleteFolder.withContentsNoSubfolders', {
                  folderName: value.folderName,
                })
              : t('sessions.sidebar.dialogs.deleteFolder.single', {
                folderName: value?.folderName ?? '',
              })}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <button
            type="button"
            onClick={() => setValue(null)}
              className="inline-flex h-8 items-center justify-center rounded-md border border-border px-3 typography-ui-label text-foreground hover:bg-interactive-hover/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {t('sessions.sidebar.dialogs.cancel')}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="inline-flex h-8 items-center justify-center rounded-md bg-destructive px-3 typography-ui-label text-destructive-foreground hover:bg-destructive/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive/50"
          >
            {t('sessions.sidebar.bulkActions.delete')}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
