import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

import { createRendererWatchdog, createRendererWatchdogLog } from './renderer-watchdog.mjs';

const HIGH_HEAP = 512 * 1024 * 1024;

const createMemoryFs = () => {
  const files = new Map();
  let gate = null;
  const fs = {
    files,
    block() {
      let release;
      gate = new Promise((resolve) => {
        release = resolve;
      });
      return release;
    },
    async appendFile(file, line) {
      if (gate) await gate;
      files.set(file, `${files.get(file) || ''}${line}`);
    },
    async stat(file) {
      return { size: (files.get(file) || '').length };
    },
    async rename(from, to) {
      const value = files.get(from);
      if (value === undefined) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      files.delete(from);
      files.set(to, value);
    },
    async rm(file) {
      files.delete(file);
    },
  };
  return fs;
};

const logPath = (dir) => path.join(dir, 'renderer-watchdog.log');

const createWriter = ({ fs = createMemoryFs(), dir = '/logs', maxFileBytes = 1024, maxPendingBytes = 256 } = {}) => {
  const failures = [];
  const writer = createRendererWatchdogLog({
    dir,
    maxFileBytes,
    maxPendingBytes,
    fs,
    onFailure: (error) => failures.push(error),
  });
  return { writer, fs, failures, file: logPath(dir) };
};

const linesOf = (fs, file) => (fs.files.get(file) || '').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));

describe('renderer watchdog log', () => {
  it('appends one JSON line per event and reports the pending byte count', async () => {
    const { writer, fs, file } = createWriter();
    writer.write({ event: 'metrics', at: 1 });
    assert.equal(writer.pendingBytes() > 0, true);
    await writer.flush();
    assert.deepEqual(linesOf(fs, file), [{ event: 'metrics', at: 1 }]);
    assert.equal(writer.pendingBytes(), 0);
  });

  it('rotates at the size limit and keeps only the current and previous file', async () => {
    const { writer, fs, file } = createWriter({ maxFileBytes: 60, maxPendingBytes: 4096 });
    for (let index = 0; index < 8; index += 1) {
      writer.write({ event: 'metrics', at: index, payload: 'x'.repeat(20) });
    }
    await writer.flush();
    const current = linesOf(fs, file);
    const previous = linesOf(fs, `${file}.1`);
    assert.equal(current.length > 0, true);
    assert.equal(previous.length > 0, true);
    assert.equal(fs.files.has(`${file}.2`), false);
    assert.equal(current.at(-1).at, 7);
  });

  it('drops new periodic metrics while the queue is full and records the dropped count once it recovers', async () => {
    const { writer, fs, file } = createWriter({ maxPendingBytes: 60 });
    const release = fs.block();
    for (let index = 0; index < 12; index += 1) {
      writer.write({ event: 'metrics', at: index, payload: 'y'.repeat(20) }, { droppable: true });
    }
    const accepted = writer.write({ event: 'unresponsive', at: 99 });
    assert.equal(accepted, true);
    assert.equal(writer.droppedCount() > 0, true);
    release();
    await writer.flush();
    const entries = linesOf(fs, file);
    assert.equal(entries.some((entry) => entry.event === 'unresponsive'), true);
    assert.equal(entries.at(-1).event, 'dropped');
    assert.equal(entries.at(-1).count, writer.droppedCount());
  });

  it('reports a write failure and stays usable for the next event', async () => {
    const fs = createMemoryFs();
    let failures = 0;
    const original = fs.appendFile;
    fs.appendFile = async (file, line) => {
      if (failures === 0) {
        failures += 1;
        throw new Error('disk full');
      }
      return original(file, line);
    };
    const writer = createRendererWatchdogLog({
      dir: '/logs',
      fs,
      maxFileBytes: 1024,
      maxPendingBytes: 256,
      onFailure: () => {},
    });
    writer.write({ event: 'metrics', at: 1 });
    await writer.flush();
    assert.equal(writer.failed(), true);
    writer.write({ event: 'unresponsive', at: 2 });
    await writer.flush();
    assert.equal(writer.failed(), false);
    assert.equal(linesOf(fs, logPath('/logs')).at(-1).event, 'unresponsive');
  });
});

