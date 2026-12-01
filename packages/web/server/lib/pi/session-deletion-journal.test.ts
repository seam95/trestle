import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import type { SessionLineage, SessionSummary } from '@pialo/contracts';

import {
  createSessionDeletionBatches,
  withSessionTreeLock,
  type SessionDeletionBatches,
} from './session-deletion-batches.js';
import { createSessionDeletionJournal } from './session-deletion-journal.js';
import { createSessionDeletionRoutes, createSessionDeletionRoutesFor } from './session-deletion-routes.js';
import { createSessionLifecycle, type SessionLifecycle } from './session-lifecycle.js';

interface FixtureSession {
  directory: string;
  lineage?: SessionLineage;
  archived?: boolean;
}

const DIRECTORY = '/repo';
const previewed = { clientKey: 'ui-1' };
const confirmed = { clientKey: 'ui-1', interactive: true };

let work = '';
let dataDir = '';
let sessions: Map<string, FixtureSession>;
let attempts: string[];
let failing: Set<string>;
let detached: Array<{ sessionId: string; directory: string; reason: string; parentTitle?: string | undefined }>;
let detachFailure: Set<string>;
let listFailure: Error | null;
let lifecycle: SessionLifecycle;

const add = (sessionId: string, parent?: string, archived = false, directory = DIRECTORY): void => {
  const entry: FixtureSession = { directory };
  if (parent) entry.lineage = { kind: 'subsession', parentSessionId: parent };
  if (archived) entry.archived = true;
  sessions.set(sessionId, entry);
};

const summaryOf = (sessionId: string, entry: FixtureSession): SessionSummary => {
  const summary: SessionSummary = {
    sessionId,
    directory: entry.directory,
    title: sessionId,
    model: null,
    thinkingLevel: 'medium',
    isStreaming: false,
    messageCount: 1,
    updatedAt: 1,
    live: false,
  };
  if (entry.lineage) summary.lineage = entry.lineage;
  if (entry.archived) summary.archivedAt = 1;
  return summary;
};

// 每次调用都是一个全新的宿主：同一份数据目录，新的内存状态
const startHost = (): SessionDeletionBatches => {
  lifecycle = createSessionLifecycle(createSessionDeletionJournal(dataDir));
  return createSessionDeletionBatches({
    dataDir,
    lifecycle,
    listAllSessions: async () => {
      if (listFailure) throw listFailure;
      return [...sessions].map(([sessionId, entry]) => summaryOf(sessionId, entry));
    },
    deleteSession: async ({ sessionId }) => {
      attempts.push(sessionId);
      if (failing.has(sessionId)) {
        failing.delete(sessionId);
        throw new Error(`fixture: ${sessionId} is busy`);
      }
      sessions.delete(sessionId);
    },
    detachSubsession: async (input) => {
      if (detachFailure.has(input.sessionId)) throw new Error(`fixture: cannot detach ${input.sessionId}`);
      const entry = sessions.get(input.sessionId);
      if (entry) {
        delete entry.lineage;
        detached.push(input);
      }
    },
  });
};

const target = (sessionId: string) => ({ sessionId, directory: DIRECTORY });
const batchFiles = (): string[] => {
  const dir = path.join(dataDir, 'session-deletions', 'batches');
  return fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
};
const storedIds = (): string[] => [...sessions.keys()].sort();

beforeEach(() => {
  work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tr-deletion-batches-')));
  dataDir = path.join(work, 'data');
  sessions = new Map();
  attempts = [];
  failing = new Set();
  detached = [];
  detachFailure = new Set();
  listFailure = null;
});

afterEach(() => {
  fs.rmSync(work, { recursive: true, force: true });
});

