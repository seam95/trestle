import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createRendererDiagnosticDumps } from './renderer-diagnostic-dumps.mjs';

const HIGH_HEAP = 512 * 1024 * 1024;

const createControlledStream = (file) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '');
  const listeners = new Map();
  const stream = {
    destroyed: false,
    endCalled: false,
    delayFinish: false,
    delayWrites: false,
    pendingWrites: [],
    on(event, fn) {
      const list = listeners.get(event) || [];
      list.push(fn);
      listeners.set(event, list);
    },
    once(event, fn) {
      this.on(event, fn);
    },
    write(chunk, callback) {
      fs.appendFileSync(file, chunk);
      if (this.delayWrites) this.pendingWrites.push(callback);
      else callback?.();
    },
    end() {
      this.endCalled = true;
      if (!this.delayFinish) this.emit('finish');
    },
    finishNow() {
      this.emit('finish');
    },
    destroy() {
      this.destroyed = true;
    },
    emit(event) {
      for (const fn of [...(listeners.get(event) || [])]) fn();
    },
  };
  return stream;
};

const createDebugger = () => {
  let listeners = [];
  let releaseCommand = null;
  const commandGate = new Promise((resolve) => {
    releaseCommand = resolve;
  });
  const api = {
    attached: false,
    busy: false,
    attach() {
      if (api.busy) throw new Error('Another debugger is already attached');
      api.attached = true;
    },
    detach() {
      api.attached = false;
    },
    isAttached() {
      return api.attached;
    },
    on(_event, fn) {
      listeners.push(fn);
    },
    removeListener(_event, fn) {
      listeners = listeners.filter((listener) => listener !== fn);
    },
    async sendCommand() {
      await commandGate;
    },
    resolveCommand() {
      releaseCommand();
    },
    emitChunk(chunk) {
      for (const listener of listeners) listener({}, 'HeapProfiler.addHeapSnapshotChunk', { chunk });
    },
  };
  return api;
};

const createChild = () => {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.killed = false;
  child.kill = () => {
    child.killed = true;
  };
  return child;
};

const setup = async ({
  settings = { enabled: true, autoHeapSnapshots: false },
  platform = 'linux',
  limits = {},
  debuggerApi = createDebugger(),
  spawn,
  onRename,
  captureStack = async () => ({ status: 'skipped' }),
} = {}) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-diagnostic-dumps-'));
  const dumpsDir = path.join(root, 'dumps');
  const streams = [];
  const children = [];
  let clock = 10_000;
  let valid = true;
  const timers = [];
  const dumpsFs = onRename ? { ...fsp, rename: async (from, to) => { await fsp.rename(from, to); onRename(); } } : fsp;
  const dumps = createRendererDiagnosticDumps({
    dumpsDir,
    fs: dumpsFs,
    createWriteStream: (file) => {
      const stream = createControlledStream(file);
      streams.push(stream);
      return stream;
    },
    platform,
    spawn: spawn || (() => {
      const child = createChild();
      children.push(child);
      return child;
    }),
    now: () => clock,
    setTimeoutFn: (fn) => {
      timers.push(fn);
      return timers.length;
    },
    clearTimeoutFn: () => {},
    isGrantCurrent: () => valid,
    getSettings: () => settings,
    captureStack,
    limits: { diskReserveBytes: 0, ...limits },
  });
  const window = { isDestroyed: () => false, webContents: { id: 1, debugger: debuggerApi } };
  const grant = { webContentsId: 1, pid: 4321 };
  return {
    dumps,
    dumpsDir,
    streams,
    children,
    debuggerApi,
    window,
    grant,
    timers,
    settings,
    setValid: (value) => { valid = value; },
    advance: (ms) => { clock += ms; },
    now: () => clock,
  };
};

const list = (dir) => fs.existsSync(dir) ? fs.readdirSync(dir) : [];
const waitFor = async (predicate) => {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error('condition was not reached');
};
const writeFile = (dir, name, content = 'x', ageMs = 0) => {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  fs.writeFileSync(file, content);
  if (ageMs > 0) {
    const at = new Date(Date.now() - ageMs);
    fs.utimesSync(file, at, at);
  }
  return file;
};