const createClock = () => {
  let value = 0;
  return {
    now: () => value,
    advance: (ms) => {
      value += ms;
    },
    set: (ms) => {
      value = ms;
    },
  };
};

const createScheduler = (clock) => {
  const intervals = new Map();
  let nextId = 1;
  return {
    setIntervalFn: (fn) => {
      const id = nextId++;
      intervals.set(id, fn);
      return id;
    },
    clearIntervalFn: (id) => intervals.delete(id),
    tick: () => {
      for (const fn of [...intervals.values()]) fn();
    },
    count: () => intervals.size,
  };
};

const createWatchdog = ({
  enabled = true,
  autoHeapSnapshots = false,
  windows = [],
  visible = true,
  metrics = [],
  log = [],
} = {}) => {
  const clock = createClock();
  const scheduler = createScheduler(clock);
  const samples = [];
  const autoRequests = [];
  const settings = { enabled, autoHeapSnapshots };
  const watchdog = createRendererWatchdog({
    getSettings: () => settings,
    listWindows: () => windows.map((entry) => entry.window),
    getGrant: (window) => windows.find((entry) => entry.window === window)?.grant ?? null,
    isWindowVisible: () => visible,
    getAppMetrics: () => metrics,
    getMainPid: () => 10,
    write: (entry, options) => log.push({ ...entry, ...options }),
    now: clock.now,
    setIntervalFn: scheduler.setIntervalFn,
    clearIntervalFn: scheduler.clearIntervalFn,
    monotonicNow: clock.now,
    requestSystemSample: async ({ grant, reason }) => {
      samples.push({ grant, reason });
      return { status: 'sampled' };
    },
    requestAutoHeapSnapshot: async (input) => {
      autoRequests.push(input);
      return { status: 'skipped' };
    },
    settings,
  });
  return { watchdog, clock, scheduler, log, samples, windows, autoRequests, settings };
};

const createWindow = ({ id = 1, pid = 100 } = {}) => {
  const window = {
    webContents: {
      id,
      getOSProcessId: () => pid,
      isDestroyed: () => false,
    },
    isDestroyed: () => false,
  };
  return { window, grant: { webContentsId: id, pid } };
};

