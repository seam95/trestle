import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

import type {
  DeleteBatchResult,
  DeletePreview,
  DeletePreviewSession,
  SessionSummary,
  SessionTarget,
} from '@pialo/contracts';

import { writeFileAtomicSync } from '../shared/atomic-write.js';
import { withFileLock } from '../shared/file-lock.js';
import { errorCodeOf, PiHostError } from './errors.js';
import type { SessionLifecycle } from './session-lifecycle.js';

const SAFE_ID = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,198}[A-Za-z0-9])?$/;
const PREVIEW_TTL_MS = 10 * 60_000;
const PREVIEW_LIMIT = 100;
const LOCK_WAIT_MS = 10_000;
const BATCHES_DIR = 'batches';

const absolutePath = z.string().refine((value) => path.isAbsolute(value));
const targetSchema = z.object({ sessionId: z.string().regex(SAFE_ID), directory: absolutePath });
const batchSchema = z.object({
  version: z.literal(1),
  batchId: z.string().regex(SAFE_ID),
  grantedTo: z.literal('interactive'),
  targets: z.array(targetSchema),
  trees: z.array(z.array(z.string())),
  deletedIds: z.array(z.string()),
});

type Batch = z.infer<typeof batchSchema>;

interface Preview {
  key: string;
  clientKey: string;
  result: DeleteBatchResult | null;
  inFlight: Promise<DeleteBatchResult> | null;
  expiresAt: number;
}

interface Scope {
  key: string;
  sessions: DeletePreviewSession[];
  trees: string[][];
  subsessionCount: number;
  listed: Map<string, SessionSummary>;
}

export interface SessionDeletionBatchesDependencies {
  dataDir: string;
  lifecycle: SessionLifecycle;
  listAllSessions: () => Promise<SessionSummary[]>;
  deleteSession: (target: SessionTarget) => Promise<void>;
  detachSubsession: (input: import('./subsessions-host.js').DetachSubsessionInput) => Promise<void>;
  notifyParentDeleted?: ((input: {
    sessionId: string;
    directory: string;
    parentTitle: string;
    parentSessionId: string;
  }) => Promise<void>) | undefined;
}

export type SubsessionDeletePolicy = 'delete' | 'detach';

export interface SessionDeletionBatches {
  previewDelete: (request: { roots: SessionTarget[]; clientKey: string }) => Promise<DeletePreview>;
  confirmDelete: (request: {
    roots: SessionTarget[];
    version: string;
    clientKey: string;
    interactive: boolean;
    subsessionPolicy?: SubsessionDeletePolicy | undefined;
  }) => Promise<DeleteBatchResult>;
  retryDeleteBatch: (request: { batchId: string; interactive: boolean }) => Promise<DeleteBatchResult>;
  cancelDeleteBatch: (request: { batchId: string; interactive: boolean }) => Promise<DeleteBatchResult>;
  requiresConfirmation: (target: SessionTarget) => Promise<boolean>;
  deleteSingle: <Result>(target: SessionTarget, perform: () => Promise<Result>) => Promise<Result>;
}

export async function withSessionTreeLocks<Result>(
  dataDir: string,
  sessionIds: readonly string[],
  action: () => Promise<Result>,
): Promise<Result> {
  const ordered = [...new Set(sessionIds)].sort();
  const hold = (index: number): Promise<Result> => (index === ordered.length
    ? action()
    : withSessionTreeLock(dataDir, ordered[index] ?? '', () => hold(index + 1)));
  return hold(0);
}

const treeLockOf = (dataDir: string, sessionId: string): string => path.join(
  dataDir,
  'session-deletions',
  `${createHash('sha256').update(sessionId).digest('hex')}.tree.lock`,
);

export async function withSessionTreeLock<Result>(dataDir: string, sessionId: string, action: () => Promise<Result>): Promise<Result> {
  try {
    return await withFileLock(treeLockOf(dataDir, sessionId), action, { waitMs: LOCK_WAIT_MS });
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'FILE_LOCK_BUSY') {
      throw new PiHostError('SESSION_BUSY', 'These sessions are being changed by another request. Retry in a moment.');
    }
    throw error;
  }
}

const CONFIRMATION_REQUIRED = 'Deleting a session together with its subsessions needs a preview and a confirmation from the interactive UI.';
const byId = (left: SessionTarget, right: SessionTarget): number => left.sessionId.localeCompare(right.sessionId);

const pendingOf = (batch: Batch): string[] => batch.targets
  .filter((target) => !batch.deletedIds.includes(target.sessionId))
  .map((target) => target.sessionId);

