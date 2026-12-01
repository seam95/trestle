export const isApplicationMainFrame = (frame, allowedOrigins) => {
  try {
    if (!frame || frame.parent !== null) return false;
    return allowedOrigins.includes(frame.origin ?? '');
  } catch {
    return false;
  }
};

const isKnownRemoteTarget = (target) => (
  Boolean(target) && target.kind !== 'local' && target.kind !== 'unknown'
);

const deny = (reason) => ({ eligible: false, reason, grant: null });

const processKey = (pid, creationTime) => `${pid}:${creationTime}`;

export const createRendererDiagnosticsAccess = ({
  resolveTarget,
  getAllowedOrigins,
  resolveProcessIdentity,
  onRemoteExposure = () => {},
  onRevoke = () => {},
}) => {
  const records = new Map();
  const exposedProcesses = new Set();
  const revokeListeners = new Set();

  const emitRevoke = (entry) => {
    onRevoke(entry);
    for (const listener of revokeListeners) {
      try {
        listener(entry);
      } catch {
        continue;
      }
    }
  };

  const recordFor = (browserWindow) => {
    let record = records.get(browserWindow);
    if (!record) {
      record = {
        generation: 0,
        captureEpoch: 0,
        webContentsId: null,
        documentUrl: null,
        pid: null,
        processCreationTime: null,
        targetKind: null,
      };
      records.set(browserWindow, record);
    }
    return record;
  };

  const markRemoteExposure = (browserWindow) => {
    const contents = browserWindow?.webContents;
    if (!contents) return false;
    const identity = resolveProcessIdentity(contents);
    if (!identity || !Number.isInteger(identity.pid) || identity.creationTime == null) return false;
    const key = processKey(identity.pid, identity.creationTime);
    if (exposedProcesses.has(key)) return false;
    exposedProcesses.add(key);
    for (const [window, record] of records) {
      if (record.pid === identity.pid && record.processCreationTime === identity.creationTime) {
        revoke(window, 'remote-exposed-process');
      }
    }
    onRemoteExposure({
      pid: identity.pid,
      processCreationTime: identity.creationTime,
      webContentsId: contents.id ?? null,
    });
    return true;
  };

  const revoke = (browserWindow, reason) => {
    if (!browserWindow) return;
    const record = recordFor(browserWindow);
    record.generation += 1;
    record.captureEpoch += 1;
    record.webContentsId = null;
    record.documentUrl = null;
    record.pid = null;
    record.processCreationTime = null;
    record.targetKind = null;
    emitRevoke({ reason, webContentsId: browserWindow.webContents?.id ?? null });
  };

  const invalidateInFlight = (browserWindow, reason) => {
    const record = recordFor(browserWindow);
    record.captureEpoch += 1;
    emitRevoke({ reason, inFlightOnly: true, webContentsId: browserWindow?.webContents?.id ?? null });
  };

  const noteTarget = (browserWindow, nextTarget = resolveTarget(browserWindow)) => {
    if (isKnownRemoteTarget(nextTarget)) markRemoteExposure(browserWindow);
    revoke(browserWindow, `target-${nextTarget.kind}`);
    return nextTarget;
  };

  const authorize = (browserWindow, { senderFrame } = {}) => {
    if (!browserWindow || browserWindow.isDestroyed?.() || !browserWindow.webContents) {
      return deny('window-gone');
    }
    if (!isApplicationMainFrame(senderFrame, getAllowedOrigins())) {
      return deny('not-application-main-frame');
    }
    const contents = browserWindow.webContents;
    const target = resolveTarget(browserWindow);
    if (target.kind !== 'local') {
      if (isKnownRemoteTarget(target)) markRemoteExposure(browserWindow);
      return deny(`target-${target.kind}`);
    }

    const identity = resolveProcessIdentity(contents);
    const pid = contents.getOSProcessId?.() ?? null;
    if (
      !identity
      || !Number.isInteger(identity.pid)
      || identity.creationTime == null
      || identity.pid !== pid
    ) {
      return deny('process-unknown');
    }
    if (exposedProcesses.has(processKey(identity.pid, identity.creationTime))) {
      return deny('remote-exposed-process');
    }

    const documentUrl = contents.getURL?.() ?? '';
    const record = recordFor(browserWindow);
    if (
      record.webContentsId !== contents.id
      || record.documentUrl !== documentUrl
      || record.targetKind !== 'local'
    ) {
      record.generation += 1;
      record.captureEpoch += 1;
    }
    record.webContentsId = contents.id;
    record.documentUrl = documentUrl;
    record.pid = identity.pid;
    record.processCreationTime = identity.creationTime;
    record.targetKind = 'local';

    return {
      eligible: true,
      reason: null,
      grant: {
        webContentsId: contents.id,
        pid: identity.pid,
        processCreationTime: identity.creationTime,
        documentUrl,
        generation: record.generation,
        captureEpoch: record.captureEpoch,
      },
    };
  };

  const recordGrant = (record) => ({
    webContentsId: record.webContentsId,
    pid: record.pid,
    processCreationTime: record.processCreationTime,
    documentUrl: record.documentUrl,
    generation: record.generation,
    captureEpoch: record.captureEpoch,
  });

  const noteLocalDocument = (browserWindow) => {
    if (!browserWindow?.webContents) return null;
    const contents = browserWindow.webContents;
    if (resolveTarget(browserWindow).kind !== 'local') return null;
    const identity = resolveProcessIdentity(contents);
    if (!identity || !Number.isInteger(identity.pid) || identity.creationTime == null) return null;
    if (exposedProcesses.has(processKey(identity.pid, identity.creationTime))) return null;
    const documentUrl = contents.getURL?.() ?? '';
    const record = recordFor(browserWindow);
    if (
      record.webContentsId !== contents.id
      || record.documentUrl !== documentUrl
      || record.targetKind !== 'local'
    ) {
      record.generation += 1;
      record.captureEpoch += 1;
    }
    record.webContentsId = contents.id;
    record.documentUrl = documentUrl;
    record.pid = identity.pid;
    record.processCreationTime = identity.creationTime;
    record.targetKind = 'local';
    return recordGrant(record);
  };

  const currentGrant = (browserWindow) => {
    if (!browserWindow || browserWindow.isDestroyed?.() || !browserWindow.webContents) return null;
    if (resolveTarget(browserWindow).kind !== 'local') return null;
    const contents = browserWindow.webContents;
    const record = records.get(browserWindow);
    if (!record) return null;
    if (record.webContentsId !== contents.id) return null;
    if (record.pid !== (contents.getOSProcessId?.() ?? null)) return null;
    if (record.processCreationTime == null) return null;
    if (exposedProcesses.has(processKey(record.pid, record.processCreationTime))) return null;
    if (record.documentUrl !== (contents.getURL?.() ?? '')) return null;
    return recordGrant(record);
  };

  const isGrantCurrent = (browserWindow, grant) => {
    if (!browserWindow || browserWindow.isDestroyed?.() || !grant || !browserWindow.webContents) return false;
    const current = currentGrant(browserWindow);
    if (!current) return false;
    if (current.generation !== grant.generation) return false;
    if (current.captureEpoch !== grant.captureEpoch) return false;
    if (current.pid !== grant.pid || current.processCreationTime !== grant.processCreationTime) return false;
    if (current.documentUrl !== grant.documentUrl) return false;
    return true;
  };

  const isLocalDocument = ({ frame, target }) => (
    isApplicationMainFrame(frame, getAllowedOrigins())
    && target?.kind === 'local'
  );

  const canAccessSettings = ({ senderIsLocal, frame, target }) => (
    senderIsLocal === true && isLocalDocument({ frame, target })
  );

  const forgetWindow = (browserWindow) => {
    records.delete(browserWindow);
  };

  const subscribeRevoked = (listener) => {
    revokeListeners.add(listener);
    return () => revokeListeners.delete(listener);
  };

  return {
    authorize,
    canAccessSettings,
    currentGrant,
    forgetWindow,
    invalidateInFlight,
    isGrantCurrent,
    isLocalDocument,
    noteLocalDocument,
    noteTarget,
    revoke,
    subscribeRevoked,
  };
};
