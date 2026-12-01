import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { DeletePreview, SessionTarget } from '@pialo/contracts';
import type { Session } from '@/lib/pi/model';
import type { I18nKey } from '@/lib/i18n';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { PiWsError } from '@/lib/pi/ws-client';
import { recordSessionActionFailure, resetSessionActionFailures } from '@/sync/session-action-failures';
import { useSessionUIStore } from '@/sync/session-ui-store';
import type { DeletionOutcome } from '@/sync/session-deletion';
import {
  buildActiveSessionTreeFromCache,
  collectParentIdDescendantIds,
  collectSessionMoveDescendants,
  collectSessionSubtreeIds,
  createDeletionFlow,
  affectedSubsessionCountOf,
  deletionRootsOf,
  runSessionSubtreeAction,
  undoArchive,
  type SessionSubtreeStore,
} from './sessionSubtreeActions';
import type { SessionNode } from '../types';

const session = (id: string): Session => ({
  id,
  projectID: 'project',
  title: id,
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  directory: '/workspace',
  time: { created: 1, updated: 1 },
});

const t = (key: I18nKey) => key;

const linked = (id: string, parentID: string | null, archived?: number): Session => {
  // SAFETY: the subtree walks read only id, parentID, and time.archived.
  return { ...session(id), parentID, time: { created: 1, updated: 1, ...(archived ? { archived } : {}) } } as Session;
};

const resetGlobalSessions = () => {
  useGlobalSessionsStore.setState({
    activeSessions: [],
    archivedSessions: [],
    sessionsByDirectory: new Map(),
    entityById: new Map(),
    structure: {
      activeSessionIds: [],
      activeRootIds: [],
      activeChildrenByParentId: new Map(),
      activeIdsByDirectory: new Map(),
    },
    hasLoaded: false,
    status: 'idle',
  });
};

type Call = { method: keyof SessionSubtreeStore; ids: string[] };

const createStore = (failing: string[] = []) => {
  const calls: Call[] = [];
  const store: SessionSubtreeStore = {
    archiveSession: async (id) => {
      calls.push({ method: 'archiveSession', ids: [id] });
      return !failing.includes(id);
    },
    archiveSessions: async (ids) => {
      calls.push({ method: 'archiveSessions', ids });
      return {
        archivedIds: ids.filter((id) => !failing.includes(id)),
        failedIds: ids.filter((id) => failing.includes(id)),
      };
    },
    deleteSession: async (id) => {
      calls.push({ method: 'deleteSession', ids: [id] });
      return !failing.includes(id);
    },
    deleteSessions: async (ids) => {
      calls.push({ method: 'deleteSessions', ids });
      return {
        deletedIds: ids.filter((id) => !failing.includes(id)),
        failedIds: ids.filter((id) => failing.includes(id)),
      };
    },
  };
  return { calls, store };
};

describe('affectedSubsessionCountOf', () => {
  test('counts archived descendants only when the caller asks for all', () => {
    useGlobalSessionsStore.setState({
      activeSessions: [linked('root', null)],
      archivedSessions: [linked('archived-child', 'root', 1)],
      entityById: new Map([
        ['root', linked('root', null)],
        ['archived-child', linked('archived-child', 'root', 1)],
      ]),
    });

    expect(affectedSubsessionCountOf(['root'])).toBe(0);
    expect(affectedSubsessionCountOf(['root'], 'all')).toBe(1);
  });

  test('does not count descendants that are already selected in rootIds', () => {
    useGlobalSessionsStore.setState({
      activeSessions: [linked('root', null), linked('child-1', 'root'), linked('child-2', 'root')],
      archivedSessions: [],
      entityById: new Map([
        ['root', linked('root', null)],
        ['child-1', linked('child-1', 'root')],
        ['child-2', linked('child-2', 'root')],
      ]),
    });

    expect(affectedSubsessionCountOf(['root', 'child-1'])).toBe(1);
    expect(affectedSubsessionCountOf(['root', 'child-1', 'child-2'])).toBe(0);
  });
});