const resultOf = (batch: Batch): DeleteBatchResult => ({
  batchId: batch.batchId,
  deletedIds: [...batch.deletedIds],
  pendingIds: pendingOf(batch),
});

export function createSessionDeletionBatches(dependencies: SessionDeletionBatchesDependencies): SessionDeletionBatches {
  const root = path.join(dependencies.dataDir, 'session-deletions');
  const batchesDir = path.join(root, BATCHES_DIR);
  const fileOf = (batchId: string) => path.join(batchesDir, `${batchId}.json`);
  const open = new Map<string, Batch>();
  const running = new Map<string, Promise<DeleteBatchResult>>();
  const previews = new Map<string, Preview>();

  const verifyBatchesDir = (): void => {
    const entry = fs.lstatSync(batchesDir, { throwIfNoEntry: false });
    if (entry && !entry.isDirectory()) throw new Error('Deletion batches must be a directory');
  };
  const save = (batch: Batch): void => {
    verifyBatchesDir();
    fs.mkdirSync(batchesDir, { recursive: true, mode: 0o700 });
    writeFileAtomicSync(fileOf(batch.batchId), JSON.stringify(batch), { mode: 0o600 });
  };
  const close = (batch: Batch): void => {
    verifyBatchesDir();
    fs.rmSync(fileOf(batch.batchId), { force: true });
    open.delete(batch.batchId);
  };
  const refreeze = (): void => {
    dependencies.lifecycle.setDeletionFreeze([...open.values()].flatMap(pendingOf));
  };
  const settle = (batch: Batch, sessionId: string): boolean => {
    if (batch.deletedIds.includes(sessionId)) return false;
    batch.deletedIds.push(sessionId);
    for (const other of open.values()) {
      if (other === batch || !other.targets.some((target) => target.sessionId === sessionId)) continue;
      settle(other, sessionId);
      if (pendingOf(other).length === 0) close(other);
      else save(other);
    }
    return true;
  };

  for (const name of fs.existsSync(batchesDir) ? fs.readdirSync(batchesDir) : []) {
    if (!name.endsWith('.json')) continue;
    const file = path.join(batchesDir, name);
    let batch: Batch;
    try {
      batch = batchSchema.parse(JSON.parse(fs.readFileSync(file, 'utf8')));
    } catch (error) {
      fs.renameSync(file, `${file}.invalid`);
      console.warn(`[pi] an unreadable deletion batch was set aside: ${file}`, error);
      continue;
    }
    if (pendingOf(batch).length === 0) fs.rmSync(file, { force: true });
    else open.set(batch.batchId, batch);
  }
  refreeze();

  const listAll = async (): Promise<Map<string, SessionSummary>> => new Map(
    (await dependencies.listAllSessions()).map((summary) => [summary.sessionId, summary]),
  );

  const validateRoots = (roots: readonly SessionTarget[]): void => {
    for (const root of roots) {
      if (!SAFE_ID.test(root.sessionId) || !path.isAbsolute(root.directory)) {
        throw new PiHostError('INVALID_PARAMS', 'A session id and an absolute directory are required');
      }
    }
  };

  const resolveScope = async (roots: SessionTarget[]): Promise<Scope> => {
    validateRoots(roots);
    const listed = await listAll();
    const uniqueRoots: SessionTarget[] = [];
    const seenRoots = new Set<string>();
    for (const root of roots) {
      if (!listed.has(root.sessionId)) {
        throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${root.sessionId}`);
      }
      if (seenRoots.has(root.sessionId)) continue;
      seenRoots.add(root.sessionId);
      uniqueRoots.push(root);
    }
    const childrenOf = new Map<string, string[]>();
    for (const summary of listed.values()) {
      const parent = summary.lineage?.parentSessionId;
      if (parent) childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), summary.sessionId].sort());
    }
    const hasAncestorInRoots = (sessionId: string): boolean => {
      const visited = new Set<string>([sessionId]);
      let parent = listed.get(sessionId)?.lineage?.parentSessionId;
      while (parent && !visited.has(parent)) {
        if (seenRoots.has(parent)) return true;
        visited.add(parent);
        parent = listed.get(parent)?.lineage?.parentSessionId;
      }
      return false;
    };
    const topRoots = uniqueRoots.filter((root) => !hasAncestorInRoots(root.sessionId)).sort(byId);
    const sessions: DeletePreviewSession[] = [];
    const trees: string[][] = [];
    const seen = new Set<string>();
    for (const root of topRoots) {
      const tree: string[] = [];
      const visit = (sessionId: string): void => {
        const summary = listed.get(sessionId);
        if (!summary || seen.has(sessionId)) return;
        seen.add(sessionId);
        for (const child of childrenOf.get(sessionId) ?? []) visit(child);
        tree.push(sessionId);
        sessions.push({ sessionId, directory: summary.directory, title: summary.title, archived: summary.archivedAt !== undefined });
      };
      visit(root.sessionId);
      if (tree.length === 0) throw new PiHostError('SESSION_NOT_FOUND', `Unknown session: ${root.sessionId}`);
      trees.push(tree);
    }
    const key = JSON.stringify(sessions.map((session) => [session.sessionId, session.directory]).sort());
    const topRootIds = new Set(topRoots.map((root) => root.sessionId));
    return {
      key,
      sessions,
      trees,
      subsessionCount: sessions.filter((session) => !topRootIds.has(session.sessionId)).length,
      listed,
    };
  };

  const withTreeLocks = <Result>(roots: readonly string[], action: () => Promise<Result>): Promise<Result> => (
    withSessionTreeLocks(dependencies.dataDir, roots, action)
  );

  const executeLocked = async (batch: Batch, initialPresent?: Map<string, SessionSummary>): Promise<DeleteBatchResult> => {
    const present = initialPresent ?? await listAll();
    for (const target of batch.targets) {
      if (!present.has(target.sessionId)) settle(batch, target.sessionId);
    }
    for (const tree of batch.trees) {
      let blocked = false;
      for (const sessionId of tree) {
        if (blocked || batch.deletedIds.includes(sessionId)) continue;
        const target = batch.targets.find((candidate) => candidate.sessionId === sessionId);
        if (!target) continue;
        try {
          await dependencies.deleteSession(target);
        } catch (error) {
          if (errorCodeOf(error) !== 'SESSION_NOT_FOUND') {
            blocked = true;
            continue;
          }
        }
        settle(batch, sessionId);
        save(batch);
      }
    }
    const pending = pendingOf(batch);
    if (pending.length === 0) close(batch);
    else save(batch);
    refreeze();
    return resultOf(batch);
  };

  const run = async (batch: Batch): Promise<DeleteBatchResult> => {
    const inFlight = running.get(batch.batchId);
    if (inFlight) return inFlight;
    const task = withTreeLocks(batch.trees.map((tree) => tree.at(-1) ?? batch.batchId), () => executeLocked(batch))
      .finally(() => { running.delete(batch.batchId); });
    running.set(batch.batchId, task);
    return task;
  };

  const requiresConfirmation = async (target: SessionTarget): Promise<boolean> => {
    const listed = await listAll();
    return [...listed.values()].some((summary) => summary.lineage?.parentSessionId === target.sessionId);
  };

  interface DetachedChildNotice {
    sessionId: string;
    directory: string;
    parentTitle: string;
  }

  const detachDirectSubsessions = async (
    scope: Scope,
  ): Promise<{ scope: Scope; detachedByRoot: Map<string, DetachedChildNotice[]> }> => {
    const rootIds = scope.trees
      .map((tree) => tree.at(-1))
      .filter((sessionId): sessionId is string => sessionId !== undefined);
    const detachedByRoot = new Map<string, DetachedChildNotice[]>();
    const deferNotice = dependencies.notifyParentDeleted !== undefined;
    for (const rootId of rootIds) {
      const root = scope.listed.get(rootId);
      if (!root) continue;
      const children = [...scope.listed.values()].filter((summary) => summary.lineage?.parentSessionId === rootId);
      const noticed: DetachedChildNotice[] = [];
      for (const child of children) {
        const input: import('./subsessions-host.js').DetachSubsessionInput = {
          sessionId: child.sessionId,
          directory: child.directory,
          reason: 'parent_deleted',
          parentTitle: root.title,
        };
        if (deferNotice) input.skipNotice = true;
        await dependencies.detachSubsession(input);
        if (child.archivedAt === undefined) {
          noticed.push({ sessionId: child.sessionId, directory: child.directory, parentTitle: root.title });
        }
      }
      if (noticed.length > 0) detachedByRoot.set(rootId, noticed);
    }
    const sessions: DeletePreviewSession[] = rootIds.flatMap((sessionId) => {
      const summary = scope.listed.get(sessionId);
      return summary === undefined
        ? []
        : [{ sessionId, directory: summary.directory, title: summary.title, archived: summary.archivedAt !== undefined }];
    });
    return {
      scope: { ...scope, sessions, trees: sessions.map((session) => [session.sessionId]), subsessionCount: 0 },
      detachedByRoot,
    };
  };

  return {
    previewDelete: async ({ roots, clientKey }) => {
      const scope = await resolveScope(roots);
      const now = Date.now();
      for (const [version, preview] of previews) {
        if (preview.expiresAt < now) previews.delete(version);
      }
      while (previews.size >= PREVIEW_LIMIT) previews.delete(previews.keys().next().value ?? '');
      const version = randomUUID();
      previews.set(version, { key: scope.key, clientKey, result: null, inFlight: null, expiresAt: now + PREVIEW_TTL_MS });
      return { version, sessions: scope.sessions, subsessionCount: scope.subsessionCount };
    },

    confirmDelete: async ({ roots, version, clientKey, interactive, subsessionPolicy }) => {
      if (!interactive) throw new PiHostError('DELETE_CONFIRMATION_REQUIRED', CONFIRMATION_REQUIRED);
      const preview = previews.get(version);
      if (!preview || preview.expiresAt < Date.now()) throw new PiHostError('DELETE_CONFIRMATION_REQUIRED', CONFIRMATION_REQUIRED);
      if (preview.clientKey !== clientKey) {
        throw new PiHostError('DELETE_PREVIEW_CHANGED', 'The sessions to delete changed since the preview. Preview again.');
      }
      validateRoots(roots);
      if (preview.result) return preview.result;
      if (preview.inFlight) return preview.inFlight;
      const task = withTreeLocks(roots.map((root) => root.sessionId), async () => {
        if (preview.result) return preview.result;
        const scope = await resolveScope(roots);
        if (preview.key !== scope.key) {
          throw new PiHostError('DELETE_PREVIEW_CHANGED', 'The sessions to delete changed since the preview. Preview again.');
        }
        const detached = subsessionPolicy === 'detach' ? await detachDirectSubsessions(scope) : null;
        const deletionScope = detached ? detached.scope : scope;
        const batch: Batch = {
          version: 1,
          batchId: randomUUID(),
          grantedTo: 'interactive',
          targets: deletionScope.sessions.map(({ sessionId, directory }) => ({ sessionId, directory })),
          trees: deletionScope.trees,
          deletedIds: [],
        };
        save(batch);
        open.set(batch.batchId, batch);
        refreeze();
        const execution = executeLocked(batch, deletionScope.listed).finally(() => { running.delete(batch.batchId); });
        running.set(batch.batchId, execution);
        preview.result = await execution;
        if (dependencies.notifyParentDeleted !== undefined && detached && detached.detachedByRoot.size > 0) {
          const deleted = new Set(preview.result.deletedIds);
          for (const [parentSessionId, children] of detached.detachedByRoot) {
            if (!deleted.has(parentSessionId)) continue;
            for (const child of children) {
              await dependencies.notifyParentDeleted({
                sessionId: child.sessionId,
                directory: child.directory,
                parentTitle: child.parentTitle,
                parentSessionId,
              }).catch((error: Error) => {
                console.warn(`[pi] parent-deleted notification failed for ${child.sessionId}`, error);
              });
            }
          }
        }
        return preview.result;
      }).finally(() => {
        if (preview.inFlight === task) preview.inFlight = null;
      });
      preview.inFlight = task;
      return task;
    },

    retryDeleteBatch: async ({ batchId, interactive }) => {
      if (!interactive) throw new PiHostError('DELETE_CONFIRMATION_REQUIRED', CONFIRMATION_REQUIRED);
      const batch = open.get(batchId);
      if (!batch) throw new PiHostError('SESSION_NOT_FOUND', `Unknown deletion batch: ${batchId}`);
      return run(batch);
    },

    cancelDeleteBatch: async ({ batchId, interactive }) => {
      if (!interactive) throw new PiHostError('DELETE_CONFIRMATION_REQUIRED', CONFIRMATION_REQUIRED);
      const batch = open.get(batchId);
      if (!batch) throw new PiHostError('SESSION_NOT_FOUND', `Unknown deletion batch: ${batchId}`);
      if (running.has(batchId)) throw new PiHostError('SESSION_BUSY', 'This batch is still deleting. Retry in a moment.');
      const result = resultOf(batch);
      close(batch);
      refreeze();
      return result;
    },

    requiresConfirmation,

    deleteSingle: (target, perform) => withSessionTreeLock(dependencies.dataDir, target.sessionId, async () => {
      if (await requiresConfirmation(target)) {
        throw new PiHostError('DELETE_CONFIRMATION_REQUIRED', 'This session has subsessions that would be deleted with it. Preview the scope, then confirm it.');
      }
      return perform();
    }),
  };
}
