import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createSessionMetadataStore } from './session-metadata-store.js';
import { createSessionTitleStore } from './session-title-store.js';

const tempDirs: string[] = [];

const makeStore = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-title-source-'));
  tempDirs.push(dir);
  return createSessionTitleStore(createSessionMetadataStore({ dataDir: dir }));
};

afterEach(() => {
  let dir = tempDirs.pop();
  while (dir !== undefined) {
    fs.rmSync(dir, { recursive: true, force: true });
    dir = tempDirs.pop();
  }
});

describe('session title source store', () => {
  it('starts unset and claims the first input exactly once', async () => {
    const store = makeStore();
    expect(await store.read('ses_1')).toEqual({ attempted: false });

    expect(await store.claim('ses_1', [undefined], { source: 'first_input' })).toBe(true);
    expect(await store.read('ses_1')).toEqual({ source: 'first_input', attempted: false });

    expect(await store.claim('ses_1', [undefined], { source: 'first_input' })).toBe(false);
    expect((await store.read('ses_1')).source).toBe('first_input');
  });

  it('keeps the source when only the attempt flag changes', async () => {
    const store = makeStore();
    await store.claim('ses_1', [undefined], { source: 'first_input' });

    expect(await store.claim('ses_1', [undefined, 'first_input'], { attempted: true })).toBe(true);
    expect(await store.read('ses_1')).toEqual({ source: 'first_input', attempted: true });
  });

  it('refuses generated titles after a manual rename', async () => {
    const store = makeStore();
    await store.claim('ses_1', [undefined], { source: 'first_input' });

    await store.set('ses_1', { source: 'manual' });
    expect(await store.claim('ses_1', [undefined, 'first_input'], { source: 'generated', attempted: true })).toBe(false);
    expect(await store.read('ses_1')).toEqual({ source: 'manual', attempted: false });
  });

  it('preserves the rest of the pialo metadata namespace', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-title-source-'));
    tempDirs.push(dir);
    const metadata = createSessionMetadataStore({ dataDir: dir });
    const store = createSessionTitleStore(metadata);

    await metadata.setSessionMetadata('ses_1', { pialo: { workTitle: { title: 'Task', by: 'user' } } });
    await store.set('ses_1', { source: 'manual' });

    expect(await metadata.get('ses_1')).toEqual({
      pialo: {
        workTitle: { title: 'Task', by: 'user' },
        sessionTitle: { source: 'manual' },
      },
    });
  });
});
