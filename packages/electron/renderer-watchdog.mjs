import fsp from 'node:fs/promises';
import path from 'node:path';

const DEFAULT_LOG_NAME = 'renderer-watchdog.log';

export const createRendererWatchdogLog = ({
  dir,
  fs = fsp,
  maxFileBytes = 5 * 1024 * 1024,
  maxPendingBytes = 256 * 1024,
  fileName = DEFAULT_LOG_NAME,
  onFailure = () => {},
  now = Date.now,
}) => {
  const filePath = path.join(dir, fileName);
  const rotatedPath = `${filePath}.1`;
  let queue = [];
  let pending = 0;
  let currentSize = null;
  let drainPromise = null;
  let failure = null;
  let totalDropped = 0;
  let notedDropped = 0;

  const ensureDir = async () => {
    await fs.mkdir?.(dir, { recursive: true, mode: 0o700 });
  };

  const sizeOf = async (file) => {
    try {
      const stats = await fs.stat(file);
      return stats.size;
    } catch (error) {
      if (error?.code === 'ENOENT') return 0;
      throw error;
    }
  };

  const rotate = async () => {
    await fs.rm?.(rotatedPath, { force: true });
    try {
      await fs.rename(filePath, rotatedPath);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
    currentSize = 0;
  };

  const drain = () => {
    if (drainPromise) return drainPromise;
    drainPromise = (async () => {
      try {
        await ensureDir();
        if (currentSize === null) currentSize = await sizeOf(filePath);
        while (queue.length > 0) {
          const entry = queue.shift();
          try {
            if (currentSize > 0 && currentSize + entry.bytes > maxFileBytes) await rotate();
            await fs.appendFile(filePath, entry.line, { mode: 0o600 });
            currentSize += entry.bytes;
          } finally {
            pending = Math.max(0, pending - entry.bytes);
          }
        }
        if (totalDropped > notedDropped) {
          const count = totalDropped - notedDropped;
          notedDropped = totalDropped;
          const line = `${JSON.stringify({ at: now(), event: 'dropped', count })}\n`;
          const bytes = Buffer.byteLength(line);
          if (currentSize > 0 && currentSize + bytes > maxFileBytes) await rotate();
          await fs.appendFile(filePath, line, { mode: 0o600 });
          currentSize += bytes;
        }
        failure = null;
      } catch (error) {
        queue = [];
        pending = 0;
        failure = error;
        onFailure(error);
      } finally {
        drainPromise = null;
      }
    })();
    return drainPromise;
  };

  const write = (entry, { droppable = false } = {}) => {
    const line = `${JSON.stringify(entry)}\n`;
    const bytes = Buffer.byteLength(line);
    if (pending + bytes > maxPendingBytes) {
      if (droppable) {
        totalDropped += 1;
        return false;
      }
      for (let index = 0; index < queue.length && pending + bytes > maxPendingBytes; index += 1) {
        if (!queue[index].droppable) continue;
        pending -= queue[index].bytes;
        totalDropped += 1;
        queue.splice(index, 1);
        index -= 1;
      }
      if (pending + bytes > maxPendingBytes) {
        if (queue.length > 0 || bytes > maxPendingBytes) {
          totalDropped += 1;
          return false;
        }
      }
    }
    queue.push({ line, bytes, droppable });
    pending += bytes;
    void drain();
    return true;
  };

  const flush = async () => {
    while (drainPromise) await drainPromise;
    if (queue.length > 0) await drain();
  };

  return {
    write,
    flush,
    droppedCount: () => totalDropped,
    failed: () => failure !== null,
    pendingBytes: () => pending,
    filePath,
  };
};

export const createRendererWatchdog = ({
  settings,
  listWindows,
  getGrant,
  isWindowVisible,
  getAppMetrics,
  getMainPid,
  write,
  now = Date.now,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
  requestSystemSample = async () => ({ status: 'skipped' }),
  requestAutoHeapSnapshot = async () => ({ status: 'skipped' }),
  monotonicNow = () => performance.now(),
  intervalMs = 3000,
  stallMs = 8000,
}) => {
  const windows = new Map();
  let timer = null;
  let running = false;
  let suspended = false;

  const log = (event, fields = {}, options) => (
    running ? write({ at: now(), event, ...fields }, options) : false
  );

  const recordFor = (browserWindow) => windows.get(browserWindow?.webContents?.id ?? null) ?? null;

  const trackWindow = (browserWindow) => {
    if (!browserWindow || browserWindow.isDestroyed?.()) return null;
    const webContentsId = browserWindow.webContents?.id ?? null;
    const pid = browserWindow.webContents?.getOSProcessId?.() ?? null;
    const existing = windows.get(webContentsId);
    if (existing) {
      if (existing.pid !== pid) {
        log('renderer-reloaded', { webContentsId, previousPid: existing.pid, pid });
        existing.pid = pid;
        existing.handshaken = false;
        existing.lastHeartbeatAt = null;
        existing.stalled = false;
        existing.backgroundNoted = false;
        existing.unresponsiveNoted = false;
        existing.heapHistory = [];
        existing.eligible = false;
      }
      existing.window = browserWindow;
      return existing;
    }
    const record = {
      window: browserWindow,
      webContentsId,
      pid,
      handshaken: false,
      lastHeartbeatAt: null,
      stalled: false,
      backgroundNoted: false,
      unresponsiveNoted: false,
      heapHistory: [],
      eligible: false,
    };
    windows.set(webContentsId, record);
    return record;
  };

  const untrackWindow = (browserWindow) => {
    const record = recordFor(browserWindow);
    if (!record) return;
    windows.delete(record.webContentsId);
    if (record.eligible) log('process-exit', { webContentsId: record.webContentsId, pid: record.pid });
  };

  const syncWindows = () => {
    for (const browserWindow of listWindows() ?? []) {
      if (!browserWindow?.isDestroyed?.()) trackWindow(browserWindow);
    }
  };

  const sample = (record, reason) => {
    const grant = getGrant(record.window);
    if (!grant) return;
    void requestSystemSample({
      browserWindow: record.window, grant, reason,
      onStack: (result) => log('javascript-stack', { pid: grant.pid, reason, ...result }),
    })
      .then((result) => log('capture-result', { reason, status: result?.status ?? 'unknown', pid: grant.pid }))
      .catch((error) => log('capture-failed', { reason, code: error?.code ?? 'failed', pid: grant.pid }));
  };

  const loggedCaptureStatuses = new Set([
    'completed',
    'cancelled',
    'timeout',
    'queue-overflow',
    'too-large',
    'quota',
    'disk',
    'failed',
    'snapshot-failed',
    'debugger-busy',
    'denied',
  ]);

  const recordCapture = (kind, result, browserWindow) => {
    const record = recordFor(browserWindow);
    log('capture-result', { kind, status: result?.status ?? 'unknown', pid: record?.pid ?? null });
  };

  const requestAutomaticHeapSnapshot = (record) => {
    if (settings.autoHeapSnapshots !== true) return;
    if (record.heapHistory.length < 3) return;
    const grant = getGrant(record.window);
    if (!grant) return;
    void requestAutoHeapSnapshot({
      browserWindow: record.window,
      grant,
      heartbeatAgeMs: monotonicNow() - record.lastHeartbeatAt,
      heapHistory: [...record.heapHistory],
    })
      .then((result) => {
        if (loggedCaptureStatuses.has(result?.status)) recordCapture('heap', result, record.window);
      })
      .catch((error) => log('capture-failed', { kind: 'heap', code: error?.code ?? 'failed', pid: grant.pid }));
  };

  const evaluate = (record) => {
    if (!record.handshaken) return;
    if (!isWindowVisible(record.window)) {
      if (!record.backgroundNoted) {
        record.backgroundNoted = true;
        log('heartbeat-background', { webContentsId: record.webContentsId, pid: record.pid });
      }
      return;
    }
    record.backgroundNoted = false;
    if (record.lastHeartbeatAt === null) return;
    if (monotonicNow() - record.lastHeartbeatAt < stallMs) return;
    if (record.stalled) return;
    record.stalled = true;
    log('heartbeat-stalled', { webContentsId: record.webContentsId, pid: record.pid });
    sample(record, 'heartbeat-stalled');
  };

  const collectMetrics = () => {
    const eligiblePids = new Set();
    for (const record of windows.values()) {
      const grant = getGrant(record.window);
      record.eligible = Boolean(grant);
      if (grant) eligiblePids.add(grant.pid);
    }
    const metrics = getAppMetrics() ?? [];
    return metrics
      .filter((entry) => entry.pid === getMainPid() || entry.type === 'GPU' || eligiblePids.has(entry.pid))
      .map((entry) => ({
        pid: entry.pid,
        type: entry.type ?? 'unknown',
        cpu: Number.isFinite(entry.cpu?.percentCPUUsage) ? entry.cpu.percentCPUUsage : 0,
        workingSetSizeKiB: Number.isFinite(entry.memory?.workingSetSize) ? entry.memory.workingSetSize : 0,
      }));
  };

  const tick = () => {
    if (!running || suspended) return;
    syncWindows();
    const processes = collectMetrics();
    if (processes.length > 0) log('metrics', { processes }, { droppable: true });
    for (const record of windows.values()) evaluate(record);
  };

  const start = () => {
    if (running || settings.enabled !== true) return;
    running = true;
    syncWindows();
    log('watchdog-started', {});
    tick();
    timer = setIntervalFn(tick, intervalMs);
  };

  const stop = () => {
    if (!running) return;
    log('watchdog-stopped', {});
    running = false;
    if (timer !== null) clearIntervalFn(timer);
    timer = null;
    for (const record of windows.values()) {
      record.handshaken = false;
      record.lastHeartbeatAt = null;
      record.stalled = false;
      record.backgroundNoted = false;
      record.heapHistory = [];
    }
  };

  const applySettings = () => {
    if (settings.enabled === true) start();
    else stop();
  };

  const handleHeartbeat = (browserWindow, payload) => {
    const record = trackWindow(browserWindow);
    if (!record || !running) return;
    record.handshaken = true;
    record.lastHeartbeatAt = monotonicNow();
    record.backgroundNoted = false;
    record.eligible = true;
    if (Number.isFinite(payload?.usedJSHeapSize) && Number.isFinite(payload?.jsHeapSizeLimit)) {
      record.heapHistory.push({ at: now(), usedJSHeapSize: payload.usedJSHeapSize, jsHeapSizeLimit: payload.jsHeapSizeLimit });
      if (record.heapHistory.length > 3) record.heapHistory.shift();
      requestAutomaticHeapSnapshot(record);
    } else {
      record.heapHistory = [];
    }
    if (record.stalled) {
      record.stalled = false;
      log('heartbeat-recovered', { webContentsId: record.webContentsId, pid: record.pid });
    }
  };

  const handleVisibility = (browserWindow, visible) => {
    const record = recordFor(browserWindow);
    if (!record) return;
    record.handshaken = false;
    record.lastHeartbeatAt = null;
    record.stalled = false;
    record.backgroundNoted = false;
    record.heapHistory = [];
    record.eligible = Boolean(getGrant(record.window));
    if (!record.eligible) return;
    if (visible) log('window-visible', { webContentsId: record.webContentsId });
    else log('window-hidden', { webContentsId: record.webContentsId });
  };

  const handleSuspend = () => {
    suspended = true;
    for (const record of windows.values()) {
      record.handshaken = false;
      record.lastHeartbeatAt = null;
      record.stalled = false;
      record.heapHistory = [];
    }
    log('system-suspend', {});
  };

  const handleResume = () => {
    suspended = false;
    for (const record of windows.values()) {
      record.handshaken = false;
      record.lastHeartbeatAt = null;
      record.stalled = false;
      record.heapHistory = [];
    }
    log('system-resume', {});
    if (running) tick();
  };

  const handleUnresponsive = (browserWindow) => {
    if (!running) return;
    const record = trackWindow(browserWindow);
    if (!record || record.unresponsiveNoted || !getGrant(record.window)) return;
    record.unresponsiveNoted = true;
    record.eligible = true;
    log('unresponsive', { webContentsId: record.webContentsId, pid: record.pid });
    sample(record, 'unresponsive');
  };

  const handleResponsive = (browserWindow) => {
    const record = recordFor(browserWindow);
    if (!record || !record.unresponsiveNoted) return;
    record.unresponsiveNoted = false;
    if (!getGrant(record.window)) {
      record.eligible = false;
      return;
    }
    log('responsive', { webContentsId: record.webContentsId, pid: record.pid });
  };

  const resetDocument = (browserWindow) => {
    const record = recordFor(browserWindow);
    if (!record) return;
    record.handshaken = false;
    record.lastHeartbeatAt = null;
    record.stalled = false;
    record.backgroundNoted = false;
    record.unresponsiveNoted = false;
    record.heapHistory = [];
    record.eligible = false;
  };

  const getHeapHistory = (browserWindow) => recordFor(browserWindow)?.heapHistory ?? [];

  return {
    applySettings,
    getHeapHistory,
    handleHeartbeat,
    handleResponsive,
    handleResume,
    handleSuspend,
    handleUnresponsive,
    handleVisibility,
    isRunning: () => running,
    recordCapture,
    resetDocument,
    start,
    stop,
    tick,
    trackWindow,
    untrackWindow,
  };
};
