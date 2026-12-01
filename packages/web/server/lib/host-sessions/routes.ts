import express from 'express';
import { z } from 'zod';
import type { Application } from '../shared/http-contracts.js';
import type { createArchiveStore } from './archive-store.js';

type ArchiveStore = ReturnType<typeof createArchiveStore>;

export interface HostSessionRoutesDependencies {
  archiveStore: Pick<ArchiveStore, 'archive' | 'restore'>;
  onArchived?: (entry: { sessionID: string; archivedAt: number | null }) => void;
}

const sessionId = z.string().min(1).max(512);
const archivedAt = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);

const archiveBodySchema = z.object({
  ids: z.array(sessionId).min(1),
  archivedAt,
});

const unarchiveBodySchema = z.object({
  ids: z.array(sessionId).min(1),
});

export const registerHostSessionRoutes = (app: Application, dependencies: HostSessionRoutesDependencies) => {
  const { archiveStore, onArchived = () => {} } = dependencies;

  const announce = (entries: Array<{ id: string; archivedAt: number | null }>) => {
    for (const entry of entries) onArchived({ sessionID: entry.id, archivedAt: entry.archivedAt });
  };

  const succeededIds = (ids: string[], failedIds: string[]) => {
    const failed = new Set(failedIds);
    return ids.filter((id) => !failed.has(id));
  };

  app.post('/api/pialo/sessions/archive', express.json({ limit: '1mb' }), async (req, res) => {
    const body = archiveBodySchema.safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'Invalid session archive request' });
    const ids = [...new Set(body.data.ids)];
    try {
      const { failedIds } = await archiveStore.archive(ids.map((id) => ({ id, archivedAt: body.data.archivedAt })));
      if (failedIds.length === ids.length) {
        return res.status(500).json({ error: 'Failed to save the session archive' });
      }
      const archived = succeededIds(ids, failedIds).map((id) => ({ id, archivedAt: body.data.archivedAt }));
      announce(archived);
      return res.json({ archived, failedIds });
    } catch (error) {
      return res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to archive sessions' });
    }
  });

  app.post('/api/pialo/sessions/unarchive', express.json({ limit: '1mb' }), async (req, res) => {
    const body = unarchiveBodySchema.safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'Invalid session unarchive request' });
    const ids = [...new Set(body.data.ids)];
    try {
      const { failedIds } = await archiveStore.restore(ids);
      if (failedIds.length === ids.length) {
        return res.status(500).json({ error: 'Failed to save the session archive' });
      }
      const restored = succeededIds(ids, failedIds).map((id) => ({ id, archivedAt: null }));
      announce(restored);
      return res.json({ restored, failedIds });
    } catch (error) {
      return res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to unarchive sessions' });
    }
  });
};
