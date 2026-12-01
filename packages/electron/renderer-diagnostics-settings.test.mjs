import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  DEFAULT_RENDERER_DIAGNOSTICS_SETTINGS,
  createRendererDiagnosticsSettingsStore,
  normalizeRendererDiagnosticsSettings,
  resolveRendererDiagnosticsDirectory,
  resolveRendererDiagnosticsSettingsPath,
} from './renderer-diagnostics-settings.mjs';

const makeTempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-renderer-diagnostics-'));

const createStore = ({ dir = makeTempDir(), writeJsonFile } = {}) => {
  const filePath = resolveRendererDiagnosticsSettingsPath(dir);
  const writes = [];
  const store = createRendererDiagnosticsSettingsStore({
    filePath,
    writeJsonFile: writeJsonFile || (async (target, value) => {
      writes.push({ target, value });
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, JSON.stringify(value));
    }),
  });
  return { dir, filePath, store, writes };
};

describe('renderer diagnostics settings document', () => {
  it('treats a missing file as both switches off', () => {
    const { store } = createStore();
    assert.deepEqual(store.read(), DEFAULT_RENDERER_DIAGNOSTICS_SETTINGS);
  });

  it('fills absent fields and rejects values that are not booleans', () => {
    assert.deepEqual(normalizeRendererDiagnosticsSettings({}), DEFAULT_RENDERER_DIAGNOSTICS_SETTINGS);
    assert.deepEqual(
      normalizeRendererDiagnosticsSettings({ enabled: 'true', autoHeapSnapshots: 1 }),
      DEFAULT_RENDERER_DIAGNOSTICS_SETTINGS,
    );
    assert.deepEqual(
      normalizeRendererDiagnosticsSettings({ enabled: true, autoHeapSnapshots: 'yes' }),
      { enabled: true, autoHeapSnapshots: false },
    );
  });

  it('keeps automatic heap snapshots off while continuous diagnostics is off', () => {
    const { filePath, store } = createStore();
    fs.writeFileSync(filePath, JSON.stringify({ enabled: false, autoHeapSnapshots: true }));
    assert.deepEqual(store.read(), DEFAULT_RENDERER_DIAGNOSTICS_SETTINGS);
  });

  it('reads a corrupt file as the defaults instead of failing to start', () => {
    const { filePath, store } = createStore();
    fs.writeFileSync(filePath, '{not json');
    assert.deepEqual(store.read(), DEFAULT_RENDERER_DIAGNOSTICS_SETTINGS);
  });
});

describe('renderer diagnostics settings store', () => {
  it('returns the committed state and persists one switch at a time', async () => {
    const { filePath, store, writes } = createStore();
    assert.deepEqual(await store.update({ enabled: true }), { enabled: true, autoHeapSnapshots: false });
    assert.deepEqual(JSON.parse(fs.readFileSync(filePath, 'utf8')), { enabled: true, autoHeapSnapshots: false });
    assert.deepEqual(await store.update({ autoHeapSnapshots: true }), { enabled: true, autoHeapSnapshots: true });
    assert.equal(writes.length, 2);
  });

  it('rejects a non-boolean switch and a switch pair without writing', async () => {
    const { store, writes } = createStore();
    await assert.rejects(store.update({ enabled: 'on' }), (error) => error.code === 'invalid');
    await assert.rejects(store.update({ autoHeapSnapshots: true }), (error) => error.code === 'auto-requires-enabled');
    await assert.rejects(store.update({ enabled: true, autoHeapSnapshots: true }), (error) => error.code === 'invalid');
    assert.equal(writes.length, 0);
  });

  it('clears the automatic authorization when continuous diagnostics is switched off', async () => {
    const { store } = createStore();
    await store.update({ enabled: true });
    await store.update({ autoHeapSnapshots: true });
    assert.deepEqual(await store.update({ enabled: false }), { enabled: false, autoHeapSnapshots: false });
  });

  it('serializes concurrent updates so a late write cannot restore a disabled switch', async () => {
    let releaseGate;
    const gate = new Promise((resolve) => { releaseGate = resolve; });
    let writes = 0;
    const { store } = createStore({
      writeJsonFile: async () => {
        writes += 1;
        if (writes === 3) await gate;
      },
    });
    await store.update({ enabled: true });
    await store.update({ autoHeapSnapshots: true });
    const disable = store.update({ enabled: false });
    const enableAuto = store.update({ autoHeapSnapshots: true });
    releaseGate();
    await disable;
    await assert.rejects(enableAuto, (error) => error.code === 'auto-requires-enabled');
    assert.deepEqual(store.read(), { enabled: false, autoHeapSnapshots: false });
  });

  it('keeps the last valid settings when the write fails', async () => {
    const { store } = createStore({
      writeJsonFile: async () => {
        throw new Error('disk full');
      },
    });
    await assert.rejects(store.update({ enabled: true }), /disk full/);
    assert.deepEqual(store.read(), DEFAULT_RENDERER_DIAGNOSTICS_SETTINGS);
  });

  it('never writes the shared server settings file beside it', async () => {
    const { dir, store } = createStore();
    const shared = path.join(dir, 'settings.json');
    fs.writeFileSync(shared, JSON.stringify({ desktopKeepAwakeEnabled: true }));
    await store.update({ enabled: true });
    assert.deepEqual(JSON.parse(fs.readFileSync(shared, 'utf8')), { desktopKeepAwakeEnabled: true });
    assert.equal(fs.existsSync(path.join(dir, 'renderer-diagnostics.json')), true);
  });

  it('recovers the same state after a restart', async () => {
    const { dir, store } = createStore();
    await store.update({ enabled: true });
    await store.update({ autoHeapSnapshots: true });
    const reopened = createRendererDiagnosticsSettingsStore({
      filePath: resolveRendererDiagnosticsSettingsPath(dir),
      writeJsonFile: async () => {},
    });
    assert.deepEqual(reopened.read(), { enabled: true, autoHeapSnapshots: true });
  });
});

describe('renderer diagnostics location', () => {
  it('keeps an isolated or development instance inside its own user data', () => {
    assert.equal(
      resolveRendererDiagnosticsDirectory({ userDataDir: '/tmp/profile', logsDir: '/tmp/logs', isolated: true }),
      path.join('/tmp/profile', 'renderer-diagnostics'),
    );
  });

  it('uses the existing log directory for the installed app', () => {
    assert.equal(
      resolveRendererDiagnosticsDirectory({ userDataDir: '/tmp/profile', logsDir: '/tmp/logs', isolated: false }),
      path.join('/tmp/logs', 'renderer-diagnostics'),
    );
  });
});