describe('session deletion previews and batches', () => {
  test('delete preview changes when an archived or active child is added', async () => {
    add('root');
    add('child', 'root');
    add('grandchild', 'child');
    add('archived-child', 'root', true);
    add('fork');
    const host = startHost();

    const preview = await host.previewDelete({ roots: [target('root')], ...previewed });

    expect(preview.version).toBeTruthy();
    expect(preview.sessions.map((session) => session.sessionId).sort()).toEqual(['archived-child', 'child', 'grandchild', 'root']);
    expect(preview.sessions.find((session) => session.sessionId === 'archived-child')?.archived).toBe(true);
    expect(preview.sessions.find((session) => session.sessionId === 'child')?.archived).toBe(false);
    expect(preview.subsessionCount).toBe(3);

    // 预览之后又建了一个子会话：旧预览不能再用，新旧会话都还在
    add('new-child', 'root');
    await expect(host.confirmDelete({ roots: [target('root')], version: preview.version, ...confirmed }))
      .rejects.toMatchObject({ code: 'DELETE_PREVIEW_CHANGED' });
    expect(storedIds()).toEqual(['archived-child', 'child', 'fork', 'grandchild', 'new-child', 'root']);
    expect(attempts).toEqual([]);
  });

  test('confirmed deletion resumes the same batch after a partial failure', async () => {
    add('root');
    add('child-a', 'root');
    add('child-b', 'root');
    failing.add('child-b');
    const host = startHost();
    const { version } = await host.previewDelete({ roots: [target('root')], ...previewed });

    const first = await host.confirmDelete({ roots: [target('root')], version, ...confirmed });

    // 一个孩子删了，另一个失败：失败目标的祖先留着，批次记录剩下的 ID
    expect(first.deletedIds).toEqual(['child-a']);
    expect([...first.pendingIds].sort()).toEqual(['child-b', 'root']);
    expect(storedIds()).toEqual(['child-b', 'root']);
    expect(batchFiles()).toHaveLength(1);
    expect(lifecycle.isFrozen('root')).toBe(true);

    // 重启后，非交互式连接不能续删
    const restarted = startHost();
    await expect(restarted.retryDeleteBatch({ batchId: first.batchId, interactive: false }))
      .rejects.toMatchObject({ code: 'DELETE_CONFIRMATION_REQUIRED' });

    const resumed = await restarted.retryDeleteBatch({ batchId: first.batchId, interactive: true });

    // 只删这一批剩下的 ID，已删的不再尝试
    expect(resumed).toEqual({ batchId: first.batchId, deletedIds: ['child-a', 'child-b', 'root'], pendingIds: [] });
    expect(attempts).toEqual(['child-a', 'child-b', 'child-b', 'root']);
    expect(storedIds()).toEqual([]);
    expect(batchFiles()).toEqual([]);
    expect(lifecycle.isFrozen('root')).toBe(false);
  });

  test('a directory the host cannot read leaves the batch and its freeze untouched', async () => {
    add('root');
    add('child-a', 'root');
    add('child-b', 'root');
    failing.add('child-b');
    const host = startHost();
    const { version } = await host.previewDelete({ roots: [target('root')], ...previewed });
    const first = await host.confirmDelete({ roots: [target('root')], version, ...confirmed });
    attempts.length = 0;

    // 目录暂时读不到：列表报错，批次不能把目标当成已经删除
    listFailure = new Error('fixture: directory unavailable');
    await expect(host.retryDeleteBatch({ batchId: first.batchId, interactive: true })).rejects.toThrow('directory unavailable');
    listFailure = null;

    expect(attempts).toEqual([]);
    expect(batchFiles()).toHaveLength(1);
    expect(storedIds()).toEqual(['child-b', 'root']);
    expect(first.deletedIds).toEqual(['child-a']);
    expect(lifecycle.isFrozen('root')).toBe(true);
  });

  test('an unfinished batch can be cancelled, which releases its sessions', async () => {
    add('root');
    add('child', 'root');
    failing.add('child');
    const host = startHost();
    const { version } = await host.previewDelete({ roots: [target('root')], ...previewed });
    const first = await host.confirmDelete({ roots: [target('root')], version, ...confirmed });

    await expect(host.cancelDeleteBatch({ batchId: first.batchId, interactive: false }))
      .rejects.toMatchObject({ code: 'DELETE_CONFIRMATION_REQUIRED' });
    const cancelled = await host.cancelDeleteBatch({ batchId: first.batchId, interactive: true });

    expect(cancelled.batchId).toBe(first.batchId);
    expect([...cancelled.pendingIds].sort()).toEqual(['child', 'root']);
    expect(batchFiles()).toEqual([]);
    expect(lifecycle.isFrozen('root')).toBe(false);
    expect([...storedIds()].sort()).toEqual(['child', 'root']);
    await expect(host.retryDeleteBatch({ batchId: first.batchId, interactive: true }))
      .rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' });
  });

  test('an unreadable batch file is set aside and the host still starts', () => {
    fs.mkdirSync(path.join(dataDir, 'session-deletions', 'batches'), { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'session-deletions', 'batches', 'broken.json'), '{not json');
    add('root');

    expect(() => startHost()).not.toThrow();

    expect(batchFiles()).toEqual(['broken.json.invalid']);
    expect(lifecycle.isFrozen('root')).toBe(false);
  });

  test('nothing deletes without a confirmation the interactive connection obtained', async () => {
    add('root');
    add('child', 'root');
    const host = startHost();

    await expect(host.confirmDelete({ roots: [target('root')], version: 'made-up', ...confirmed }))
      .rejects.toMatchObject({ code: 'DELETE_CONFIRMATION_REQUIRED' });
    await expect(host.retryDeleteBatch({ batchId: 'made-up', interactive: false }))
      .rejects.toMatchObject({ code: 'DELETE_CONFIRMATION_REQUIRED' });

    const { version } = await host.previewDelete({ roots: [target('root')], ...previewed });
    // 另一个连接拿到预览版本也不能用
    await expect(host.confirmDelete({ roots: [target('root')], version, ...confirmed, clientKey: 'someone-else' }))
      .rejects.toMatchObject({ code: 'DELETE_PREVIEW_CHANGED' });
    // 自己预览的版本，非交互式连接也不能确认
    await expect(host.confirmDelete({ roots: [target('root')], version, ...confirmed, interactive: false }))
      .rejects.toMatchObject({ code: 'DELETE_CONFIRMATION_REQUIRED' });
    // 宿主重启后内存里的预览没有了
    await expect(startHost().confirmDelete({ roots: [target('root')], version, ...confirmed }))
      .rejects.toMatchObject({ code: 'DELETE_CONFIRMATION_REQUIRED' });

    expect(attempts).toEqual([]);
    expect(storedIds()).toEqual(['child', 'root']);
    expect(batchFiles()).toEqual([]);
  });

  test('cancelling writes nothing, a repeated confirmation reuses its batch and an unreadable scope refuses', async () => {
    add('root');
    add('child', 'root');
    add('other');
    const host = startHost();

    // 用户看完预览取消：没有任何写入
    await host.previewDelete({ roots: [target('root')], ...previewed });
    expect(batchFiles()).toEqual([]);
    expect(attempts).toEqual([]);

    // 确认时读不到范围：拒绝，不删除任何东西
    const scoped = await host.previewDelete({ roots: [target('root')], ...previewed });
    listFailure = new Error('fixture: discovery failed');
    await expect(host.confirmDelete({ roots: [target('root')], version: scoped.version, ...confirmed })).rejects.toThrow('discovery failed');
    listFailure = null;
    expect(attempts).toEqual([]);
    expect(batchFiles()).toEqual([]);

    const first = await host.confirmDelete({ roots: [target('root')], version: scoped.version, ...confirmed });
    const again = await host.confirmDelete({ roots: [target('root')], version: scoped.version, ...confirmed });

    expect(again.batchId).toBe(first.batchId);
    expect(attempts.filter((id) => id !== 'other')).toEqual(['child', 'root']);
    expect(storedIds()).toEqual(['other']);
  });

  test('children go before their root, roots in id order, and one failing tree leaves the other trees alone', async () => {
    add('root-z');
    add('z-child', 'root-z');
    add('root-a');
    add('a-child', 'root-a');
    failing.add('a-child');
    const host = startHost();
    const roots = [target('root-z'), target('root-a')];
    const { version } = await host.previewDelete({ roots, ...previewed });

    const result = await host.confirmDelete({ roots, version, ...confirmed });

    expect(attempts).toEqual(['a-child', 'z-child', 'root-z']);
    expect(result.deletedIds).toEqual(['z-child', 'root-z']);
    expect([...result.pendingIds].sort()).toEqual(['a-child', 'root-a']);
    expect(lifecycle.isFrozen('root-a')).toBe(true);
    expect(lifecycle.isFrozen('root-z')).toBe(false);
  });

  test('overlapping roots keep a failing child blocking its ancestor even when the child sorts earlier', async () => {
    add('b-parent');
    add('a-child', 'b-parent');
    failing.add('a-child');
    const host = startHost();
    const roots = [target('a-child'), target('b-parent'), target('b-parent')];
    const preview = await host.previewDelete({ roots, ...previewed });

    expect(preview.sessions.map((session) => session.sessionId).sort()).toEqual(['a-child', 'b-parent']);
    expect(preview.subsessionCount).toBe(1);

    const result = await host.confirmDelete({ roots, version: preview.version, ...confirmed });
    expect(attempts).toEqual(['a-child']);
    expect(result.deletedIds).toEqual([]);
    expect([...result.pendingIds].sort()).toEqual(['a-child', 'b-parent']);
    expect(storedIds()).toEqual(['a-child', 'b-parent']);
  });

  test('confirmDelete acquires the tree lock before resolving scope so a concurrent child cannot be orphaned', async () => {
    add('root');
    add('child-1', 'root');
    const host = startHost();
    const { version } = await host.previewDelete({ roots: [target('root')], ...previewed });

    let enterLock!: () => void;
    let releaseLock!: () => void;
    const entered = new Promise<void>((resolve) => { enterLock = resolve; });
    const held = new Promise<void>((resolve) => { releaseLock = resolve; });
    const holding = withSessionTreeLock(dataDir, 'root', async () => {
      enterLock();
      await held;
      add('child-2', 'root');
    });
    await entered;

    const confirmation = host.confirmDelete({ roots: [target('root')], version, ...confirmed });
    releaseLock();
    await holding;

    await expect(confirmation).rejects.toMatchObject({ code: 'DELETE_PREVIEW_CHANGED' });
    expect(attempts).toEqual([]);
    expect(storedIds()).toEqual(['child-1', 'child-2', 'root']);
    expect(batchFiles()).toEqual([]);
    expect(lifecycle.isFrozen('root')).toBe(false);
  });

  test('concurrent confirmations for the same preview share one batch execution', async () => {
    add('root');
    add('child', 'root');
    const host = startHost();
    const { version } = await host.previewDelete({ roots: [target('root')], ...previewed });

    const [first, second] = await Promise.all([
      host.confirmDelete({ roots: [target('root')], version, ...confirmed }),
      host.confirmDelete({ roots: [target('root')], version, ...confirmed }),
    ]);

    expect(first.batchId).toBe(second.batchId);
    expect(attempts).toEqual(['child', 'root']);
    expect(storedIds()).toEqual([]);
    expect(lifecycle.isFrozen('root')).toBe(false);
  });

  test('session.delete holds the tree lock across confirmation check and deletion', async () => {
    add('root');
    const host = startHost();
    const routes = createSessionDeletionRoutes({
      batches: host,
      deleteSession: async ({ sessionId }) => {
        attempts.push(sessionId);
        sessions.delete(sessionId);
        return { deleted: true };
      },
      detachSubsessions: async () => ({ detachedIds: [] }),
    });

    let enterLock!: () => void;
    let releaseLock!: () => void;
    const entered = new Promise<void>((resolve) => { enterLock = resolve; });
    const held = new Promise<void>((resolve) => { releaseLock = resolve; });
    const holding = withSessionTreeLock(dataDir, 'root', async () => {
      enterLock();
      await held;
      add('late-child', 'root');
    });
    await entered;

    const deleting = routes.handleRequest('session.delete', { directory: DIRECTORY, sessionId: 'root' }, { clientKey: 'ui-1', interactive: true });
    releaseLock();
    await holding;

    await expect(deleting).rejects.toMatchObject({ code: 'DELETE_CONFIRMATION_REQUIRED' });
    expect(attempts).toEqual([]);
    expect(storedIds()).toEqual(['late-child', 'root']);
  });
});

  test('requiresConfirmation and previewDelete detect cross-directory worktree subsessions', async () => {
    add('root', undefined, false, '/repo/main');
    add('child', 'root', false, '/repo/.worktrees/child');
    const host = startHost();

    expect(await host.requiresConfirmation({ sessionId: 'root', directory: '/repo/main' })).toBe(true);

    const preview = await host.previewDelete({
      roots: [{ sessionId: 'root', directory: '/repo/main' }],
      ...previewed,
    });
    expect(preview.sessions.map((session) => session.sessionId).sort()).toEqual(['child', 'root']);
    expect(preview.sessions.find((session) => session.sessionId === 'child')?.directory).toBe('/repo/.worktrees/child');
    expect(preview.subsessionCount).toBe(1);
  });

  test('confirmDelete with subsessionPolicy=detach detaches cross-directory direct subsessions and deletes only root sessions', async () => {
    add('root', undefined, false, '/repo/main');
    add('child', 'root', false, '/repo/.worktrees/child');
    add('grandchild', 'child', false, '/repo/.worktrees/grand');
    const host = startHost();
    const roots = [{ sessionId: 'root', directory: '/repo/main' }];
    const { version } = await host.previewDelete({ roots, ...previewed });

    const result = await host.confirmDelete({ roots, version, subsessionPolicy: 'detach', ...confirmed });

    expect(result.deletedIds).toEqual(['root']);
    expect(result.pendingIds).toEqual([]);
    expect(attempts).toEqual(['root']);
    expect(detached).toEqual([{
      sessionId: 'child',
      directory: '/repo/.worktrees/child',
      reason: 'parent_deleted',
      parentTitle: 'root',
    }]);
    expect(storedIds()).toEqual(['child', 'grandchild']);
    expect(sessions.get('grandchild')?.lineage?.parentSessionId).toBe('child');
  });

  test('confirmDelete with subsessionPolicy=detach aborts root deletion if any child detachment fails', async () => {
    add('root', undefined, false, '/repo/main');
    add('child-a', 'root', false, '/repo/main');
    add('child-b', 'root', false, '/repo/.worktrees/child-b');
    detachFailure.add('child-b');
    const host = startHost();
    const roots = [{ sessionId: 'root', directory: '/repo/main' }];
    const { version } = await host.previewDelete({ roots, ...previewed });

    await expect(host.confirmDelete({ roots, version, subsessionPolicy: 'detach', ...confirmed }))
      .rejects.toThrow('cannot detach child-b');

    expect(attempts).toEqual([]);
    expect(storedIds()).toEqual(['child-a', 'child-b', 'root']);
    expect(batchFiles()).toEqual([]);
    expect(lifecycle.isFrozen('root')).toBe(false);
  });

  test('defers parent_deleted notification until after root deletion succeeds', async () => {
    add('root');
    add('child-a', 'root');
    add('child-b', 'root');
    const notifications: string[] = [];
    const customHost = createSessionDeletionBatches({
      dataDir,
      lifecycle: createSessionLifecycle(createSessionDeletionJournal(dataDir)),
      listAllSessions: async () => [...sessions].map(([sessionId, entry]) => summaryOf(sessionId, entry)),
      deleteSession: async ({ sessionId }) => {
        attempts.push(sessionId);
        if (failing.has(sessionId)) {
          failing.delete(sessionId);
          throw new Error(`fixture: ${sessionId} is busy`);
        }
        sessions.delete(sessionId);
      },
      detachSubsession: async (input) => {
        if (detachFailure.has(input.sessionId)) throw new Error(`fixture: cannot detach ${input.sessionId}`);
        expect(input.skipNotice).toBe(true);
        const entry = sessions.get(input.sessionId);
        if (entry) {
          delete entry.lineage;
          detached.push(input);
        }
      },
      notifyParentDeleted: async (input) => {
        notifications.push(input.sessionId);
      },
    });

    // Failure in detaching child-b sends zero notifications to child-a.
    detachFailure.add('child-b');
    const p1 = await customHost.previewDelete({ roots: [target('root')], ...previewed });
    await expect(customHost.confirmDelete({ roots: [target('root')], version: p1.version, subsessionPolicy: 'detach', ...confirmed }))
      .rejects.toThrow('cannot detach child-b');
    expect(notifications).toEqual([]);
    detachFailure.clear();

    // Reset child-a lineage and test root deletion failure -> zero notifications.
    add('child-a', 'root');
    failing.add('root');
    const p2 = await customHost.previewDelete({ roots: [target('root')], ...previewed });
    const failedRoot = await customHost.confirmDelete({ roots: [target('root')], version: p2.version, subsessionPolicy: 'detach', ...confirmed });
    expect(failedRoot.deletedIds).toEqual([]);
    expect(notifications).toEqual([]);

    // Re-attach and succeed -> both children get notified after root deletion.
    add('child-a', 'root');
    add('child-b', 'root');
    const p3 = await customHost.previewDelete({ roots: [target('root')], ...previewed });
    const succeeded = await customHost.confirmDelete({ roots: [target('root')], version: p3.version, subsessionPolicy: 'detach', ...confirmed });
    expect(succeeded.deletedIds).toEqual(['root']);
    expect(notifications).toEqual(['child-a', 'child-b']);
  });