describe('runSessionSubtreeAction', () => {
  test('archives subsessions together by default', async () => {
    const { calls, store } = createStore();

    await runSessionSubtreeAction('archive', session('root'), ['child'], store, t);

    expect(calls).toEqual([{ method: 'archiveSessions', ids: ['root', 'child'] }]);
  });

  test('archive detach moves subsessions to the top level before archiving the root', async () => {
    const { calls, store } = createStore();
    const detached: SessionTarget[][] = [];

    const outcome = await runSessionSubtreeAction('archive', session('root'), ['child', 'grandchild'], store, t, {
      subsessionPolicy: 'detach',
      detachSubsessions: async (roots) => {
        detached.push(roots);
        return ['child'];
      },
    });

    expect(detached).toEqual([[{ sessionId: 'root', directory: '/workspace' }]]);
    expect(calls).toEqual([{ method: 'archiveSessions', ids: ['root'] }]);
    expect(outcome).toEqual({ succeededIds: ['root'], failedIds: [] });
  });

  test('aborts the archive when detaching subsessions fails', async () => {
    const { calls, store } = createStore();

    const outcome = await runSessionSubtreeAction('archive', session('root'), ['child'], store, t, {
      subsessionPolicy: 'detach',
      detachSubsessions: async () => { throw new Error('detach failed'); },
    });

    expect(calls).toEqual([]);
    expect(outcome).toEqual({ succeededIds: [], failedIds: ['root'] });
    resetSessionActionFailures();
  });

  test('archives a childless session through the single-session action', async () => {
    const { calls, store } = createStore();

    const outcome = await runSessionSubtreeAction('archive', session('root'), [], store, t);

    expect(calls).toEqual([{ method: 'archiveSession', ids: ['root'] }]);
    expect(outcome).toEqual({ succeededIds: ['root'], failedIds: [] });
  });

  test('reports a childless session the server refused to archive', async () => {
    const { store } = createStore(['root']);

    const outcome = await runSessionSubtreeAction('archive', session('root'), [], store, t);

    expect(outcome).toEqual({ succeededIds: [], failedIds: ['root'] });
  });

  test('archives the root together with every descendant in one batch', async () => {
    const { calls, store } = createStore();

    const outcome = await runSessionSubtreeAction('archive', session('root'), ['child', 'grandchild'], store, t);

    expect(calls).toEqual([{ method: 'archiveSessions', ids: ['root', 'child', 'grandchild'] }]);
    expect(outcome).toEqual({ succeededIds: ['root', 'child', 'grandchild'], failedIds: [] });
  });

  test('keeps the archived part of a subtree when one descendant fails', async () => {
    const { store } = createStore(['grandchild']);

    const outcome = await runSessionSubtreeAction('archive', session('root'), ['child', 'grandchild'], store, t);

    expect(outcome).toEqual({ succeededIds: ['root', 'child'], failedIds: ['grandchild'] });
  });

  test('deletes a childless session through the single-session action', async () => {
    const { calls, store } = createStore();

    const outcome = await runSessionSubtreeAction('delete', session('root'), [], store, t);

    expect(calls).toEqual([{ method: 'deleteSession', ids: ['root'] }]);
    expect(outcome).toEqual({ succeededIds: ['root'], failedIds: [] });
  });

  test('deletes the root together with every descendant in one batch', async () => {
    const { calls, store } = createStore();

    const outcome = await runSessionSubtreeAction('delete', session('root'), ['child', 'grandchild'], store, t);

    expect(calls).toEqual([{ method: 'deleteSessions', ids: ['root', 'child', 'grandchild'] }]);
    expect(outcome).toEqual({ succeededIds: ['root', 'child', 'grandchild'], failedIds: [] });
  });

  test('reports the descendant a subtree delete could not remove', async () => {
    const { store } = createStore(['grandchild']);

    const outcome = await runSessionSubtreeAction('delete', session('root'), ['child', 'grandchild'], store, t);

    expect(outcome).toEqual({ succeededIds: ['root', 'child'], failedIds: ['grandchild'] });
  });

  test('hands DELETE_CONFIRMATION_REQUIRED back to the caller to open the confirmation dialog', async () => {
    resetSessionActionFailures();
    const needsConfirm: string[][] = [];
    const store: SessionSubtreeStore = {
      ...createStore().store,
      deleteSession: async (id) => {
        recordSessionActionFailure(id, new PiWsError('session.delete', 'This session has subsessions.', 'DELETE_CONFIRMATION_REQUIRED'));
        return false;
      },
    };

    const outcome = await runSessionSubtreeAction('delete', session('root'), [], store, t, {
      onConfirmationRequired: (ids) => { needsConfirm.push(ids); },
    });

    expect(needsConfirm).toEqual([['root']]);
    expect(outcome).toEqual({ succeededIds: [], failedIds: ['root'] });
    resetSessionActionFailures();
  });
});

