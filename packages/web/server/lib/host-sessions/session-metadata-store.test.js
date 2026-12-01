import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createSessionMetadataStore, mergeMetadataPatch } from './session-metadata-store.js';

const tempDirs = [];

const makeDataDir = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-metadata-'));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
  }
});

describe('mergeMetadataPatch', () => {
  it('merges nested objects key by key instead of replacing them', () => {
    const current = { pialo: { goal: { id: 'g1', status: 'active' }, assist: { recap: 'r' } } };
    const merged = mergeMetadataPatch(current, { pialo: { goal: { status: 'complete' } } });

    expect(merged).toEqual({
      pialo: { goal: { id: 'g1', status: 'complete' }, assist: { recap: 'r' } },
    });
    expect(current.pialo.goal.status).toBe('active');
  });

  it('deletes a key when its patch value is null', () => {
    expect(mergeMetadataPatch({ a: 1, b: 2 }, { b: null })).toEqual({ a: 1 });
    expect(mergeMetadataPatch({ pialo: { goal: {}, assist: {} } }, { pialo: { assist: null } }))
      .toEqual({ pialo: { goal: {} } });
  });

  it('replaces arrays and scalars rather than merging into them', () => {
    expect(mergeMetadataPatch({ pins: ['a', 'b'] }, { pins: ['c'] })).toEqual({ pins: ['c'] });
    expect(mergeMetadataPatch({ a: { nested: true } }, { a: 'flat' })).toEqual({ a: 'flat' });
  });

  it('treats a missing or non-object base as empty', () => {
    expect(mergeMetadataPatch(undefined, { a: 1 })).toEqual({ a: 1 });
    expect(mergeMetadataPatch('nope', { a: 1 })).toEqual({ a: 1 });
    expect(mergeMetadataPatch({ a: 1 }, 'nope')).toEqual({ a: 1 });
  });
});

describe('local session metadata store', () => {
  it('persists metadata in a private file and answers unknown sessions with an empty record', async () => {
    const dataDir = makeDataDir();
    const store = createSessionMetadataStore({ dataDir });

    await expect(store.get('ses_missing')).resolves.toEqual({});
    await store.setSessionMetadata('ses_1', { pialo: { project_context_pins: { notes: ['n1'] } } });

    const filePath = path.join(dataDir, 'session-metadata.json');
    expect(JSON.parse(fs.readFileSync(filePath, 'utf8'))).toEqual({
      ses_1: { pialo: { project_context_pins: { notes: ['n1'] } } },
    });
    expect(fs.statSync(filePath).mode & 0o777).toBe(0o600);

    const reopened = createSessionMetadataStore({ dataDir });
    await expect(reopened.get('ses_1')).resolves.toEqual({
      pialo: { project_context_pins: { notes: ['n1'] } },
    });
  });

  it('drops a deleted session record and keeps the rest', async () => {
    const dataDir = makeDataDir();
    const store = createSessionMetadataStore({ dataDir });
    await store.setSessionMetadata('ses_1', { pialo: { kind: 'btw' } });
    await store.setSessionMetadata('ses_2', { pinned: true });

    await expect(store.remove('ses_1')).resolves.toBe(true);
    await expect(store.get('ses_1')).resolves.toEqual({});
    await expect(store.get('ses_2')).resolves.toEqual({ pinned: true });
    expect(JSON.parse(fs.readFileSync(path.join(dataDir, 'session-metadata.json'), 'utf8')))
      .toEqual({ ses_2: { pinned: true } });
    await expect(store.remove('ses_missing')).resolves.toBe(false);
  });

  it('rejects a stale metadata snapshot without overwriting a concurrent edit', async () => {
    const store = createSessionMetadataStore({ dataDir: makeDataDir() });
    await store.setSessionMetadata('ses_1', { pins: ['first'] });
    const result = await store.setSessionMetadataIfCurrent('ses_1', { pins: ['second'] }, {});
    expect(result).toEqual({ changed: false, metadata: { pins: ['first'] } });
    await expect(store.get('ses_1')).resolves.toEqual({ pins: ['first'] });
    const next = await store.setSessionMetadataIfCurrent('ses_1', { pins: ['first', 'second'] }, result.metadata);
    expect(next).toEqual({ changed: true, metadata: { pins: ['first', 'second'] } });
  });

  it('keeps both of two concurrent patches to the same session', async () => {
    const store = createSessionMetadataStore({ dataDir: makeDataDir() });
    await Promise.all([
      store.setSessionMetadata('ses_1', { a: 1 }),
      store.setSessionMetadata('ses_1', { b: 2 }),
    ]);
    await expect(store.get('ses_1')).resolves.toEqual({ a: 1, b: 2 });
  });

  it('decides a conditional patch against the record as it is at write time', async () => {
    const store = createSessionMetadataStore({ dataDir: makeDataDir() });
    await store.setSessionMetadata('ses_1', { pialo: { goal: { id: 'g1' } } });

    const result = await store.updateSessionMetadata('ses_1', (current) => ({
      pialo: { goal: { ...(current?.pialo && typeof current.pialo === 'object' ? current.pialo.goal : {}), status: 'complete' } },
    }));
    expect(result.changed).toBe(true);
    expect(result.metadata).toEqual({ pialo: { goal: { id: 'g1', status: 'complete' } } });
  });

  it('loads legacy object entries and retires the legacy file', async () => {
    const dataDir = makeDataDir();
    fs.writeFileSync(path.join(dataDir, 'sessions-metadata.json'), JSON.stringify({
      ses_1: { a: 1 },
      invalid: 'nope',
    }));

    const store = createSessionMetadataStore({ dataDir });
    await expect(store.get('ses_1')).resolves.toEqual({ a: 1 });
    await expect(store.get('invalid')).resolves.toEqual({});
    expect(fs.existsSync(path.join(dataDir, 'sessions-metadata.json.migrated'))).toBe(true);
    expect(JSON.parse(fs.readFileSync(path.join(dataDir, 'session-metadata.json'), 'utf8'))).toEqual({ ses_1: { a: 1 } });
  });

  it('moves a malformed legacy file aside instead of failing the store', async () => {
    const dataDir = makeDataDir();
    fs.writeFileSync(path.join(dataDir, 'sessions-metadata.json'), '{broken');

    const store = createSessionMetadataStore({ dataDir });
    await expect(store.get('ses_1')).resolves.toEqual({});
    const backups = fs.readdirSync(dataDir).filter((name) => name.startsWith('sessions-metadata.json.corrupt-'));
    expect(backups).toHaveLength(1);
  });

  it('keeps the committed record when a write fails', async () => {
    const dataDir = makeDataDir();
    const store = createSessionMetadataStore({ dataDir });
    await store.setSessionMetadata('ses_1', { a: 1 });
    vi.spyOn(fs.promises, 'writeFile').mockRejectedValueOnce(new Error('disk full'));

    await expect(store.setSessionMetadata('ses_1', { b: 2 })).rejects.toThrow('disk full');
    await expect(store.get('ses_1')).resolves.toEqual({ a: 1 });
  });

  it('distinguishes an unreadable metadata file from an unknown session', async () => {
    const dataDir = makeDataDir();
    const store = createSessionMetadataStore({ dataDir });
    vi.spyOn(fs.promises, 'readFile').mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'EACCES' }));

    await expect(store.get('ses_1')).rejects.toThrow('session metadata is unavailable');
  });
});
