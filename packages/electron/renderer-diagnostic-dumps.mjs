import fsSync from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn as nodeSpawn } from 'node:child_process';
import { z } from 'zod';
import { armRendererStack, captureRendererStack, disarmRendererStack } from './renderer-stack-capture.mjs';

const MB = 1024 * 1024;
const GB = 1024 * MB;

export const RENDERER_DIAGNOSTIC_LIMITS = Object.freeze({
  heapBytes: 1 * GB,
  sampleBytes: 8 * MB,
  totalBytes: 2 * GB,
  pendingBytes: 4 * MB,
  heapRetain: 2,
  sampleRetain: 3,
  heapTimeoutMs: 30_000,
  sampleTimeoutMs: 10_000,
  sampleCooldownMs: 3 * 60_000,
  autoCooldownMs: 15 * 60_000,
  autoHeapThreshold: 512 * MB,
  partialTtlMs: 7 * 24 * 60 * 60_000,
  diskReserveBytes: 64 * MB,
});

const isHeapName = (name) => /^heap-\d+-\d+-\d+\.heapsnapshot$/.test(name);
const isSampleName = (name) => /^sample-\d+-\d+-\d+\.sample\.txt$/.test(name);
const isPartialName = (name) => /^(heap|sample)-\d+-\d+-\d+\.partial$/.test(name);

const captureName = (kind, at, pid, id) => `${kind}-${at}-${pid}-${id}`;

const status = (value, extra = {}) => ({ status: value, ...extra });