describe('collectSessionSubtreeIds', () => {
  beforeEach(resetGlobalSessions);

  test('reaches an active session below an archived intermediate and skips the intermediate for archive', () => {
    useGlobalSessionsStore.getState().upsertSessions([
      linked('root', null),
      linked('archived-child', 'root', 5),
      linked('leaf', 'archived-child'),
    ]);

    expect(collectSessionSubtreeIds('root', [], false)).toEqual(['leaf']);
  });

  test('includes archived descendants for delete', () => {
    useGlobalSessionsStore.getState().upsertSessions([
      linked('root', null),
      linked('archived-child', 'root', 5),
      linked('leaf', 'archived-child'),
    ]);

    expect(collectSessionSubtreeIds('root', [], true)).toEqual(['archived-child', 'leaf']);
  });

  test('keeps descendants the surface already knows that the global cache has not seen', () => {
    useGlobalSessionsStore.getState().upsertSessions([linked('root', null), linked('cached-child', 'root')]);

    expect(collectSessionSubtreeIds('root', ['live-child', 'cached-child'], false)).toEqual(['live-child', 'cached-child']);
  });
});

describe('collectParentIdDescendantIds', () => {
  beforeEach(resetGlobalSessions);

  const node = (session: Session, children: SessionNode[] = []): SessionNode => ({ session, children, worktree: null });

  const treeOf = () => {
    const root = node(linked('root', null));
    const subagent = node(linked('subagent', 'root'), [node(linked('grandchild', 'subagent'))]);
    const fork = node(linked('fork', null), [node(linked('fork-subagent', 'fork'))]);
    const promoted = node({ ...linked('promoted', null), metadata: { pialo: { btwPromoted: true } } });
    return node(root.session, [subagent, fork, promoted]);
  };

  test('takes the sessions the host nests, not the ones the sidebar folds in', () => {
    expect(collectParentIdDescendantIds(treeOf())).toEqual(['subagent', 'grandchild']);
  });

  test('applies row actions to subagents and leaves forks and promoted btw sessions separate', () => {
    const tree = treeOf();
    useGlobalSessionsStore.getState().upsertSessions([
      tree.session, ...tree.children.map((child) => child.session), linked('grandchild', 'subagent'),
    ]);

    expect(collectSessionSubtreeIds(tree.session.id, collectParentIdDescendantIds(tree), false))
      .toEqual(['subagent', 'grandchild']);
    expect(collectSessionSubtreeIds(tree.session.id, [], true))
      .toEqual(['subagent', 'grandchild']);
  });
});

describe('buildActiveSessionTreeFromCache', () => {
  beforeEach(resetGlobalSessions);

  test('builds the nested active tree a flat row does not render', () => {
    useGlobalSessionsStore.getState().upsertSessions([
      linked('root', null),
      linked('child', 'root'),
      linked('grandchild', 'child'),
      linked('archived-child', 'root', 5),
      linked('below-archived', 'archived-child'),
    ]);

    const tree = buildActiveSessionTreeFromCache(linked('root', null));
    expect(tree.session.id).toBe('root');
    expect(tree.children.map((child) => child.session.id)).toEqual(['child']);
    expect(tree.children[0].children.map((child) => child.session.id)).toEqual(['grandchild']);
    expect(tree.children[0].children[0].children).toEqual([]);
  });
});