describe('renderer diagnostic dumps', () => {
  it('captures a stack before starting the system sample and reports it', async () => {
    const frames = [{ script: 'main.js', line: 3, column: 2 }];
    const stand = await setup({ platform: 'darwin', captureStack: async () => ({ status: 'completed', frames }) });
    const stacks = [];
    const result = stand.dumps.requestSystemSample({ browserWindow: stand.window, grant: stand.grant, reason: 'heartbeat-stalled', onStack: (stack) => stacks.push(stack) });
    await waitFor(() => stand.children.length > 0);
    assert.deepEqual(stacks, [{ status: 'completed', frames }]);
    stand.children[0].stdout.emit('data', 'sample');
    stand.children[0].emit('close', 0);
    assert.equal((await result).status, 'completed');
  });
  it('cleans interrupted partials, old dumps and keeps the per-kind retention counts', async () => {
    const { dumps, dumpsDir } = await setup();
    writeFile(dumpsDir, 'heap-1-100-1.heapsnapshot', 'x'.repeat(10), 8 * 24 * 60 * 60_000);
    writeFile(dumpsDir, 'heap-2-100-1.heapsnapshot', 'x'.repeat(10));
    writeFile(dumpsDir, 'heap-3-100-1.heapsnapshot', 'x'.repeat(10));
    writeFile(dumpsDir, 'heap-4-100-1.heapsnapshot', 'x'.repeat(10));
    writeFile(dumpsDir, 'sample-1-100-1.sample.txt', 'x'.repeat(10));
    writeFile(dumpsDir, 'sample-2-100-1.sample.txt', 'x'.repeat(10));
    writeFile(dumpsDir, 'sample-3-100-1.sample.txt', 'x'.repeat(10));
    writeFile(dumpsDir, 'sample-4-100-1.sample.txt', 'x'.repeat(10));
    writeFile(dumpsDir, 'heap-5-100-1.partial', 'x'.repeat(10));
    writeFile(dumpsDir, 'broken.partial', 'x'.repeat(10));
    writeFile(dumpsDir, 'notes.txt', 'keep this');

    await dumps.cleanupOnStartup();

    const names = list(dumpsDir);
    assert.equal(names.includes('heap-1-100-1.heapsnapshot'), false);
    assert.equal(names.includes('heap-5-100-1.partial'), false);
    assert.equal(names.includes('broken.partial'), true);
    assert.equal(names.filter((name) => name.endsWith('.heapsnapshot')).length, 2);
    assert.equal(names.filter((name) => name.endsWith('.sample.txt')).length, 3);
    assert.equal(names.includes('notes.txt'), true);
  });

  it('publishes a heap snapshot only after the write stream finishes', async () => {
    const { dumps, dumpsDir, streams, debuggerApi, window, grant } = await setup();
    const request = dumps.requestHeapSnapshot({ browserWindow: window, grant });
    await waitFor(() => streams.length > 0);
    debuggerApi.emitChunk('heap-data');
    debuggerApi.resolveCommand();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(list(dumpsDir).some((name) => name.endsWith('.heapsnapshot')), false);

    streams[0].finishNow();
    const result = await request;
    assert.equal(result.status, 'completed');
    assert.equal(fs.readFileSync(result.filePath, 'utf8'), 'heap-data');
    assert.equal(debuggerApi.attached, false);
    assert.equal(list(dumpsDir).some((name) => name.endsWith('.partial')), false);
  });

  it('reports busy for a second capture while one is active', async () => {
    const { dumps, streams, debuggerApi, window, grant } = await setup();
    const request = dumps.requestHeapSnapshot({ browserWindow: window, grant });
    await waitFor(() => streams.length > 0);
    const busy = await dumps.requestHeapSnapshot({ browserWindow: window, grant });
    assert.equal(busy.status, 'busy');
    debuggerApi.resolveCommand();
    debuggerApi.emitChunk('data');
    await request;
  });

  it('reserves the single capture slot before asynchronous space checks finish', async () => {
    const { dumps, debuggerApi, window, grant } = await setup();
    const first = dumps.requestHeapSnapshot({ browserWindow: window, grant });
    const second = await dumps.requestHeapSnapshot({ browserWindow: window, grant });
    assert.equal(second.status, 'busy');
    await waitFor(() => debuggerApi.attached);
    debuggerApi.resolveCommand();
    await first;
  });

  it('cancels a request while its space check is still pending', async () => {
    const { dumps, debuggerApi, window, grant } = await setup();
    const request = dumps.requestHeapSnapshot({ browserWindow: window, grant });
    dumps.cancelForWindow(window);
    const result = await request;
    assert.equal(result.status, 'cancelled');
    assert.equal(debuggerApi.attached, false);
  });

  it('cancels a pending automatic request when continuous diagnostics is turned off', async () => {
    const { dumps, settings, debuggerApi, window, grant } = await setup({
      settings: { enabled: true, autoHeapSnapshots: true },
    });
    const request = dumps.requestAutoHeapSnapshot({
      browserWindow: window,
      grant,
      heartbeatAgeMs: 1_000,
      heapHistory: [
        { usedJSHeapSize: HIGH_HEAP },
        { usedJSHeapSize: HIGH_HEAP },
        { usedJSHeapSize: HIGH_HEAP },
      ],
    });
    dumps.cancelAutomatic();
    const result = await request;
    assert.equal(result.status, 'cancelled');
    assert.equal(debuggerApi.attached, false);
    settings.autoHeapSnapshots = false;
  });

  it('cancels a pending sample when continuous diagnostics is turned off', async () => {
    const { dumps, children, window, grant } = await setup({ platform: 'darwin' });
    const request = dumps.requestSystemSample({ browserWindow: window, grant, reason: 'unresponsive' });
    dumps.cancelAutomatic();
    const result = await request;
    assert.equal(result.status, 'cancelled');
    assert.equal(children.length, 0);
  });

  it('rechecks an automatic request after the space check finishes', async () => {
    const { dumps, settings, debuggerApi, window, grant } = await setup({
      settings: { enabled: true, autoHeapSnapshots: true },
    });
    const request = dumps.requestHeapSnapshot({
      browserWindow: window,
      grant,
      trigger: 'auto',
      expiresAt: 9_999,
    });
    const result = await request;
    assert.equal(result.status, 'stale-heartbeat');
    assert.equal(debuggerApi.attached, false);
    settings.enabled = false;
  });

  it('limits a capture to the remaining directory quota while it writes', async () => {
    const { dumps, dumpsDir, streams, debuggerApi, window, grant } = await setup({
      limits: { totalBytes: 100, heapBytes: 200, diskReserveBytes: 0 },
    });
    writeFile(dumpsDir, 'heap-1-100-1.heapsnapshot', 'x'.repeat(90));
    const request = dumps.requestHeapSnapshot({ browserWindow: window, grant });
    await waitFor(() => streams.length > 0);
    debuggerApi.emitChunk('y'.repeat(20));
    const result = await request;
    assert.equal(result.status, 'too-large');
    assert.equal(list(dumpsDir).some((name) => name.endsWith('.partial')), false);
  });

  it('aborts a slow stream once the pending byte budget is exceeded', async () => {
    const { dumps, dumpsDir, streams, debuggerApi, window, grant } = await setup({
      limits: { pendingBytes: 10, heapBytes: 1024 },
    });
    const request = dumps.requestHeapSnapshot({ browserWindow: window, grant });
    await waitFor(() => streams.length > 0);
    streams[0].delayWrites = true;
    debuggerApi.emitChunk('12345678');
    debuggerApi.emitChunk('12345678');
    const result = await request;
    assert.equal(result.status, 'queue-overflow');
    assert.equal(debuggerApi.attached, false);
    assert.equal(list(dumpsDir).some((name) => name.endsWith('.partial')), false);
  });

  it('times out and leaves the slot free for a later capture', async () => {
    const { dumps, dumpsDir, streams, timers, debuggerApi, window, grant } = await setup();
    const request = dumps.requestHeapSnapshot({ browserWindow: window, grant });
    await waitFor(() => timers.length > 0);
    timers[0]();
    assert.equal((await request).status, 'timeout');
    assert.equal(list(dumpsDir).some((name) => name.endsWith('.partial')), false);
    assert.equal(debuggerApi.attached, false);

    const retry = dumps.requestHeapSnapshot({ browserWindow: window, grant });
    await waitFor(() => streams.length > 1);
    debuggerApi.resolveCommand();
    debuggerApi.emitChunk('second');
    await retry;
  });

  it('reports a failed CDP command without waiting for the timeout', async () => {
    const debuggerApi = createDebugger();
    debuggerApi.sendCommand = async () => {
      throw new Error('snapshot failed');
    };
    const { dumps, dumpsDir, window, grant } = await setup({ debuggerApi });
    const result = await dumps.requestHeapSnapshot({ browserWindow: window, grant });
    assert.equal(result.status, 'snapshot-failed');
    assert.equal(list(dumpsDir).some((name) => name.endsWith('.partial')), false);
    assert.equal(debuggerApi.attached, false);
  });

  it('refuses a snapshot when another debugger owns the target', async () => {
    const debuggerApi = createDebugger();
    debuggerApi.busy = true;
    const { dumps, window, grant } = await setup({ debuggerApi });
    assert.equal((await dumps.requestHeapSnapshot({ browserWindow: window, grant })).status, 'debugger-busy');
    assert.equal(debuggerApi.attached, false);
  });

  it('removes a published file when the grant is revoked during the rename', async () => {
    let revokeDuringRename = false;
    let setValid = () => {};
    const { dumps, dumpsDir, streams, debuggerApi, window, grant, setValid: applyValid } = await setup({
      onRename: () => {
        if (revokeDuringRename) applyValid(false);
      },
    });
    setValid = applyValid;
    revokeDuringRename = true;
    const request = dumps.requestHeapSnapshot({ browserWindow: window, grant });
    await waitFor(() => streams.length > 0);
    debuggerApi.resolveCommand();
    debuggerApi.emitChunk('published');
    const result = await request;
    assert.equal(result.status, 'cancelled');
    assert.equal(list(dumpsDir).some((name) => name.endsWith('.heapsnapshot')), false);
    setValid(true);
  });

  it('cancels a capture and ignores late chunks', async () => {
    const { dumps, dumpsDir, streams, debuggerApi, window, grant } = await setup();
    const request = dumps.requestHeapSnapshot({ browserWindow: window, grant });
    await waitFor(() => streams.length > 0);
    debuggerApi.emitChunk('early');
    dumps.cancelForWindow(window);
    const result = await request;
    assert.equal(result.status, 'cancelled');
    streams[0].delayFinish = true;
    debuggerApi.emitChunk('late');
    debuggerApi.resolveCommand();
    assert.equal(list(dumpsDir).some((name) => name.endsWith('.heapsnapshot')), false);
    assert.equal(list(dumpsDir).some((name) => name.endsWith('.partial')), false);
  });

  it('cancels only automatic captures when continuous diagnostics is turned off', async () => {
    const { dumps, debuggerApi, window, grant } = await setup({
      settings: { enabled: true, autoHeapSnapshots: true },
    });
    const automatic = dumps.requestHeapSnapshot({ browserWindow: window, grant, trigger: 'auto' });
    await waitFor(() => debuggerApi.attached);
    dumps.cancelAutomatic();
    assert.equal((await automatic).status, 'cancelled');

    const manual = dumps.requestHeapSnapshot({ browserWindow: window, grant, trigger: 'manual' });
    await waitFor(() => debuggerApi.attached);
    dumps.cancelAutomatic();
    assert.equal(dumps.isCapturing(), true);
    dumps.cancelForWindow(window);
    assert.equal((await manual).status, 'cancelled');
  });

  it('records a macOS sample and enforces the three-minute cooldown', async () => {
    const { dumps, dumpsDir, children, grant, window, advance } = await setup({ platform: 'darwin' });
    const first = dumps.requestSystemSample({ browserWindow: window, grant, reason: 'unresponsive' });
    await waitFor(() => children.length > 0);
    children[0].stdout.emit('data', 'stack output');
    children[0].emit('close', 0);
    const result = await first;
    assert.equal(result.status, 'completed');
    assert.equal(fs.readFileSync(result.filePath, 'utf8'), 'stack output');

    const second = await dumps.requestSystemSample({ browserWindow: window, grant, reason: 'unresponsive' });
    assert.equal(second.status, 'cooldown');
    advance(3 * 60_000);
    const third = dumps.requestSystemSample({ browserWindow: window, grant, reason: 'unresponsive' });
    await waitFor(() => children.length > 1);
    children[1].emit('close', 0);
    assert.equal((await third).status, 'completed');
    assert.equal(list(dumpsDir).some((name) => name.endsWith('.sample.txt')), true);
  });

  it('stops a sample that exceeds its byte budget', async () => {
    const { dumps, dumpsDir, children, window, grant } = await setup({
      platform: 'darwin',
      limits: { sampleBytes: 5 },
    });
    const request = dumps.requestSystemSample({ browserWindow: window, grant, reason: 'unresponsive' });
    await waitFor(() => children.length > 0);
    children[0].stdout.emit('data', '0123456789');
    const result = await request;
    assert.equal(result.status, 'too-large');
    assert.equal(children[0].killed, true);
    assert.equal(list(dumpsDir).some((name) => name.endsWith('.partial')), false);
  });

  it('preempts an in-flight heap snapshot for a system sample', async () => {
    const { dumps, children, window, grant, debuggerApi } = await setup({ platform: 'darwin' });
    const heap = dumps.requestHeapSnapshot({ browserWindow: window, grant });
    await waitFor(() => debuggerApi.attached);
    debuggerApi.emitChunk('partial heap');
    const sample = dumps.requestSystemSample({ browserWindow: window, grant, reason: 'heartbeat-stalled' });
    assert.equal((await heap).status, 'cancelled');
    await waitFor(() => children.length > 0);
    children[0].emit('close', 0);
    assert.equal((await sample).status, 'completed');
  });

  it('takes an automatic heap snapshot only after three high heartbeats, then waits for the cooldown and a fall below the threshold', async () => {
    const { dumps, debuggerApi, window, grant, advance } = await setup({
      settings: { enabled: true, autoHeapSnapshots: true },
    });
    const high = [{ usedJSHeapSize: HIGH_HEAP }, { usedJSHeapSize: HIGH_HEAP }, { usedJSHeapSize: HIGH_HEAP }];
    const auto = dumps.requestAutoHeapSnapshot({
      browserWindow: window,
      grant,
      heartbeatAgeMs: 1_000,
      heapHistory: high,
    });
    await waitFor(() => debuggerApi.attached);
    debuggerApi.resolveCommand();
    debuggerApi.emitChunk('auto heap');
    assert.equal((await auto).status, 'completed');

    const latched = await dumps.requestAutoHeapSnapshot({
      browserWindow: window,
      grant,
      heartbeatAgeMs: 1_000,
      heapHistory: high,
    });
    assert.equal(latched.status, 'latched');

    const low = await dumps.requestAutoHeapSnapshot({
      browserWindow: window,
      grant,
      heartbeatAgeMs: 1_000,
      heapHistory: [{ usedJSHeapSize: 1 }, { usedJSHeapSize: 1 }, { usedJSHeapSize: 1 }],
    });
    assert.equal(low.status, 'below-threshold');

    const cooling = await dumps.requestAutoHeapSnapshot({
      browserWindow: window,
      grant,
      heartbeatAgeMs: 1_000,
      heapHistory: high,
    });
    assert.equal(cooling.status, 'cooldown');

    advance(15 * 60_000);
    const second = dumps.requestAutoHeapSnapshot({
      browserWindow: window,
      grant,
      heartbeatAgeMs: 1_000,
      heapHistory: high,
    });
    await waitFor(() => debuggerApi.attached);
    debuggerApi.resolveCommand();
    debuggerApi.emitChunk('second auto heap');
    assert.equal((await second).status, 'completed');
  });

  it('refuses an automatic capture from a stale heartbeat or a disabled setting', async () => {
    const { dumps, window, grant, settings } = await setup({
      settings: { enabled: true, autoHeapSnapshots: true },
    });
    const high = [{ usedJSHeapSize: HIGH_HEAP }, { usedJSHeapSize: HIGH_HEAP }, { usedJSHeapSize: HIGH_HEAP }];
    assert.equal((await dumps.requestAutoHeapSnapshot({
      browserWindow: window,
      grant,
      heartbeatAgeMs: 10_000,
      heapHistory: high,
    })).status, 'stale-heartbeat');

    settings.enabled = false;
    assert.equal((await dumps.requestAutoHeapSnapshot({
      browserWindow: window,
      grant,
      heartbeatAgeMs: 1_000,
      heapHistory: high,
    })).status, 'disabled');
  });

  it('returns unsupported for a sample outside macOS', async () => {
    const { dumps, window, grant } = await setup({ platform: 'linux' });
    assert.equal((await dumps.requestSystemSample({ browserWindow: window, grant, reason: 'unresponsive' })).status, 'unsupported');
  });

  it('keeps the total directory within the configured byte quota', async () => {
    const { dumps, dumpsDir } = await setup({ limits: { totalBytes: 25, diskReserveBytes: 0 } });
    writeFile(dumpsDir, 'heap-1-100-1.heapsnapshot', 'x'.repeat(10), 4_000);
    writeFile(dumpsDir, 'heap-2-100-1.heapsnapshot', 'x'.repeat(10), 3_000);
    writeFile(dumpsDir, 'sample-1-100-1.sample.txt', 'x'.repeat(10), 2_000);
    writeFile(dumpsDir, 'notes.txt', 'keep this');
    await dumps.cleanupOnStartup();
    const total = list(dumpsDir)
      .filter((name) => name !== 'notes.txt')
      .reduce((sum, name) => sum + fs.statSync(path.join(dumpsDir, name)).size, 0);
    assert.equal(total <= 25, true);
    assert.equal(list(dumpsDir).includes('notes.txt'), true);
  });
});
