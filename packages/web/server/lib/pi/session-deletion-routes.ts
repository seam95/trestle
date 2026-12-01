import { z } from 'zod';

import type { DeleteBatchResult, DeletePreview, SessionTarget, WireJson, WsMethodName } from '@pialo/contracts';

import { createSessionDeletionBatches, withSessionTreeLocks, type SessionDeletionBatches } from './session-deletion-batches.js';
import { PiHostError } from './errors.js';
import type { PiSessionManager } from './session-manager.js';
import type { SessionLifecycle } from './session-lifecycle.js';

const SAFE_ID = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,198}[A-Za-z0-9])?$/;
export const SESSION_DELETION_METHODS: ReadonlySet<WsMethodName> = new Set<WsMethodName>([
  'session.delete',
  'session.previewDelete',
  'session.confirmDelete',
  'session.retryDeleteBatch',
  'session.cancelDeleteBatch',
  'session.detachSubsessions',
]);

const targetSchema = z.object({ sessionId: z.string().regex(SAFE_ID), directory: z.string().min(1) });
const rootsSchema = z.array(targetSchema).min(1).max(100);

export interface SessionDeletionRequestContext {
  clientKey: string;
  interactive: boolean;
}

export interface SessionDeletionRoutesDependencies {
  batches: SessionDeletionBatches;
  deleteSession: (input: { directory: string; sessionId: string }) => Promise<{ deleted: true }>;
  detachSubsessions: (roots: SessionTarget[]) => Promise<{ detachedIds: string[] }>;
}

export interface SessionDeletionRoutes {
  handles: (method: WsMethodName) => boolean;
  handleRequest: (method: WsMethodName, params: WireJson, context: SessionDeletionRequestContext) => Promise<WireJson>;
}

function parse<Schema extends z.ZodType>(schema: Schema, params: WireJson): z.infer<Schema> {
  const parsed = schema.safeParse(params);
  if (!parsed.success) {
    throw new PiHostError('INVALID_PARAMS', parsed.error.issues.map((issue) => issue.message).join('; '));
  }
  return parsed.data;
}

const wireResult = <Value>(value: Value): WireJson => {
  // SAFETY: the callers pass contract objects the wire carries as JSON.
  return JSON.parse(JSON.stringify(value)) as WireJson;
};

export function createSessionDeletionRoutes(dependencies: SessionDeletionRoutesDependencies): SessionDeletionRoutes {
  return {
    handles: (method) => SESSION_DELETION_METHODS.has(method),
    handleRequest: async (method, params, context) => {
      switch (method) {
        case 'session.delete': {
          const input = parse(targetSchema, params);
          return wireResult(await dependencies.batches.deleteSingle(input, () => dependencies.deleteSession(input)));
        }
        case 'session.previewDelete': {
          const preview: DeletePreview = await dependencies.batches.previewDelete({ roots: parse(z.object({ roots: rootsSchema }), params).roots, clientKey: context.clientKey });
          return wireResult(preview);
        }
        case 'session.confirmDelete': {
          const input = parse(z.object({
            roots: rootsSchema,
            version: z.string().min(1),
            subsessionPolicy: z.enum(['delete', 'detach']).optional(),
          }), params);
          const result: DeleteBatchResult = await dependencies.batches.confirmDelete({ ...input, ...context });
          return wireResult(result);
        }
        case 'session.retryDeleteBatch': {
          const input = parse(z.object({ batchId: z.string().regex(SAFE_ID) }), params);
          const result: DeleteBatchResult = await dependencies.batches.retryDeleteBatch({ batchId: input.batchId, interactive: context.interactive });
          return wireResult(result);
        }
        case 'session.cancelDeleteBatch': {
          const input = parse(z.object({ batchId: z.string().regex(SAFE_ID) }), params);
          const result: DeleteBatchResult = await dependencies.batches.cancelDeleteBatch({ batchId: input.batchId, interactive: context.interactive });
          return wireResult(result);
        }
        case 'session.detachSubsessions': {
          const input = parse(z.object({ roots: rootsSchema }), params);
          return wireResult(await dependencies.detachSubsessions(input.roots));
        }
        default:
          throw new PiHostError('UNKNOWN_METHOD', `Unknown deletion method: ${String(method)}`);
      }
    },
  };
}

export function createSessionDeletionRoutesFor(dependencies: {
  dataDir: string;
  lifecycle: SessionLifecycle;
  sessionManager: Pick<PiSessionManager, 'list' | 'delete'>;
  detachSubsession: (input: import('./subsessions-host.js').DetachSubsessionInput) => Promise<void>;
  notifyParentDeleted?: ((input: {
    sessionId: string;
    directory: string;
    parentTitle: string;
    parentSessionId: string;
  }) => Promise<void>) | undefined;
}): SessionDeletionRoutes {
  const batches = createSessionDeletionBatches({
    dataDir: dependencies.dataDir,
    lifecycle: dependencies.lifecycle,
    listAllSessions: async () => {
      const listed = await dependencies.sessionManager.list({});
      if (listed.errors?.length) throw new PiHostError('DIRECTORY_INVALID', listed.errors.map((error) => error.error).join('; '));
      return listed.sessions;
    },
    deleteSession: async (target) => {
      await dependencies.sessionManager.delete(target);
    },
    detachSubsession: dependencies.detachSubsession,
    notifyParentDeleted: dependencies.notifyParentDeleted,
  });
  const detachSubsessions = async (roots: SessionTarget[]): Promise<{ detachedIds: string[] }> => {
    const requested = [...new Map(roots.map((root) => [root.sessionId, root])).values()];
    return withSessionTreeLocks(dependencies.dataDir, requested.map((root) => root.sessionId), async () => {
      const listed = await dependencies.sessionManager.list({});
      if (listed.errors?.length) throw new PiHostError('DIRECTORY_INVALID', listed.errors.map((error) => error.error).join('; '));
      const detachedIds: string[] = [];
      for (const root of requested) {
        for (const child of listed.sessions) {
          if (child.lineage?.parentSessionId !== root.sessionId || child.archivedAt !== undefined) continue;
          await dependencies.detachSubsession({
            sessionId: child.sessionId,
            directory: child.directory,
            reason: 'parent_archived',
          });
          detachedIds.push(child.sessionId);
        }
      }
      return { detachedIds };
    });
  };
  return createSessionDeletionRoutes({
    batches,
    deleteSession: (input) => dependencies.sessionManager.delete(input),
    detachSubsessions,
  });
}