describe('collectSessionMoveDescendants', () => {
  const ids = (sessions: Session[]) => sessions.map((entry) => entry.id);

  beforeEach(resetGlobalSessions);

  test('a flat row with no rendered children still takes the whole active tree', () => {
    useGlobalSessionsStore.getState().upsertSessions([
      linked('root', null),
      linked('child', 'root'),
      linked('grandchild', 'child'),
    ]);

    expect(ids(collectSessionMoveDescendants(linked('root', null), []))).toEqual(['child', 'grandchild']);
  });

  test('stops at an archived session, as the project tree does', () => {
    useGlobalSessionsStore.getState().upsertSessions([
      linked('root', null),
      linked('child', 'root'),
      linked('archived-child', 'root', 5),
      linked('below-archived', 'archived-child'),
    ]);

    expect(ids(collectSessionMoveDescendants(linked('root', null), []))).toEqual(['child']);
  });

  test('keeps the rendered descendants and their order, adding what only the cache knows', () => {
    const rendered = linked('live-child', 'root');
    useGlobalSessionsStore.getState().upsertSessions([
      linked('root', null),
      linked('live-child', 'root'),
      linked('cached-grandchild', 'live-child'),
    ]);

    const descendants = collectSessionMoveDescendants(linked('root', null), [rendered]);
    expect(ids(descendants)).toEqual(['live-child', 'cached-grandchild']);
    expect(descendants[0]).toBe(rendered);
  });
});

describe('the same root from the project tree and from a flat row', () => {
  const ids = (sessions: readonly Session[]) => sessions.map((entry) => entry.id);
  const sorted = (values: readonly string[]) => [...values].sort();

  beforeEach(resetGlobalSessions);

  test('resolves the same lineage for move, archive, and delete', () => {
    // root > a > b, root > archived > below-archived
    useGlobalSessionsStore.getState().upsertSessions([
      linked('root', null),
      linked('a', 'root'),
      linked('b', 'a'),
      linked('archived', 'root', 5),
      linked('below-archived', 'archived'),
    ]);
    const root = linked('root', null);
    // The project tree renders the active tree; a flat row renders no children.
    const treeDescendants = (function collect(node: ReturnType<typeof buildActiveSessionTreeFromCache>): Session[] {
      return node.children.flatMap((child) => [child.session, ...collect(child)]);
    })(buildActiveSessionTreeFromCache(root));
    expect(ids(treeDescendants)).toEqual(['a', 'b']);

    expect(ids(collectSessionMoveDescendants(root, treeDescendants))).toEqual(ids(collectSessionMoveDescendants(root, [])));
    expect(sorted(collectSessionSubtreeIds('root', ids(treeDescendants), false)))
      .toEqual(sorted(collectSessionSubtreeIds('root', [], false)));
    expect(sorted(collectSessionSubtreeIds('root', ids(treeDescendants), false))).toEqual(['a', 'b', 'below-archived']);
    expect(sorted(collectSessionSubtreeIds('root', ids(treeDescendants), true)))
      .toEqual(sorted(collectSessionSubtreeIds('root', [], true)));
  });
});

describe('undoArchive', () => {
  const original = useSessionUIStore.getState();
  const restored: string[][] = [];
  const opened: Array<{ id: string | null; directory: string | null | undefined }> = [];

  beforeEach(() => {
    restored.length = 0;
    opened.length = 0;
    useGlobalSessionsStore.getState().upsertSessions([session('root')]);
    useSessionUIStore.setState({
      currentSessionId: null,
      unarchiveSessions: async (ids) => {
        restored.push(ids);
        return { restoredIds: ids, failedIds: [] };
      },
      setCurrentSession: (id, directory) => {
        opened.push({ id, directory });
      },
    });
  });

  afterEach(() => {
    useSessionUIStore.setState({
      currentSessionId: original.currentSessionId,
      unarchiveSessions: original.unarchiveSessions,
      setCurrentSession: original.setCurrentSession,
    });
  });

  const undo = (reopenId: string | null) => undoArchive(['root', 'child'], reopenId, getRuntimeKey(), t);

  test('restores exactly the archived sessions and reopens the session the archive closed', async () => {
    await undo('root');

    expect(restored).toEqual([['root', 'child']]);
    expect(opened).toEqual([{ id: 'root', directory: '/workspace' }]);
  });

  test('does not take the user away from a session opened after the archive', async () => {
    useSessionUIStore.setState({ currentSessionId: 'other' });

    await undo('root');

    expect(restored).toEqual([['root', 'child']]);
    expect(opened).toEqual([]);
  });
});

