import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createArchiveStore } from './archive-store.js';
import { registerHostSessionRoutes } from './routes.js';

const tempDirs = [];

const makeDataDir = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-host-sessions-'));
  tempDirs.push(dir);
  return dir;
};

const readArchiveFile = (dataDir) => fs.readFileSync(path.join(dataDir, 'sessions-archive.json'), 'utf8');

const createApp = (archiveStore, onArchived) => {
  const app = express();
  registerHostSessionRoutes(app, { archiveStore, onArchived });
  return app;
};

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
  }
  vi.restoreAllMocks();
});

describe('host session routes', () => {
  it('archives sessions, deduplicates ids and announces each one', async () => {
    const dataDir = makeDataDir();
    const archiveStore = createArchiveStore({ dataDir });
    const announced = [];
    const app = createApp(archiveStore, (entry) => announced.push(entry));

    const response = await request(app)
      .post('/api/pialo/sessions/archive')
      .send({ directory: '/repo', ids: ['ses_1', 'ses_2', 'ses_1'], archivedAt: 42 });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      archived: [{ id: 'ses_1', archivedAt: 42 }, { id: 'ses_2', archivedAt: 42 }],
      failedIds: [],
    });
    expect(announced).toEqual([
      { sessionID: 'ses_1', archivedAt: 42 },
      { sessionID: 'ses_2', archivedAt: 42 },
    ]);
    expect(JSON.parse(readArchiveFile(dataDir))).toEqual({ ses_1: 42, ses_2: 42 });
  });

  it('restores sessions and announces the cleared archive timestamp', async () => {
    const dataDir = makeDataDir();
    fs.writeFileSync(path.join(dataDir, 'sessions-archive.json'), JSON.stringify({ ses_1: 42, ses_2: 7 }), 'utf8');
    const archiveStore = createArchiveStore({ dataDir });
    const announced = [];
    const app = createApp(archiveStore, (entry) => announced.push(entry));

    const response = await request(app)
      .post('/api/pialo/sessions/unarchive')
      .send({ ids: ['ses_1'] });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ restored: [{ id: 'ses_1', archivedAt: null }], failedIds: [] });
    expect(announced).toEqual([{ sessionID: 'ses_1', archivedAt: null }]);
    expect(JSON.parse(readArchiveFile(dataDir))).toEqual({ ses_1: null, ses_2: 7 });
  });

  it('rejects an invalid archive body without writing', async () => {
    const dataDir = makeDataDir();
    const app = createApp(createArchiveStore({ dataDir }), () => {});

    for (const body of [
      { ids: [] },
      { ids: ['ses_1'], archivedAt: 0 },
      { ids: ['ses_1'], archivedAt: 'now' },
      { ids: ['ses_1'], archivedAt: Number.MAX_SAFE_INTEGER + 1 },
    ]) {
      const response = await request(app).post('/api/pialo/sessions/archive').send(body);
      expect(response.status).toBe(400);
    }
    expect(fs.existsSync(path.join(dataDir, 'sessions-archive.json'))).toBe(false);
  });

  it('accepts a batch larger than the old 500 id limit', async () => {
    const dataDir = makeDataDir();
    const ids = Array.from({ length: 600 }, (_, index) => `ses_${index}`);
    const app = createApp(createArchiveStore({ dataDir }), () => {});

    const response = await request(app)
      .post('/api/pialo/sessions/archive')
      .send({ ids, archivedAt: 42 });

    expect(response.status).toBe(200);
    expect(response.body.archived).toHaveLength(600);
    expect(JSON.parse(readArchiveFile(dataDir))).toMatchObject({ ses_0: 42, ses_599: 42 });
  });

  it('answers 500 when the archive cannot be persisted', async () => {
    const dataDir = makeDataDir();
    const archiveStore = createArchiveStore({ dataDir });
    await archiveStore.getAll();
    vi.spyOn(fs.promises, 'writeFile').mockRejectedValueOnce(new Error('disk full'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const app = createApp(archiveStore, () => {});

    const response = await request(app)
      .post('/api/pialo/sessions/archive')
      .send({ ids: ['ses_1'], archivedAt: 42 });

    expect(response.status).toBe(500);
    await expect(archiveStore.entry('ses_1')).resolves.toBeUndefined();
  });
});