describe('renderer watchdog', () => {
  it('does nothing while continuous diagnostics is off', () => {
    const renderer = createWindow();
    const { watchdog, scheduler, log } = createWatchdog({ enabled: false, windows: [renderer] });
    watchdog.start();
    watchdog.trackWindow(renderer.window);
    watchdog.handleUnresponsive(renderer.window);
    watchdog.handleResponsive(renderer.window);
    watchdog.handleVisibility(renderer.window, true);
    watchdog.handleSuspend();
    watchdog.handleResume();
    watchdog.untrackWindow(renderer.window);
    assert.equal(scheduler.count(), 0);
    assert.deepEqual(log, []);
  });

  it('samples every three seconds and records main, GPU and eligible renderer processes only', () => {
    const renderer = createWindow({ id: 1, pid: 100 });
    const other = createWindow({ id: 2, pid: 200 });
    other.grant = null;
    const metrics = [
      { pid: 10, type: 'Browser', cpu: { percentCPUUsage: 1 }, memory: { workingSetSize: 1000 } },
      { pid: 20, type: 'GPU', cpu: { percentCPUUsage: 2 }, memory: { workingSetSize: 2000 } },
      { pid: 100, type: 'Tab', cpu: { percentCPUUsage: 3 }, memory: { workingSetSize: 3000 } },
      { pid: 200, type: 'Tab', cpu: { percentCPUUsage: 4 }, memory: { workingSetSize: 4000 } },
    ];
    const { watchdog, scheduler, log } = createWatchdog({
      windows: [renderer, other],
      metrics,
    });
    watchdog.start();
    assert.equal(scheduler.count(), 1);
    scheduler.tick();
    const metricsEntry = log.find((entry) => entry.event === 'metrics');
    assert.deepEqual(metricsEntry.processes.map((entry) => entry.pid), [10, 20, 100]);
    assert.equal(metricsEntry.processes[2].workingSetSizeKiB, 3000);
  });

  it('records each eligible local window under its own pid', () => {
    const first = createWindow({ id: 1, pid: 100 });
    const second = createWindow({ id: 2, pid: 200 });
    const metrics = [
      { pid: 100, type: 'Tab', cpu: { percentCPUUsage: 1 }, memory: { workingSetSize: 1000 } },
      { pid: 200, type: 'Tab', cpu: { percentCPUUsage: 2 }, memory: { workingSetSize: 2000 } },
    ];
    const { watchdog, log } = createWatchdog({ windows: [first, second], metrics });
    watchdog.start();
    watchdog.tick();
    const entry = log.find((item) => item.event === 'metrics');
    assert.deepEqual(entry.processes.map((process) => [process.pid, process.workingSetSizeKiB]), [[100, 1000], [200, 2000]]);
  });

  it('records a stall once after eight seconds without a heartbeat and recovers on the next one', () => {
    const renderer = createWindow();
    const { watchdog, clock, log, samples } = createWatchdog({ windows: [renderer] });
    watchdog.start();
    watchdog.handleHeartbeat(renderer.window, { visible: true, viewType: 'app' });
    clock.advance(7_999);
    watchdog.tick();
    assert.equal(log.some((entry) => entry.event === 'heartbeat-stalled'), false);
    clock.advance(2);
    watchdog.tick();
    watchdog.tick();
    assert.equal(log.filter((entry) => entry.event === 'heartbeat-stalled').length, 1);
    assert.equal(samples.length, 1);
    assert.equal(samples[0].reason, 'heartbeat-stalled');

    watchdog.handleHeartbeat(renderer.window, { visible: true, viewType: 'app' });
    assert.equal(log.some((entry) => entry.event === 'heartbeat-recovered'), true);

    clock.advance(8_001);
    watchdog.tick();
    assert.equal(log.filter((entry) => entry.event === 'heartbeat-stalled').length, 2);
  });

  it('treats a hidden window as background and never stalls it', () => {
    const renderer = createWindow();
    const { watchdog, clock, log } = createWatchdog({ windows: [renderer], visible: false });
    watchdog.start();
    watchdog.handleHeartbeat(renderer.window, { visible: false, viewType: 'app' });
    clock.advance(20_000);
    watchdog.tick();
    watchdog.tick();
    assert.equal(log.some((entry) => entry.event === 'heartbeat-stalled'), false);
    assert.equal(log.filter((entry) => entry.event === 'heartbeat-background').length, 1);
  });

  it('waits for a new heartbeat after the window becomes visible again', () => {
    const renderer = createWindow();
    let visible = false;
    const clock = createClock();
    const scheduler = createScheduler(clock);
    const log = [];
    const watchdog = createRendererWatchdog({
      getSettings: () => ({ enabled: true }),
      listWindows: () => [renderer.window],
      getGrant: () => renderer.grant,
      isWindowVisible: () => visible,
      getAppMetrics: () => [],
      getMainPid: () => 10,
      write: (entry) => log.push(entry),
      now: clock.now,
      setIntervalFn: scheduler.setIntervalFn,
      clearIntervalFn: scheduler.clearIntervalFn,
      monotonicNow: clock.now,
      settings: { enabled: true },
    });
    watchdog.start();
    watchdog.handleHeartbeat(renderer.window, { visible: false, viewType: 'app' });
    visible = true;
    watchdog.handleVisibility(renderer.window, true);
    clock.advance(20_000);
    watchdog.tick();
    assert.equal(log.some((entry) => entry.event === 'heartbeat-stalled'), false);
    watchdog.handleHeartbeat(renderer.window, { visible: true, viewType: 'app' });
    clock.advance(8_001);
    watchdog.tick();
    assert.equal(log.some((entry) => entry.event === 'heartbeat-stalled'), true);
  });

  it('resets heartbeat evidence across sleep and resume', () => {
    const renderer = createWindow();
    const { watchdog, clock, log } = createWatchdog({ windows: [renderer] });
    watchdog.start();
    watchdog.handleHeartbeat(renderer.window, { visible: true, viewType: 'app' });
    watchdog.handleSuspend();
    clock.advance(60_000);
    watchdog.tick();
    assert.equal(log.some((entry) => entry.event === 'heartbeat-stalled'), false);
    watchdog.handleResume();
    clock.advance(20_000);
    watchdog.tick();
    assert.equal(log.some((entry) => entry.event === 'heartbeat-stalled'), false);
  });

  it('stops sampling and clears state when the switch is turned off', () => {
    const renderer = createWindow();
    const settings = { enabled: true };
    const clock = createClock();
    const scheduler = createScheduler(clock);
    const log = [];
    const watchdog = createRendererWatchdog({
      getSettings: () => settings,
      listWindows: () => [renderer.window],
      getGrant: () => renderer.grant,
      isWindowVisible: () => true,
      getAppMetrics: () => [],
      getMainPid: () => 10,
      write: (entry) => log.push(entry),
      now: clock.now,
      setIntervalFn: scheduler.setIntervalFn,
      clearIntervalFn: scheduler.clearIntervalFn,
      settings,
    });
    watchdog.start();
    assert.equal(scheduler.count(), 1);
    settings.enabled = false;
    watchdog.applySettings();
    assert.equal(scheduler.count(), 0);
    assert.equal(watchdog.isRunning(), false);
    clock.advance(10_000);
    watchdog.tick();
    assert.equal(log.some((entry) => entry.event === 'metrics'), false);
  });

  it('does not infer a stall from the previous document after a reset', () => {
    const renderer = createWindow();
    const { watchdog, clock, log } = createWatchdog({ windows: [renderer] });
    watchdog.start();
    watchdog.handleHeartbeat(renderer.window, { visible: true, viewType: 'app' });
    watchdog.resetDocument(renderer.window);
    clock.advance(20_000);
    watchdog.tick();
    assert.equal(log.some((entry) => entry.event === 'heartbeat-stalled'), false);
  });

  it('logs unresponsive and responsive events and requests one platform sample', () => {
    const renderer = createWindow();
    const { watchdog, log, samples } = createWatchdog({ windows: [renderer] });
    watchdog.start();
    watchdog.handleUnresponsive(renderer.window);
    watchdog.handleUnresponsive(renderer.window);
    watchdog.handleResponsive(renderer.window);
    assert.equal(log.filter((entry) => entry.event === 'unresponsive').length, 1);
    assert.equal(log.filter((entry) => entry.event === 'responsive').length, 1);
    assert.equal(samples.length, 1);
    assert.equal(samples[0].reason, 'unresponsive');
  });

  it('requires a fresh, uninterrupted sequence of high heap readings', () => {
    const renderer = createWindow();
    const { watchdog, autoRequests } = createWatchdog({
      windows: [renderer],
      autoHeapSnapshots: true,
    });
    watchdog.start();
    const high = { usedJSHeapSize: HIGH_HEAP, jsHeapSizeLimit: 2 * HIGH_HEAP };
    watchdog.handleHeartbeat(renderer.window, high);
    watchdog.handleHeartbeat(renderer.window, high);
    watchdog.handleHeartbeat(renderer.window, { usedJSHeapSize: undefined, jsHeapSizeLimit: undefined });
    watchdog.handleHeartbeat(renderer.window, high);
    assert.equal(autoRequests.length, 0);
    watchdog.handleHeartbeat(renderer.window, high);
    watchdog.handleHeartbeat(renderer.window, high);
    assert.equal(autoRequests.length, 1);
  });

  it('logs a reload when the tracked document changes process identity', () => {
    const renderer = createWindow({ pid: 100 });
    const { watchdog, log } = createWatchdog({ windows: [renderer] });
    watchdog.start();
    watchdog.trackWindow(renderer.window);
    renderer.window.webContents.getOSProcessId = () => 101;
    watchdog.trackWindow(renderer.window);
    assert.equal(log.some((entry) => entry.event === 'renderer-reloaded'), true);
  });
});