describe('session deletion confirmation flow', () => {
  beforeEach(resetGlobalSessions);

  const root: SessionTarget = { sessionId: 'root', directory: '/workspace' };
  const previewOf = (version: string, ids: string[]): DeletePreview => ({
    version,
    sessions: ids.map((sessionId) => ({ sessionId, directory: '/workspace', title: sessionId, archived: sessionId === 'archived-child' })),
    subsessionCount: ids.length - 1,
  });

  test('cancel consumes no mutation and stale confirmation uses a new preview', async () => {
    const confirmations: Array<{ roots: SessionTarget[]; version: string }> = [];
    let previews = 0;
    let scope = ['root', 'child'];
    const flow = createDeletionFlow({
      preview: async () => previewOf(`v${++previews}`, scope),
      confirm: async (input) => {
        confirmations.push({ roots: input.roots, version: input.version });
        return confirmations.length === 1
          ? { kind: 'changed', message: 'The sessions to delete changed since the preview.' }
          : { kind: 'deleted', deletedIds: scope };
      },
    });

    // Opening the dialog and closing it only reads the scope.
    expect(await flow.open([root])).toMatchObject({ phase: 'ready', changed: false, preview: { version: 'v1', subsessionCount: 1 } });
    flow.close();
    expect(confirmations).toEqual([]);

    // A child that appears while the dialog is open invalidates the preview; the flow previews again.
    scope = ['root', 'child', 'new-child'];
    await flow.open([root]);
    const changed = await flow.confirm();

    expect(changed).toMatchObject({ kind: 'changed' });
    expect(confirmations.map((confirmation) => confirmation.version)).toEqual(['v2']);
    expect(flow.read()).toMatchObject({ phase: 'ready', changed: true, preview: { version: 'v3', subsessionCount: 2 } });
    const ready = flow.read();
    if (ready.phase !== 'ready') throw new Error('The flow should show the new scope');
    expect(ready.preview.sessions.map((session) => session.sessionId)).toEqual(scope);

    // After reviewing the updated scope, the user confirms with the new version.
    const deleted = await flow.confirm();
    expect(deleted).toMatchObject({ kind: 'deleted', deletedIds: ['root', 'child', 'new-child'] });
    expect(confirmations.map((confirmation) => confirmation.version)).toEqual(['v2', 'v3']);
    expect(flow.read()).toEqual({ phase: 'idle' });
  });

  test('confirms nothing while the scope is unknown and keeps a partial batch for a retry', async () => {
    let confirmations = 0;
    let failPreview = true;
    let outcome: DeletionOutcome = { kind: 'partial', batchId: 'batch-1', deletedIds: ['child'], pendingIds: ['root'] };
    const flow = createDeletionFlow({
      preview: async () => {
        if (failPreview) throw new Error('fixture: host unreachable');
        return previewOf('v1', ['root', 'child']);
      },
      confirm: async () => {
        confirmations += 1;
        return outcome;
      },
    });

    expect(await flow.open([root])).toMatchObject({ phase: 'failed' });
    expect(await flow.confirm()).toMatchObject({ kind: 'failed' });
    expect(confirmations).toBe(0);

    failPreview = false;
    await flow.open([root]);
    expect(await flow.confirm()).toMatchObject({ kind: 'partial', batchId: 'batch-1', pendingIds: ['root'] });

    outcome = { kind: 'deleted', deletedIds: ['child', 'root'] };
    await flow.open([root]);
    expect(await flow.confirm()).toMatchObject({ kind: 'deleted' });
  });

  test('a selection that names a parent and its child previews the tree once', () => {
    useGlobalSessionsStore.getState().upsertSessions([
      linked('root', null),
      linked('child', 'root'),
      linked('other', null),
      linked('unknown-to-the-list', 'gone-parent'),
    ]);

    const roots = deletionRootsOf(['child', 'other', 'root', 'unknown-to-the-list']);

    expect(roots.map((target) => target.sessionId).sort()).toEqual(['other', 'root', 'unknown-to-the-list']);
    expect(roots.find((target) => target.sessionId === 'root')?.directory).toBeTruthy();
  });
});
