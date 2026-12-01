import React from 'react';
import type { Session } from '@/lib/pi/model';
import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { toast } from '@/components/ui';
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from '@/components/ui/context-menu';
import { copyTextToClipboard } from '@/lib/clipboard';
import { cn, formatDirectoryName } from '@/lib/utils';
import { useI18n } from '@/lib/i18n';
import { piClient } from '@/lib/pi/client';
import { sessionEvents } from '@/lib/sessionEvents';
import { useUIStore } from '@/stores/useUIStore';
import { useDirectoryStore } from '@/stores/useDirectoryStore';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { resolveGlobalSessionDirectory, useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { formatSessionDateLabel, normalizePath } from '@/components/session/sidebar/utils';
import { useShallow } from 'zustand/react/shallow';
import { SessionSearchInput } from '@/components/session/SessionSearchInput';
import { selectArchivedSessions, selectActiveArchiveSessions, selectArchiveParentTitles } from './archive/sessionSelectors';
import { createSessionOwnershipIndex } from '@/components/session/sidebar/sessions/sessionOwnership';
import { formatProjectLabel } from '@/components/session/sidebar/utils';
import { useProjectsStore } from '@/stores/useProjectsStore';
import { useGlobalSyncStore } from '@/sync/global-sync-store';
import { loadWorktreeArchives, useWorktreeArchivesByProject } from '@/lib/worktrees/worktreeArchive';
import { ArchivedWorktreeRow } from './archive/ArchivedWorktreeRow';
import { useWorktreeArchiveActions } from './archive/useWorktreeArchiveActions';
import { isSessionDirectoryAdmitted } from '@/sync/session-admission-rule';
import { useConversationSearch } from '@/hooks/useConversationSearch';

type ArchiveBucket = {
  key: string;
  kind: 'project' | 'other';
  label: string;
  directory: string;
  projectId?: string;
  sessions: Session[];
};

const ARCHIVE_SEARCH_LIFECYCLES: readonly ['archived'] = ['archived'];
const OTHER_BUCKET_KEY = '\u0000other';

const PAGE_SIZE = 100;

const groupByParent = (sessions: Session[]): Session[] => {
  const byParent = new Map<string, Session[]>();
  for (const session of sessions) {
    if (!session.parentID) continue;
    const siblings = byParent.get(session.parentID);
    if (siblings) siblings.push(session);
    else byParent.set(session.parentID, [session]);
  }
  const grouped: Session[] = [];
  const placedParents = new Set<string>();
  for (const session of sessions) {
    if (!session.parentID) {
      grouped.push(session);
      continue;
    }
    if (placedParents.has(session.parentID)) continue;
    placedParents.add(session.parentID);
    grouped.push(...(byParent.get(session.parentID) ?? []));
  }
  return grouped;
};

export function ArchiveSessionsView({ layout, onLeave }: {
  layout: 'page' | 'mobile';
  onLeave: () => void;
}): React.ReactNode {
  const { t } = useI18n();
  const setCurrentSession = useSessionUIStore((state) => state.setCurrentSession);
  const unarchiveSession = useSessionUIStore((state) => state.unarchiveSession);
  const homeDirectory = useDirectoryStore((state) => state.homeDirectory);
  const projects = useProjectsStore((state) => state.projects);
  const worktreesByProject = useSessionUIStore((state) => state.availableWorktreesByProject);
  const listedSessions = useGlobalSessionsStore(useShallow(selectArchivedSessions));
  const activeSessions = useGlobalSessionsStore(useShallow(selectActiveArchiveSessions));
  const parentTitlePairs = useGlobalSessionsStore(useShallow(selectArchiveParentTitles));
  const sessionsStatus = useGlobalSessionsStore((state) => state.status);
  const [selectedKey, setSelectedKey] = React.useState<string | null>(null);
  const [visibleCount, setVisibleCount] = React.useState(PAGE_SIZE);
  const [text, setText] = React.useState('');

  const labelOf = React.useCallback((directory: string): string => (
    directory ? (formatDirectoryName(directory, homeDirectory) || directory) : t('sessions.archivePage.otherProjects')
  ), [homeDirectory, t]);

  const normalizedQuery = text.toLowerCase();
  const hasSearchQuery = normalizedQuery !== '';

  const hostProjects = useGlobalSyncStore((state) => state.projects);

  const ownershipCandidates = React.useMemo(() => [...listedSessions, ...activeSessions], [activeSessions, listedSessions]);
  const ownershipProjects = React.useMemo(() => projects.flatMap((project) => {
    const normalizedPath = normalizePath(project.path);
    return normalizedPath ? [{ id: project.id, normalizedPath }] : [];
  }), [projects]);
  const ownership = React.useMemo(() => createSessionOwnershipIndex(
    ownershipCandidates,
    ownershipProjects,
    worktreesByProject,
    [],
    hostProjects,
  ), [hostProjects, ownershipCandidates, ownershipProjects, worktreesByProject]);
  const unadmittedOwnedDirectories = React.useMemo(() => [...new Set(ownershipCandidates.flatMap((session) => {
    const directory = resolveGlobalSessionDirectory(session);
    return directory && ownership.bySessionId.has(session.id) && !isSessionDirectoryAdmitted(directory, projects, worktreesByProject) ? [directory] : [];
  }))].sort().join('\n'), [ownership, ownershipCandidates, projects, worktreesByProject]);
  const [goneDirectories, setGoneDirectories] = React.useState<ReadonlySet<string>>(() => new Set());
  React.useEffect(() => {
    if (!unadmittedOwnedDirectories) return undefined;
    let current = true;
    void Promise.all(unadmittedOwnedDirectories.split('\n').map(async (directory) => (
      await piClient.getDirectoryAvailability(directory) === 'missing' ? [directory] : []
    ))).then((gone) => {
      if (current) setGoneDirectories(new Set(gone.flat()));
    });
    return () => { current = false; };
  }, [unadmittedOwnedDirectories]);

  const sortedSessions = React.useMemo(
    () => listedSessions.filter((session) => {
      const directory = resolveGlobalSessionDirectory(session);
      return isSessionDirectoryAdmitted(directory, projects, worktreesByProject)
        || Boolean(directory && goneDirectories.has(directory) && ownership.bySessionId.has(session.id));
    }).sort((a, b) => (b.time?.archived ?? 0) - (a.time?.archived ?? 0)),
    [goneDirectories, listedSessions, ownership, projects, worktreesByProject],
  );

  const parentTitles = React.useMemo(() => {
    const titles = new Map<string, string>();
    for (let index = 0; index < parentTitlePairs.length; index += 2) titles.set(parentTitlePairs[index], parentTitlePairs[index + 1]);
    return titles;
  }, [parentTitlePairs]);

  const parentTitleAbove = (rows: Session[], index: number): string | null => {
    const parentID = rows[index]?.parentID;
    if (!parentID || rows[index - 1]?.parentID === parentID) return null;
    return parentTitles.get(parentID) || t('sessions.sidebar.session.untitled');
  };

  const archivesByProject = useWorktreeArchivesByProject();
  const archiveActions = useWorktreeArchiveActions();

  React.useEffect(() => {
    for (const project of projects) void loadWorktreeArchives(project.path).catch(() => undefined);
  }, [projects]);

  const buckets = React.useMemo<ArchiveBucket[]>(() => {
    const byKey = new Map<string, ArchiveBucket>();
    const bucketFor = (key: string, create: () => Omit<ArchiveBucket, 'sessions'>): ArchiveBucket => {
      const existing = byKey.get(key);
      if (existing) return existing;
      const bucket = { ...create(), sessions: [] };
      byKey.set(key, bucket);
      return bucket;
    };
    const projectBucket = (root: string) => {
      const project = projects.find((entry) => normalizePath(entry.path) === root);
      return bucketFor(root, () => ({
        key: root,
        kind: 'project',
        label: formatProjectLabel(project?.label?.trim() || root.split('/').filter(Boolean).pop() || root),
        directory: root,
        projectId: project?.id,
      }));
    };
    for (const session of sortedSessions) {
      const _directory = normalizePath(resolveGlobalSessionDirectory(session)) ?? '';
      const projectRoot = normalizePath(ownership.bySessionId.get(session.id)?.projectRoot ?? null);
      if (projectRoot) {
        projectBucket(projectRoot).sessions.push(session);
        continue;
      }
      bucketFor(OTHER_BUCKET_KEY, () => ({ key: OTHER_BUCKET_KEY, kind: 'other', label: t('sessions.archivePage.other'), directory: '' })).sessions.push(session);
    }
    for (const [root, entry] of archivesByProject) {
      if (entry.archives.length > 0) projectBucket(root);
    }
    const order = { project: 0, other: 1 } as const;
    return [...byKey.values()].sort((a, b) => order[a.kind] - order[b.kind] || a.label.localeCompare(b.label));
  }, [archivesByProject, ownership, projects, sortedSessions, t]);

  const selectedBucket = selectedKey === null ? null : buckets.find((bucket) => bucket.key === selectedKey) ?? null;
  const selectedProject = selectedBucket?.projectId ? { id: selectedBucket.projectId, path: selectedBucket.directory } : null;
  const worktreeGroups = React.useMemo(() => {
    if (hasSearchQuery || selectedBucket?.kind !== 'project') return [];
    const listed = new Map(selectedBucket.sessions.map((session) => [session.id, session] as const));
    return (archivesByProject.get(selectedBucket.directory)?.archives ?? []).map((archive) => ({
      archive,
      sessions: groupByParent(archive.sessionIds.flatMap((id) => {
        const session = listed.get(id);
        return session ? [session] : [];
      }).sort((a, b) => (b.time?.archived ?? 0) - (a.time?.archived ?? 0))),
    }));
  }, [archivesByProject, hasSearchQuery, selectedBucket]);
  const inWorktreeGroup = React.useMemo(
    () => new Set(worktreeGroups.flatMap((group) => group.sessions.map((session) => session.id))),
    [worktreeGroups],
  );

  const archiveMetadata = React.useMemo(() => sortedSessions.map((session) => ({
    sessionId: session.id,
    title: session.title ?? '',
    projectLabel: null,
    worktreeLabel: null,
    directory: resolveGlobalSessionDirectory(session) ?? null,
    archived: true,
    updatedAt: session.time?.updated,
  })), [sortedSessions]);
  const archiveScope = React.useMemo(() => (
    selectedBucket?.kind === 'project' && selectedBucket.projectId
      ? { kind: 'project' as const, projectId: selectedBucket.projectId }
      : selectedBucket?.kind === 'other'
        ? { kind: 'other' as const }
        : { kind: 'all' as const }
  ), [selectedBucket]);
  const conversationSearch = useConversationSearch({
    enabled: hasSearchQuery,
    query: normalizedQuery,
    filter: 'everything',
    scope: archiveScope,
    lifecycles: ARCHIVE_SEARCH_LIFECYCLES,
    metadataItems: archiveMetadata,
  });
  const bodyMatchedIds = React.useMemo(
    () => conversationSearch.state.archived.rows.map((row) => row.sessionId),
    [conversationSearch.state.archived.rows],
  );

  const filteredSessions = React.useMemo(() => {
    const matching = hasSearchQuery
      ? sortedSessions.filter((session) => (
          (session.title || '').toLowerCase().includes(normalizedQuery) || bodyMatchedIds.includes(session.id)
        ))
      : sortedSessions;
    if (selectedBucket === null) return groupByParent(matching);
    return groupByParent(selectedBucket.sessions.filter((session) => (
      !inWorktreeGroup.has(session.id) && matching.some((entry) => entry.id === session.id)
    )));
  }, [bodyMatchedIds, hasSearchQuery, inWorktreeGroup, normalizedQuery, selectedBucket, sortedSessions]);

  const visibleSessions = filteredSessions.slice(0, visibleCount);
  const remainingCount = filteredSessions.length - visibleCount;
  const archiveCount = sortedSessions.length;
  const countForBucket = React.useCallback((bucket: ArchiveBucket): number => bucket.sessions.length, []);

  const selectBucket = React.useCallback((key: string | null) => {
    setSelectedKey(key);
    setVisibleCount(PAGE_SIZE);
  }, []);

  const search = (next: string) => {
    setText(next);
    setVisibleCount(PAGE_SIZE);
  };

  const openSession = React.useCallback((session: Session) => {
    const directory = normalizePath(resolveGlobalSessionDirectory(session));
    setCurrentSession(session.id, directory ?? undefined);
    onLeave();
  }, [onLeave, setCurrentSession]);

  const restoreSession = React.useCallback((session: Session) => {
    void unarchiveSession(session.id).then((success) => {
      if (success) {
        toast.success(t('sessions.sidebar.session.restore.success'));
      } else {
        toast.error(t('sessions.sidebar.session.restore.error'));
      }
    });
  }, [t, unarchiveSession]);

  const copySessionId = React.useCallback((sessionId: string) => {
    void copyTextToClipboard(sessionId)
      .then((result) => {
        if (result.ok) {
          toast.success(t('sessions.sidebar.session.copyId.success'));
          return;
        }
        toast.error(t('sessions.sidebar.session.copyId.error'));
      })
      .catch(() => toast.error(t('sessions.sidebar.session.copyId.error')));
  }, [t]);

  const countText = (count: number) => (count === 1
    ? t('sessions.archivePage.countSingle', { count })
    : t('sessions.archivePage.countPlural', { count }));
  const shownCount = filteredSessions.length;
  const countLabel = shownCount === null ? null : countText(shownCount);
  const searchInput = (
    <SessionSearchInput
      value={text}
      onSearch={search}
      mobile={layout === 'mobile'}
      placeholder={t('sessions.archivePage.searchPlaceholder')}
      clearLabel={t('sessions.sidebar.header.search.clear')}
    />
  );

  const emptyLabel = () => {
    if (archiveCount === 0 && sessionsStatus === 'error') return t('sessions.sidebar.group.empty.loadFailed');
    if (archiveCount === 0 && sessionsStatus !== 'ready') return t('sessions.sidebar.group.empty.loadingSessions');
    return hasSearchQuery ? t('sessions.archivePage.empty.noMatches') : t('sessions.archivePage.empty.noArchived');
  };

  const emptyState = (
    <div className="py-10 text-center text-muted-foreground">
      <p className="typography-ui-label font-semibold">{emptyLabel()}</p>
    </div>
  );

  const showMoreButton = remainingCount > 0 ? (
    <button
      type="button"
      onClick={() => {
        setVisibleCount((count) => count + PAGE_SIZE);
      }}
      className={cn(
        'flex items-center justify-start rounded-md text-start text-muted-foreground leading-tight hover:text-foreground hover:underline',
        layout === 'mobile' ? 'min-h-10 px-3 typography-micro' : 'mt-1 px-2 py-1 text-xs',
      )}
    >
      {t('sessions.sidebar.group.showMore')}
    </button>
  ) : null;

  if (layout === 'mobile') {
    const renderMobileSessionRow = (session: Session, index: number, rows: Session[], inTile: boolean) => {
      const sessionDirectory = normalizePath(resolveGlobalSessionDirectory(session)) ?? '';
      const title = session.title || t('sessions.sidebar.session.untitled');
      const parentTitle = parentTitleAbove(rows, index);
      const showGroup = selectedBucket === null;
      const indent = inTile ? (session.parentID ? 'ps-[2.875rem]' : 'ps-[2.125rem]') : (session.parentID ? 'ps-7' : 'ps-4');
      return (
        <React.Fragment key={session.id}>
          {parentTitle ? (
            <p dir="auto" className={cn('truncate tr-ui-start-align pt-2 pe-2 typography-micro text-muted-foreground', inTile ? 'ps-[2.125rem]' : 'ps-4')}>{parentTitle}</p>
          ) : null}
          <div className="flex items-center pe-1.5">
            <button
              type="button"
              className={cn('flex min-h-10 min-w-0 flex-1 items-center py-1 pe-2 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset', indent)}
              style={{ touchAction: 'manipulation' }}
              onClick={() => openSession(session)}
            >
              <span className="flex min-w-0 flex-1 flex-col">
                <span dir="auto" className="block truncate tr-ui-start-align typography-ui-label text-foreground">{title}</span>
                <span className="flex items-center gap-2.5 typography-micro text-muted-foreground">
                  {showGroup ? <span className="block min-w-0 flex-1 truncate">{labelOf(sessionDirectory)}</span> : null}
                  <span className="shrink-0 tabular-nums">
                    {formatSessionDateLabel(session.time?.archived ?? session.time?.updated ?? session.time?.created ?? Date.now())}
                  </span>
                </span>
              </span>
            </button>
            <Button
                type="button"
                variant="ghost"
                size="lg"
                className="w-10 shrink-0 px-0 text-muted-foreground"
                onClick={() => restoreSession(session)}
                aria-label={t('sessions.archivePage.restoreSessionAria', { title })}
                style={{ touchAction: 'manipulation' }}
              >
                <Icon name="inbox-unarchive" className="size-5" />
              </Button>
          </div>
        </React.Fragment>
      );
    };
    const renderChip = (key: string, label: string, count: number | null, selected: boolean, onSelect: () => void) => (
      <Button
        key={key}
        type="button"
        variant="chip"
        size="sm"
        className="shrink-0"
        aria-pressed={selected}
        onClick={onSelect}
        style={{ touchAction: 'manipulation' }}
      >
        <span dir="auto" className="max-w-40 truncate">{label}</span>
        {count === null ? null : <span className="tabular-nums text-muted-foreground">{count}</span>}
      </Button>
    );
    return (
      <div data-archive-page="mobile" className="flex h-full min-h-0 flex-col">
        <div data-archive-toolbar className="shrink-0 space-y-2 pt-3">
          <div className="px-3">
            {searchInput}
          </div>
          {buckets.length > 0 ? (
            <div className="flex gap-1.5 overflow-x-auto px-3 pb-0.5 [scrollbar-width:none]">
              {renderChip('__all__', t('sessions.archivePage.all'), archiveCount, selectedKey === null, () => selectBucket(null))}
              {buckets.map((bucket) => renderChip(
                bucket.key,
                bucket.label,
                countForBucket(bucket),
                selectedKey === bucket.key,
                () => selectBucket(bucket.key),
              ))}
            </div>
          ) : null}
          {countLabel && (archiveCount > 0 || sessionsStatus === 'ready') ? (
            <p data-archive-count role="status" className="px-4 typography-micro text-muted-foreground">{countLabel}</p>
          ) : null}
        </div>
        <ScrollableOverlay
          outerClassName="min-h-0 flex-1"
          className="pt-1"
          style={{ paddingBottom: 'calc(0.5rem + var(--tr-safe-area-bottom, 0px))' }}
          disableHorizontal
        >
          {worktreeGroups.length > 0 ? (
            <div className={cn('space-y-2 px-3', visibleSessions.length > 0 && 'pb-3')}>
              {worktreeGroups.map(({ archive, sessions: groupSessions }) => (
                <div key={archive.id} className="tr-tile rounded-lg p-1">
                  <ArchivedWorktreeRow
                    archive={archive}
                    busy={archiveActions.busyIds.has(archive.id)}
                    touch
                    onRestore={() => { if (selectedProject) void archiveActions.restore(selectedProject, archive); }}
                    onDelete={() => { if (selectedProject) void archiveActions.remove(selectedProject, archive); }}
                  />
                  {groupSessions.map((session, index) => renderMobileSessionRow(session, index, groupSessions, true))}
                </div>
              ))}
            </div>
          ) : null}
          <div data-archive-search-results>
          {visibleSessions.length === 0 && worktreeGroups.length === 0
            ? emptyState
            : visibleSessions.map((session, index) => renderMobileSessionRow(session, index, visibleSessions, false))}
          {showMoreButton}
          </div>
        </ScrollableOverlay>
        {archiveActions.dialog}
      </div>
    );
  }

  const renderDirectoryItem = (
    key: string,
    label: string,
    count: number | null,
    isSelected: boolean,
    onSelect: () => void,
    fullPath?: string,
    sessionsForDelete?: Session[],
  ) => (
    <div key={key} className="group/dir relative">
      <button
        type="button"
        onClick={onSelect}
        title={fullPath}
        className={cn(
          'flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-start typography-ui-label transition-[padding] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          sessionsForDelete ? 'group-hover/dir:pe-8 group-focus-within/dir:pe-8' : '',
          isSelected
            ? 'bg-interactive-selection text-foreground'
            : 'text-muted-foreground hover:bg-interactive-hover/50 hover:text-foreground',
        )}
      >
        <span dir="auto" className="tr-ui-start-align min-w-0 flex-1 truncate">{label}</span>
        {count === null ? null : <span className="flex-shrink-0 typography-micro text-muted-foreground">{count}</span>}
      </button>
      {sessionsForDelete ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              onClick={() => sessionEvents.requestDelete({ sessions: sessionsForDelete, mode: 'session' })}
              className="absolute inset-e-1 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover/dir:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={t('sessions.archivePage.deleteProjectAria', { label })}
            >
              <Icon name="delete-bin" className="h-3.5 w-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={4}>{t('sessions.archivePage.deleteProject')}</TooltipContent>
        </Tooltip>
      ) : null}
    </div>
  );

  const renderSessionRow = (session: Session, index: number, rows: Session[], indent = false) => {
              const _sessionDirectory = normalizePath(resolveGlobalSessionDirectory(session)) ?? '';
                      const parentTitle = parentTitleAbove(rows, index);
              return (
                <React.Fragment key={session.id}>
                  {parentTitle ? (
                    <p dir="auto" className={cn('truncate tr-ui-start-align pt-2 pe-2 typography-micro text-muted-foreground', indent ? 'ps-[1.875rem]' : 'ps-2')}>{parentTitle}</p>
                  ) : null}
                  <ContextMenu>
                    <ContextMenuTrigger
                      render={<div
                        className={cn(
                          'group relative flex cursor-pointer items-center gap-3 rounded-md py-1 pe-2 transition-[padding] hover:bg-interactive-hover/40 hover:pe-14 focus-within:pe-14',
                          indent ? (session.parentID ? 'ps-[2.875rem]' : 'ps-[1.875rem]') : (session.parentID ? 'ps-6' : 'ps-2'),
                        )}
                        onClick={() => openSession(session)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            openSession(session);
                          }
                        }}
                      />}
                    >
                      <span dir="auto" className="min-w-0 flex-1 truncate tr-ui-start-align typography-ui-label text-foreground">
                        {session.title || t('sessions.sidebar.session.untitled')}
                      </span>
                      <span className="flex-shrink-0 text-[0.72rem] text-muted-foreground">
                        {formatSessionDateLabel(session.time?.archived ?? session.time?.updated ?? session.time?.created ?? Date.now())}
                      </span>
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          restoreSession(session);
                        }}
                        className="absolute inset-e-7 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity pointer-events-none hover:text-foreground group-hover:opacity-100 group-hover:pointer-events-auto focus-visible:opacity-100 focus-visible:pointer-events-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        aria-label={t('sessions.archivePage.restoreSessionAria', { title: session.title || t('sessions.sidebar.session.untitled') })}
                      >
                        <Icon name="inbox-unarchive" className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          sessionEvents.requestDelete({ sessions: [session], mode: 'session' });
                        }}
                        className="absolute inset-e-1 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity pointer-events-none hover:text-destructive group-hover:opacity-100 group-hover:pointer-events-auto focus-visible:opacity-100 focus-visible:pointer-events-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        aria-label={t('sessions.archivePage.deleteSessionAria', { title: session.title || t('sessions.sidebar.session.untitled') })}
                      >
                        <Icon name="delete-bin" className="h-3.5 w-3.5" />
                      </button>
                    </ContextMenuTrigger>
                    <ContextMenuContent className="min-w-[180px]">
                      <ContextMenuItem className="[&>svg]:me-1" onClick={() => copySessionId(session.id)}>
                        <Icon name="file-copy" className="me-1 h-4 w-4" />
                        {t('sessions.sidebar.session.menu.copyId')}
                      </ContextMenuItem>
                      <ContextMenuItem className="[&>svg]:me-1" onClick={() => restoreSession(session)}>
                          <Icon name="inbox-unarchive" className="me-1 h-4 w-4" />
                          {t('sessions.sidebar.bulkActions.restore')}
                        </ContextMenuItem>
                      <ContextMenuItem
                        className="text-destructive focus:text-destructive [&>svg]:me-1"
                        onClick={() => sessionEvents.requestDelete({ sessions: [session], mode: 'session' })}
                      >
                        <Icon name="delete-bin" className="me-1 h-4 w-4" />
                        {t('sessions.sidebar.bulkActions.delete')}
                      </ContextMenuItem>
                    </ContextMenuContent>
                  </ContextMenu>
                </React.Fragment>
              );
  };

  return (
    <div data-archive-page="desktop" className="@container absolute inset-0 z-10 flex flex-col bg-background">
      <div className="flex min-h-0 flex-1">
        <div className="hidden w-64 flex-shrink-0 flex-col border-e border-edge @min-[42rem]:flex">
          <ScrollableOverlay outerClassName="flex-1 min-h-0" className="space-y-0.5 p-2" disableHorizontal>
            {renderDirectoryItem(
              '__all__',
              t('sessions.archivePage.all'),
              archiveCount,
              selectedKey === null,
              () => selectBucket(null),
            )}
            {buckets.map((bucket) => renderDirectoryItem(
              bucket.key,
              bucket.label,
              countForBucket(bucket),
              selectedKey === bucket.key,
              () => selectBucket(bucket.key),
              bucket.directory || undefined,
              bucket.sessions.length > 0 ? bucket.sessions : undefined,
            ))}
          </ScrollableOverlay>
        </div>

        <div className="flex min-w-0 flex-1 flex-col">
          <div data-archive-toolbar className="px-6 pt-3">
            <div className="mx-auto flex w-full max-w-3xl items-center gap-3">
              <div className="min-w-0 flex-1">
                {searchInput}
              </div>
              {countLabel ? (
                <span data-archive-count role="status" className="hidden h-8 flex-shrink-0 items-center typography-micro text-muted-foreground @min-[42rem]:flex">
                  {countLabel}
                </span>
              ) : null}
            </div>
          </div>

          <ScrollableOverlay outerClassName="min-h-0 flex-1" className="px-6 py-3" disableHorizontal>
            <div data-archive-search-results className="mx-auto w-full max-w-3xl space-y-0.5">
              {worktreeGroups.length > 0 ? (
                <div className={cn('space-y-2', visibleSessions.length > 0 && 'pb-3')}>
                  {worktreeGroups.map(({ archive, sessions: groupSessions }) => (
                    <div key={archive.id} data-archive-worktree-tile={archive.id} className="tr-tile rounded-lg p-1">
                      <ArchivedWorktreeRow
                        archive={archive}
                        busy={archiveActions.busyIds.has(archive.id)}
                        onRestore={() => { if (selectedProject) void archiveActions.restore(selectedProject, archive); }}
                        onDelete={() => { if (selectedProject) void archiveActions.remove(selectedProject, archive); }}
                      />
                      {groupSessions.map((session, index) => renderSessionRow(session, index, groupSessions, true))}
                    </div>
                  ))}
                </div>
              ) : null}
              {visibleSessions.length === 0 && worktreeGroups.length === 0
                ? emptyState
                : visibleSessions.map((session, index) => renderSessionRow(session, index, visibleSessions))}
              {showMoreButton}
            </div>
          </ScrollableOverlay>
        </div>
      </div>
      {archiveActions.dialog}
    </div>
  );
}

export function ArchiveView(): React.ReactNode {
  const open = useUIStore((state) => state.isArchivePageOpen);
  const openCount = useUIStore((state) => state.archivePageOpenCount);
  const setOpen = useUIStore((state) => state.setArchivePageOpen);
  const leave = React.useCallback(() => setOpen(false), [setOpen]);
  if (!open) return null;
  return <ArchiveSessionsView key={openCount} layout="page" onLeave={leave} />;
}