export const createRendererDiagnosticDumps = ({
  dumpsDir,
  fs = fsp,
  createWriteStream = fsSync.createWriteStream,
  spawn = nodeSpawn,
  platform = process.platform,
  now = Date.now,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  isGrantCurrent,
  getSettings,
  limits: limitOverrides = {},
  log = () => {},
  captureStack = captureRendererStack,
}) => {
  const limits = { ...RENDERER_DIAGNOSTIC_LIMITS, ...limitOverrides };
  let active = null;
  let pending = null;
  let sequence = 0;
  let autoCooldownUntil = 0;
  let autoLatchedPid = null;
  const sampleCooldowns = new Map();

  const ensureDirs = async () => {
    await fs.mkdir(dumpsDir, { recursive: true, mode: 0o700 });
    if (process.platform !== 'win32') await fs.chmod(dumpsDir, 0o700).catch(() => {});
  };

  const listFiles = async () => {
    const entries = await fs.readdir(dumpsDir, { withFileTypes: true });
    const files = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const filePath = path.join(dumpsDir, entry.name);
      const stats = await fs.stat(filePath);
      files.push({
        path: filePath,
        name: entry.name,
        size: stats.size,
        mtimeMs: stats.mtimeMs,
        kind: isHeapName(entry.name) ? 'heap' : isSampleName(entry.name) ? 'sample' : isPartialName(entry.name) ? 'partial' : 'other',
      });
    }
    return files;
  };

  const removeFile = async (filePath) => {
    await fs.rm(filePath, { force: true }).catch(() => {});
  };

  const prune = async () => {
    const files = await listFiles();
    const heap = files.filter((file) => file.kind === 'heap').sort((left, right) => right.mtimeMs - left.mtimeMs);
    for (const file of heap.slice(limits.heapRetain)) await removeFile(file.path);
    const samples = files.filter((file) => file.kind === 'sample').sort((left, right) => right.mtimeMs - left.mtimeMs);
    for (const file of samples.slice(limits.sampleRetain)) await removeFile(file.path);
    const remaining = (await listFiles()).filter((file) => file.kind === 'heap' || file.kind === 'sample');
    let total = remaining.reduce((sum, file) => sum + file.size, 0);
    for (const file of remaining.sort((left, right) => left.mtimeMs - right.mtimeMs)) {
      if (total <= limits.totalBytes) break;
      await removeFile(file.path);
      total -= file.size;
    }
  };

  const cleanupOnStartup = async () => {
    await ensureDirs();
    const files = await listFiles();
    for (const file of files) {
      if (file.kind === 'partial') await removeFile(file.path);
      else if ((file.kind === 'heap' || file.kind === 'sample') && now() - file.mtimeMs > limits.partialTtlMs) {
        await removeFile(file.path);
      }
    }
    await prune();
  };

  const freeDiskBytes = async () => {
    const statfs = fs.statfs?.bind(fs);
    if (!statfs) return Infinity;
    try {
      const info = await statfs(dumpsDir);
      return info.bavail * info.bsize;
    } catch {
      return Infinity;
    }
  };

  const reserveSpace = async (maxBytes) => {
    await ensureDirs();
    const files = await listFiles();
    const used = files
      .filter((file) => file.kind === 'heap' || file.kind === 'sample' || file.kind === 'partial')
      .reduce((sum, file) => sum + file.size, 0);
    if (used >= limits.totalBytes) return { status: 'quota' };
    const remaining = Math.min(maxBytes, limits.totalBytes - used);
    const free = await freeDiskBytes();
    if (free < remaining + limits.diskReserveBytes) return { status: 'disk' };
    return { remaining };
  };

  const createReservation = (kind, trigger, browserWindow, grant, expiresAt = null) => (
    { kind, trigger, browserWindow, grant, expiresAt, cancelled: false, reason: null }
  );

  const cancelReservation = (reservation, reason) => {
    if (!reservation || reservation.cancelled) return;
    reservation.cancelled = true;
    reservation.reason = reason;
  };

  const reservationCurrent = (reservation) => (
    !reservation.cancelled && isGrantCurrent(reservation.browserWindow, reservation.grant)
  );

  const openCapture = (kind, pid, byteLimit) => {
    sequence += 1;
    const base = captureName(kind, now(), pid, sequence);
    const partialPath = path.join(dumpsDir, `${base}.partial`);
    const finalPath = path.join(dumpsDir, kind === 'heap' ? `${base}.heapsnapshot` : `${base}.sample.txt`);
    const stream = createWriteStream(partialPath, { flags: 'wx', mode: 0o600 });
    let release;
    const done = new Promise((resolve) => {
      release = resolve;
    });
    const capture = {
      kind,
      pid,
      partialPath,
      finalPath,
      stream,
      cancelled: false,
      published: false,
      written: 0,
      pending: 0,
      byteLimit,
      attachedByUs: false,
      child: null,
      timer: null,
      listener: null,
      abort: null,
      done,
      release,
    };
    stream.on('error', () => capture.abort?.('write-failed'));
    return capture;
  };

  const writeChunk = (capture, chunk) => {
    if (capture.cancelled) return;
    const bytes = Buffer.byteLength(chunk);
    capture.written += bytes;
    if (capture.written > capture.byteLimit) {
      capture.abort?.('too-large');
      return;
    }
    if (capture.pending + bytes > limits.pendingBytes) {
      capture.abort?.('queue-overflow');
      return;
    }
    capture.pending += bytes;
    capture.stream.write(chunk, () => {
      capture.pending -= bytes;
    });
  };

  const cleanupCapture = async (capture) => {
    if (capture.timer !== null) clearTimeoutFn(capture.timer);
    capture.timer = null;
    if (capture.listener) {
      try {
        capture.listener.remove();
      } catch {
        capture.listener = null;
      }
      capture.listener = null;
    }
    if (capture.attachedByUs) {
      try {
        if (capture.debugger.isAttached()) capture.debugger.detach();
      } catch {
        capture.attachedByUs = false;
      }
      capture.attachedByUs = false;
    }
    if (capture.child) {
      try {
        capture.child.kill('SIGKILL');
      } catch {
        capture.child = null;
      }
      capture.child = null;
    }
    if (!capture.stream.destroyed) capture.stream.destroy();
    await removeFile(capture.partialPath);
  };

  const publish = async (capture) => {
    if (capture.cancelled) return status('cancelled');
    if (!isGrantCurrent(capture.browserWindow, capture.grant)) {
      capture.cancelled = true;
      return status('cancelled');
    }
    await fs.rename(capture.partialPath, capture.finalPath);
    if (capture.cancelled || !isGrantCurrent(capture.browserWindow, capture.grant)) {
      capture.cancelled = true;
      await removeFile(capture.finalPath);
      return status('cancelled');
    }
    if (process.platform !== 'win32') await fs.chmod(capture.finalPath, 0o600).catch(() => {});
    capture.published = true;
    await prune();
    return status('completed', { filePath: capture.finalPath });
  };

  const runCapture = async (capture, work) => {
    active = capture;
    try {
      return await work();
    } finally {
      await cleanupCapture(capture);
      if (active === capture) active = null;
      capture.release();
    }
  };

  const cancelCapture = (capture, reason) => {
    if (!capture) return;
    if (capture.abort) capture.abort(reason);
    capture.cancelled = true;
  };

  const cancelActive = async (reason) => {
    const capture = active;
    if (!capture) return;
    cancelCapture(capture, reason);
    await capture.done;
  };

  const requestHeapSnapshot = async ({ browserWindow, grant, trigger = 'manual', expiresAt = null }) => {
    if (active || pending) return status('busy');
    if (!grant || !isGrantCurrent(browserWindow, grant)) return status('denied');
    disarmRendererStack(browserWindow.webContents.debugger);
    const reservation = createReservation('heap', trigger, browserWindow, grant, expiresAt);
    pending = reservation;
    try {
      const space = await reserveSpace(limits.heapBytes);
      if (space.status) return status(space.status);
      if (!reservationCurrent(reservation)) return status(reservation.reason ?? 'cancelled');
      if (trigger === 'auto') {
        const current = getSettings();
        if (!current.enabled || !current.autoHeapSnapshots) return status('disabled');
        if (expiresAt !== null && now() > expiresAt) return status('stale-heartbeat');
      }
      const capture = openCapture('heap', grant.pid, space.remaining);
      capture.browserWindow = browserWindow;
      capture.grant = grant;
      capture.trigger = trigger;
      pending = null;
      return await runCapture(capture, async () => {
      const debuggerApi = browserWindow.webContents.debugger;
      capture.debugger = debuggerApi;
      try {
        debuggerApi.attach('1.3');
        capture.attachedByUs = true;
      } catch {
        return status('debugger-busy');
      }

      const failure = new Promise((resolve) => {
        capture.abort = (reason) => {
          if (capture.cancelled) return;
          capture.cancelled = true;
          resolve(status(reason));
        };
      });

      const finished = new Promise((resolve, reject) => {
        capture.stream.once('finish', resolve);
        capture.stream.once('error', reject);
      });

      const onMessage = (_event, method, params) => {
        if (method !== 'HeapProfiler.addHeapSnapshotChunk') return;
        if (capture.cancelled) return;
        if (!isGrantCurrent(browserWindow, grant)) {
          capture.abort('cancelled');
          return;
        }
        const chunk = z.string().safeParse(params?.chunk);
        if (chunk.success) writeChunk(capture, chunk.data);
      };
      debuggerApi.on('message', onMessage);
      capture.listener = { remove: () => debuggerApi.removeListener('message', onMessage) };
      capture.timer = setTimeoutFn(() => capture.abort('timeout'), limits.heapTimeoutMs);

      const command = debuggerApi.sendCommand('HeapProfiler.takeHeapSnapshot', {
        reportProgress: false,
        captureNumericValue: false,
      }).then(() => capture.stream.end());
      void command.catch(() => capture.abort('snapshot-failed'));
      const work = Promise.all([command, finished]);
      void work.catch(() => {});
      const outcome = await Promise.race([
        work.then(() => status('ready')),
        failure,
      ]);
      if (outcome.status !== 'ready') return outcome;
      return publish(capture);
      });
    } finally {
      if (pending === reservation) pending = null;
    }
  };

  const requestSystemSample = async ({ browserWindow, grant, reason, onStack = () => {} }) => {
    if (platform !== 'darwin') return status('unsupported');
    if (!getSettings().enabled) return status('disabled');
    if (active?.kind === 'heap') await cancelActive('cancelled');
    if (active || pending) return status('busy');
    if (!grant || !isGrantCurrent(browserWindow, grant)) return status('denied');
    const last = sampleCooldowns.get(grant.pid) ?? -Infinity;
    if (now() - last < limits.sampleCooldownMs) return status('cooldown');
    const reservation = createReservation('sample', 'sample', browserWindow, grant);
    pending = reservation;
    try {
      const space = await reserveSpace(limits.sampleBytes);
      if (space.status) return status(space.status);
      if (!reservationCurrent(reservation)) return status(reservation.reason ?? 'cancelled');
      if (!getSettings().enabled) return status('disabled');
      sampleCooldowns.set(grant.pid, now());
      const capture = openCapture('sample', grant.pid, space.remaining);
      capture.browserWindow = browserWindow;
      capture.grant = grant;
      capture.reason = reason;
      pending = null;
      return await runCapture(capture, async () => {
      const failure = new Promise((resolve) => {
        const controller = new AbortController();
        capture.stackController = controller;
        capture.abort = (value) => {
          if (capture.cancelled) return;
          capture.cancelled = true;
          controller.abort();
          resolve(status(value));
        };
      });

      const stack = await captureStack({
        debuggerApi: browserWindow.webContents.debugger,
        isCurrent: () => !capture.cancelled && getSettings().enabled && isGrantCurrent(browserWindow, grant),
        signal: capture.stackController.signal,
      });
      if (!capture.cancelled && getSettings().enabled && isGrantCurrent(browserWindow, grant)) onStack(stack);
      if (capture.cancelled) return status('cancelled');

      const finished = new Promise((resolve, reject) => {
        capture.stream.once('finish', resolve);
        capture.stream.once('error', reject);
      });

      const child = spawn('/usr/bin/sample', [String(grant.pid), '2', '-file', '/dev/stdout'], {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      capture.child = child;
      capture.timer = setTimeoutFn(() => capture.abort('timeout'), limits.sampleTimeoutMs);
      child.stdout?.setEncoding?.('utf8');
      child.stdout?.on('data', (chunk) => {
        if (capture.cancelled) return;
        if (!isGrantCurrent(browserWindow, grant)) {
          capture.abort('cancelled');
          return;
        }
        writeChunk(capture, chunk);
      });
      child.stderr?.on('data', () => {});
      child.on('error', () => capture.abort('spawn-failed'));
      child.on('close', (code) => {
        if (capture.cancelled) return;
        if (code !== 0) capture.abort('sample-failed');
        else capture.stream.end();
      });

      const exited = new Promise((resolve) => {
        child.on('close', () => resolve());
      });
      const work = Promise.all([exited, finished]);
      void work.catch(() => {});
      const outcome = await Promise.race([
        work.then(() => status('ready')),
        failure,
      ]);
      if (outcome.status !== 'ready') return outcome;
      return publish(capture);
      });
    } finally {
      if (pending === reservation) pending = null;
    }
  };

  const requestAutoHeapSnapshot = async ({ browserWindow, grant, heartbeatAgeMs, heapHistory }) => {
    const settings = getSettings();
    if (!settings.enabled || !settings.autoHeapSnapshots) return status('disabled');
    if (!grant || !isGrantCurrent(browserWindow, grant)) return status('denied');
    if (heartbeatAgeMs > 4000) return status('stale-heartbeat');
    const recent = heapHistory.slice(-3);
    const overThreshold = recent.length === 3
      && recent.every((entry) => entry.usedJSHeapSize >= limits.autoHeapThreshold);
    if (!overThreshold) {
      if (autoLatchedPid === grant.pid) autoLatchedPid = null;
      return status('below-threshold');
    }
    if (autoLatchedPid === grant.pid) return status('latched');
    if (now() < autoCooldownUntil) return status('cooldown');
    autoCooldownUntil = now() + limits.autoCooldownMs;
    autoLatchedPid = grant.pid;
    const expiresAt = now() + Math.max(0, 4000 - heartbeatAgeMs);
    return requestHeapSnapshot({ browserWindow, grant, trigger: 'auto', expiresAt });
  };

  const cancelForWebContentsId = (webContentsId) => {
    if (pending?.browserWindow?.webContents?.id === webContentsId) {
      cancelReservation(pending, 'cancelled');
    }
    const activeId = active?.browserWindow?.webContents?.id;
    if (activeId == null || activeId !== webContentsId) return;
    cancelCapture(active, 'cancelled');
  };

  const cancelForWindow = (browserWindow) => {
    const requestedId = browserWindow?.webContents?.id;
    if (requestedId == null) return;
    cancelForWebContentsId(requestedId);
  };

  const cancelAll = () => {
    cancelReservation(pending, 'cancelled');
    cancelCapture(active, 'cancelled');
  };

  const cancelAutomatic = () => {
    if (pending && (pending.trigger === 'auto' || pending.kind === 'sample')) {
      cancelReservation(pending, 'cancelled');
    }
    if (!active) return;
    if (active.trigger === 'auto' || active.kind === 'sample') cancelCapture(active, 'cancelled');
  };

  const ensureDirectory = async () => ensureDirs();

  return {
    armStack: (browserWindow, grant) => {
      if (active || pending || browserWindow.webContents.isDevToolsOpened?.() || !getSettings().enabled || !isGrantCurrent(browserWindow, grant)) return;
      armRendererStack(browserWindow.webContents.debugger, () => getSettings().enabled && isGrantCurrent(browserWindow, grant));
    },
    disarmStack: (browserWindow) => disarmRendererStack(browserWindow?.webContents?.debugger),
    cancelAll,
    cancelAutomatic,
    cancelForWebContentsId,
    cancelForWindow,
    cleanupOnStartup,
    ensureDirectory,
    dumpsDir,
    isCapturing: () => active !== null || pending !== null,
    requestAutoHeapSnapshot,
    requestHeapSnapshot,
    requestSystemSample,
  };
};
