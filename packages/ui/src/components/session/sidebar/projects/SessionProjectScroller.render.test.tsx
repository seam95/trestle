import { expect, mock, test } from 'bun:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RuntimeAPIContext } from '@/contexts/runtimeAPIContext';
import { ThemeSystemProvider } from '@/contexts/ThemeSystemContext';
import type { RuntimeAPIs } from '@/lib/api/types';
import { I18nProvider } from '@/lib/i18n';
import { piClient } from '@/lib/pi/client';
import { SyncProvider } from '@/sync/sync-context';
import type { WorktreeMetadata } from '@/types/worktree';
import type { SessionSidebarRow } from '../sessionSidebarRowModel';
import type { SessionGroup } from '../types';
import type { SessionProjectListProps } from './SessionProjectScroller';

// Static markup cannot mount the sticky header portals.
mock.module('./CrossfadeZoneHeaders', () => ({
  CrossfadeZoneHeaders: ({ children }: React.PropsWithChildren) => children,
  CrossfadeZoneHeader: (props: React.ComponentProps<'div'>) => <div {...props} />,
}));

const { SessionProjectScroller } = await import('./SessionProjectScroller');
const noop = () => {};
const unavailable = (): never => { throw new Error('Rendering the sidebar should not call runtime APIs'); };
const runtime: RuntimeAPIs = {
  runtime: { platform: 'web', isDesktop: false },
  files: { listDirectory: unavailable, search: unavailable, createDirectory: unavailable },
  get terminal() { return unavailable(); }, get git() { return unavailable(); },
  get settings() { return unavailable(); }, get permissions() { return unavailable(); },
  get notifications() { return unavailable(); },
};

test('renders activity, project, archived group and worktree headers', () => {
  const archive: SessionGroup = {
    id: 'archive', label: 'Archived conversations', branch: null, description: null,
    isMain: false, isArchivedBucket: true, worktree: null, directory: '/fixture', sessions: [],
  };
  const worktree: WorktreeMetadata = {
    source: 'sdk', name: 'feature', path: '/fixture-worktree', projectDirectory: '/fixture', branch: 'feature', label: 'feature', title: 'Ship sidebar',
  };
  const feature: SessionGroup = { ...archive, id: 'feature', isArchivedBucket: false, worktree, directory: worktree.path, branch: worktree.branch };
  const section = { project: { id: 'project', label: 'Fixture project', normalizedPath: '/fixture' }, groups: [archive, feature] };
  const groupRow = (group: SessionGroup): SessionSidebarRow => ({
    kind: 'group-header', group, key: group.id, groupKey: `project:${group.id}`, projectId: 'project',
    collapsed: true, empty: false, depth: 0, mixed: false, detailed: false, allSessions: [], estimateSize: 30,
  });
  const rows: SessionSidebarRow[] = [
    { kind: 'activity-header', key: 'activity:chats', activityKey: 'chats', collapsed: true, estimateSize: 30 },
    { kind: 'project-header', key: 'project:project', section, collapsed: true, estimateSize: 30 },
    groupRow(archive),
    groupRow(feature),
  ];
  const props: SessionProjectListProps = {
    model: {
      rowModel: {
        rows, selectionEntries: [], selectionDescendantIds: [], rowIndexByKey: new Map(), stickyHeaders: [],
        folderDropTargets: [], folderAuthorityByOwner: new Map(), sessionById: new Map(),
        folderOwnerKeyBySessionId: new Map(), selectionWorks: [],
      },
      sectionsForRender: [section], projectSections: [section], singleProjectMode: false,
      emptyState: null, projectRepoStatus: new Map([['project', true]]),
      state: {
        editingId: null, openSidebarMenuKey: null, setOpenSidebarMenuKey: noop,
        visibleSessionCountByGroup: new Map(), collapsedActivityKeys: new Set(), setCollapsedActivityKeys: noop,
        visibleActivityCountByKey: new Map(), setVisibleActivityCountByKey: noop,
      },
      groupProps: {
        collapsedGroups: new Set(), hideDirectoryControls: false, mobileVariant: false, alwaysShowActions: true,
        activeProjectId: null, collapsedParents: new Set(), editTitle: '', editingRowKey: null, folderRename: null,
        setFolderRenameDraft: noop, clearFolderRename: noop, setEditingId: noop, setEditingRowKey: noop,
        setEditTitle: noop, toggleParent: noop, allowReselect: false, deleteSessionConfirm: null,
        setDeleteSessionConfirm: noop, startFolderRename: noop,
        pinnedSessionIds: new Set(), sessionOrderIndex: new Map(),
      },
    },
    view: { homeDirectory: null, hideDirectoryControls: false, mobileVariant: false, alwaysShowActions: true, projectSortOrder: 'manual' },
    actions: {
      group: { showMoreGroupSessions: noop, resetGroupSessionLimit: noop, setActiveProjectIdOnly: noop, setSessionSwitcherOpen: noop, openNewSessionDraft: noop, onToggleCollapsedGroup: noop },
      toggleProject: noop, setActiveProjectIdOnly: noop, setSessionSwitcherOpen: noop, openNewSessionDraft: noop,
      openNewWorktreeDialog: noop, openWorktreesPage: noop, openProjectEditDialog: noop, removeProject: noop,
      reorderProjects: noop, setSingleProjectId: noop,
    },
  };

  const html = renderToStaticMarkup(<RuntimeAPIContext.Provider value={runtime}>
    <SyncProvider sdk={piClient} directory="/fixture">
      <ThemeSystemProvider><I18nProvider><SessionProjectScroller {...props} /></I18nProvider></ThemeSystemProvider>
    </SyncProvider>
  </RuntimeAPIContext.Provider>);

  expect(html).toContain('>Chats<');
  expect(html).toContain('>Fixture project<');
  expect(html).toContain('>Archived conversations<');
  expect(html).toContain('>Ship sidebar<');
});