describe('session deletion routes', () => {
  const context = { clientKey: 'ui-1', interactive: true };

  test('a session with subsessions needs a confirmation, a standalone session deletes as before', async () => {
    add('root');
    add('child', 'root');
    add('fork');
    const host = startHost();
    const routes = createSessionDeletionRoutes({
      batches: host,
      deleteSession: async ({ sessionId }) => {
        attempts.push(sessionId);
        sessions.delete(sessionId);
        return { deleted: true };
      },
      detachSubsessions: async () => ({ detachedIds: [] }),
    });

    expect(routes.handles('session.delete')).toBe(true);
    expect(routes.handles('session.previewDelete')).toBe(true);
    expect(routes.handles('session.confirmDelete')).toBe(true);
    expect(routes.handles('session.retryDeleteBatch')).toBe(true);
    expect(routes.handles('session.cancelDeleteBatch')).toBe(true);
    expect(routes.handles('session.dispose')).toBe(false);

    await expect(routes.handleRequest('session.delete', { directory: DIRECTORY, sessionId: 'root' }, context))
      .rejects.toMatchObject({ code: 'DELETE_CONFIRMATION_REQUIRED' });
    expect(attempts).toEqual([]);

    expect(await routes.handleRequest('session.delete', { directory: DIRECTORY, sessionId: 'fork' }, context)).toEqual({ deleted: true });
    expect(storedIds()).toEqual(['child', 'root']);

    await expect(routes.handleRequest('session.previewDelete', {}, context)).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    await expect(routes.handleRequest('session.previewDelete', { roots: Array.from({ length: 101 }, () => target('fork')) }, context))
      .rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    await expect(routes.handleRequest('session.confirmDelete', { roots: [] }, context)).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
  });

  test('session.detachSubsessions detaches cross-directory active direct subsessions under tree lock without deleting parent', async () => {
    add('parent', undefined, false, '/repo/main');
    add('child', 'parent', false, '/repo/.worktrees/child');
    add('archived-child', 'parent', true, '/repo/main');
    add('grandchild', 'child', false, '/repo/.worktrees/grand');
    const routes = createSessionDeletionRoutesFor({
      dataDir,
      lifecycle,
      sessionManager: {
        list: async () => ({ sessions: [...sessions].map(([sessionId, entry]) => summaryOf(sessionId, entry)) }),
        delete: async ({ sessionId }) => {
          attempts.push(sessionId);
          sessions.delete(sessionId);
          return { deleted: true };
        },
      },
      detachSubsession: async (input) => {
        if (detachFailure.has(input.sessionId)) throw new Error(`fixture: cannot detach ${input.sessionId}`);
        const entry = sessions.get(input.sessionId);
        if (!entry) return;
        delete entry.lineage;
        detached.push(input);
      },
    });
    const roots = [{ sessionId: 'parent', directory: '/repo/main' }];

    const result = await routes.handleRequest('session.detachSubsessions', { roots }, { clientKey: 'ui-1', interactive: true });

    expect(result).toEqual({ detachedIds: ['child'] });
    expect(detached).toEqual([{
      sessionId: 'child',
      directory: '/repo/.worktrees/child',
      reason: 'parent_archived',
    }]);
    expect(storedIds()).toEqual(['archived-child', 'child', 'grandchild', 'parent']);
    expect(attempts).toEqual([]);
  });

  test('the routes pass the connection class through, so a non-interactive caller cannot confirm', async () => {
    add('root');
    add('child', 'root');
    const host = startHost();
    const routes = createSessionDeletionRoutes({
      batches: host,
      deleteSession: async () => ({ deleted: true }),
      detachSubsessions: async () => ({ detachedIds: [] }),
    });
    const script = { clientKey: 'script-1', interactive: false };

    const roots = [target('root')];
    const preview = await host.previewDelete({ roots, clientKey: script.clientKey });

    await expect(routes.handleRequest('session.confirmDelete', { roots, version: preview.version }, script))
      .rejects.toMatchObject({ code: 'DELETE_CONFIRMATION_REQUIRED' });
    expect(attempts).toEqual([]);
  });
});
