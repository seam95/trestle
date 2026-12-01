import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { createSessionPinsStore } from './session-pins-store.js';

let root = '';
let dataDir = '';

beforeEach(() => {
  root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'tr-session-pins-'));
  dataDir = path.join(root, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('session pins store', () => {
  test('imports pins from session metadata once and leaves that file alone', async () => {
    const metadataPath = path.join(dataDir, 'session-metadata.json');
    const metadata = {
      ses_alpha: { pialo: { project_context_pins: { notes: ['note-1', 'note-1', ' note-2 '], plans: ['plan-1'] } } },
      ses_beta: { pialo: {} },
      broken: 'not an object',
    };
    fs.writeFileSync(metadataPath, JSON.stringify(metadata));
    const store = createSessionPinsStore({ dataDir });

    await expect(store.get('ses_alpha')).resolves.toEqual({
      notes: ['note-1', 'note-2'],
      plans: ['plan-1'],
    });
    await expect(store.get('ses_beta')).resolves.toBeNull();
    expect(JSON.parse(fs.readFileSync(metadataPath, 'utf8'))).toEqual(metadata);

    const pinsPath = path.join(dataDir, 'session-pins.json');
    expect(fs.statSync(pinsPath).mode & 0o777).toBe(0o600);
    expect(JSON.parse(fs.readFileSync(pinsPath, 'utf8')).sessions.ses_alpha.notes).toEqual(['note-1', 'note-2']);
  });

  test('updates one session without disturbing another and removes it', async () => {
    const store = createSessionPinsStore({ dataDir });
    await store.update('ses_alpha', () => ({ notes: ['note-1'], plans: [] }));
    await store.update('ses_beta', () => ({ notes: [], plans: ['plan-1'] }));

    await store.update('ses_alpha', (current) => ({
      notes: [...(current?.notes ?? []), 'note-2'],
      plans: current?.plans ?? [],
      responseStyleInstruction: '  Keep replies short.  ',
    }));

    await expect(store.get('ses_alpha')).resolves.toEqual({
      notes: ['note-1', 'note-2'],
      plans: [],
      responseStyleInstruction: 'Keep replies short.',
    });
    await expect(store.get('ses_beta')).resolves.toEqual({ notes: [], plans: ['plan-1'] });

    await store.remove('ses_alpha');
    await expect(store.get('ses_alpha')).resolves.toBeNull();
    await expect(store.get('ses_beta')).resolves.toEqual({ notes: [], plans: ['plan-1'] });
  });

  test('serializes concurrent read-modify-write updates', async () => {
    const store = createSessionPinsStore({ dataDir });
    await Promise.all([
      store.update('ses_alpha', (current) => ({ notes: [...(current?.notes ?? []), 'a'], plans: [] })),
      store.update('ses_alpha', (current) => ({ notes: [...(current?.notes ?? []), 'b'], plans: [] })),
    ]);

    const record = await store.get('ses_alpha');
    expect(new Set(record?.notes)).toEqual(new Set(['a', 'b']));
  });

  test('backs up corrupt JSON and continues with an empty table', async () => {
    const pinsPath = path.join(dataDir, 'session-pins.json');
    fs.writeFileSync(pinsPath, '{not json');
    fs.writeFileSync(path.join(dataDir, 'session-metadata.json'), JSON.stringify({
      ses_alpha: { pialo: { project_context_pins: { notes: ['old-note'] } } },
    }));
    const store = createSessionPinsStore({ dataDir });

    await expect(store.get('ses_alpha')).resolves.toBeNull();
    const backups = fs.readdirSync(dataDir).filter((name) => name.startsWith('session-pins.json.corrupt-'));
    expect(backups).toHaveLength(1);
    await expect(createSessionPinsStore({ dataDir }).get('ses_alpha')).resolves.toBeNull();
    await store.update('ses_alpha', () => ({ notes: ['note-1'], plans: [] }));
    await expect(store.get('ses_alpha')).resolves.toEqual({ notes: ['note-1'], plans: [] });
  });

  test('imports the previous metadata file name when no migrated store exists', async () => {
    fs.writeFileSync(path.join(dataDir, 'sessions-metadata.json'), JSON.stringify({
      ses_alpha: { pialo: { project_context_pins: { notes: ['note-1'] } } },
    }));
    await expect(createSessionPinsStore({ dataDir }).get('ses_alpha')).resolves.toEqual({ notes: ['note-1'], plans: [] });
  });

  test('refuses a symlinked pins file and a symlinked data directory', async () => {
    const victim = path.join(root, 'victim.json');
    fs.writeFileSync(victim, JSON.stringify({ version: 1, sessions: {} }));
    fs.symlinkSync(victim, path.join(dataDir, 'session-pins.json'));
    const store = createSessionPinsStore({ dataDir });

    await expect(store.get('ses_alpha')).rejects.toThrow('not a regular file');
    expect(fs.readFileSync(victim, 'utf8')).toBe(JSON.stringify({ version: 1, sessions: {} }));

    const linkedRoot = path.join(root, 'linked-data');
    fs.symlinkSync(dataDir, linkedRoot);
    const linkedStore = createSessionPinsStore({ dataDir: linkedRoot });
    await expect(linkedStore.get('ses_alpha')).rejects.toThrow('not a directory');
  });

  test('bounds pins per kind and the response style instruction', async () => {
    const store = createSessionPinsStore({ dataDir });
    await store.update('ses_alpha', () => ({
      notes: Array.from({ length: 250 }, (_, index) => `note-${index}`),
      plans: [],
      responseStyleInstruction: 'x'.repeat(5000),
    }));

    const record = await store.get('ses_alpha');
    expect(record?.notes).toHaveLength(200);
    expect(record?.notes[0]).toBe('note-0');
    expect(record?.notes[199]).toBe('note-199');
    expect(record?.responseStyleInstruction).toHaveLength(4000);
  });
});
