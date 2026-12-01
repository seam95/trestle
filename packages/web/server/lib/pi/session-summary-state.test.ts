import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';

import type { SessionSummary } from '@pialo/contracts';

import { createArchiveStore } from '../host-sessions/archive-store.js';
import { readSessionArchive, stampListedSessions, stampOpenedSession } from './session-summary-state.js';

const tempDirs: string[] = [];
const makeDataDir = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-pi-summary-state-'));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const summary = (sessionId: string): SessionSummary => ({
  sessionId, directory: '/repo', title: sessionId, model: null, thinkingLevel: 'medium',
  isStreaming: false, messageCount: 1, updatedAt: 1, live: false,
});

describe('session metadata on a summary', () => {
  const readArchive = async () => ({ ok: true as const, archivedAtById: new Map<string, number>() });

  test('a listed summary carries the stored metadata', async () => {
    const stored = { pialo: { btwSessionID: 'ses_child' } };
    const listed = await stampListedSessions(
      [summary('ses_1'), summary('ses_2')],
      () => undefined,
      readArchive,
      undefined,
      async (sessionId) => (sessionId === 'ses_1' ? stored : {}),
    );

    expect(listed[0]?.metadata).toEqual(stored);
    expect(listed[1]?.metadata).toBeUndefined();
  });

  test('an opened summary carries the stored metadata, and a session with none keeps no field', async () => {
    const stored = { pialo: { kind: 'btw', originalSessionID: 'ses_parent' } };
    const opened = await stampOpenedSession(summary('ses_1'), () => undefined, readArchive, undefined, async () => stored);
    expect(opened.metadata).toEqual(stored);

    const bare = await stampOpenedSession(summary('ses_2'), () => undefined, readArchive, undefined, async () => ({}));
    expect(bare.metadata).toBeUndefined();
  });

  test('metadata read failure keeps sessions and marks the metadata unavailable', async () => {
    const readMetadata = async (sessionId: string) => {
      if (sessionId === 'ses_bad') throw new Error('metadata unavailable');
      return { pinned: true };
    };
    const listed = await stampListedSessions(
      [summary('ses_bad'), summary('ses_good')], () => undefined, readArchive, undefined, readMetadata,
    );
    expect(listed[0]).toMatchObject({ sessionId: 'ses_bad', metadataUnavailable: true });
    expect(listed[1]).toMatchObject({ sessionId: 'ses_good', metadata: { pinned: true } });
    const opened = await stampOpenedSession(summary('ses_bad'), () => undefined, readArchive, undefined, readMetadata);
    expect(opened).toMatchObject({ sessionId: 'ses_bad', metadataUnavailable: true });
  });

  test('a summary without a metadata reader stays as it was', async () => {
    const opened = await stampOpenedSession(summary('ses_1'), () => undefined, readArchive);
    expect(opened.metadata).toBeUndefined();
  });
});

describe('readSessionArchive against the real archive store', () => {
  // The Pi host reads the index on every list. A user who archives a chat and then reloads the page
  // without restarting the server must still see the stamp, so the read cannot serve the snapshot
  // from the first load.
  test('a read after an archive or a restore reflects the current index', async () => {
    const store = createArchiveStore({ dataDir: makeDataDir() });
    const read = readSessionArchive(store);

    expect(await read()).toEqual({ ok: true, archivedAtById: new Map() });

    await store.archive([{ id: 'ses_1', archivedAt: 123 }]);
    expect(await read()).toEqual({ ok: true, archivedAtById: new Map([['ses_1', 123]]) });

    await store.restore(['ses_1']);
    expect(await read()).toEqual({ ok: true, archivedAtById: new Map() });
  });

  test('a file the store cannot read fails the list and leaves an open chat unstamped', async () => {
    const dataDir = makeDataDir();
    vi.spyOn(fs.promises, 'readFile').mockRejectedValue(Object.assign(new Error('permission denied'), { code: 'EACCES' }));
    const store = createArchiveStore({ dataDir });
    const read = readSessionArchive(store);

    expect(await read()).toEqual({ ok: false });
    await expect(stampListedSessions([summary('ses_1')], () => undefined, read)).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });
    const opened = await stampOpenedSession(summary('ses_1'), () => undefined, read);
    expect(opened.sessionId).toBe('ses_1');
    expect(opened.archivedAt).toBeUndefined();
  });
});
