import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { createRendererDiagnosticsHost } from './renderer-diagnostics-host.mjs';

const LOCAL_URL = 'http://127.0.0.1:3919';

const createHost = (overrides = {}) => {
  const hosts = overrides.hosts ?? [];
  return createRendererDiagnosticsHost({
    appUserDataDir: '/tmp/pialo-host-test',
    writeJsonFile: async () => {},
    readHostsConfig: () => ({ hosts }),
    resolveHostEntryForRuntimeKey: (key) => {
      if (key === 'local') return { id: 'local', url: LOCAL_URL };
      if (key.startsWith('host:')) return hosts.find((host) => `host:${host.id}` === key) ?? null;
      return null;
    },
    readLocalClientToken: () => '',
    readSshInstances: () => [],
    isLocalRuntimeUrl: (url) => url === LOCAL_URL,
    getStartupState: () => ({ apiBaseUrl: LOCAL_URL, sidecarUrl: LOCAL_URL, localOrigin: LOCAL_URL }),
    getAppMetrics: () => [{ pid: 100, creationTime: 1_700_000_000_000 }],
    getHmrPort: () => '5290',
    isDev: false,
    log: { info: () => {}, warn: () => {} },
    fromWebContents: () => null,
    powerMonitor: null,
    getWindows: () => [],
    getLogsDir: () => '/tmp/pialo-host-test/logs',
    isolatedUserData: true,
    requestSystemSample: async () => ({ status: 'skipped' }),
    openPath: async () => '',
    ...overrides,
  });
};

const createWindow = () => ({
  isDestroyed: () => false,
  webContents: {
    id: 1,
    getOSProcessId: () => 100,
    getURL: () => 'pialo-ui://app/index.html',
  },
});

const mainFrame = { parent: null, origin: 'pialo-ui://app' };

describe('renderer diagnostics host targets', () => {
  it('marks a window created on a remote target before it can switch back to local', () => {
    const host = createHost();
    const window = createWindow();
    host.initializeWindow(window, { apiBaseUrl: 'https://remote.example' });
    assert.equal(host.resolveTarget(window).kind, 'remote');

    host.revokeForSwitch(window, { runtimeKey: 'local', apiBaseUrl: LOCAL_URL });
    assert.equal(host.resolveTarget(window).kind, 'local');

    const result = host.access.authorize(window, { senderFrame: mainFrame });
    assert.equal(result.eligible, false);
    assert.equal(result.reason, 'remote-exposed-process');
  });

  it('keeps a window local when it starts against the local server', () => {
    const host = createHost();
    const window = createWindow();
    host.initializeWindow(window, { apiBaseUrl: LOCAL_URL });
    host.reportRuntimeKey(window, 'local');
    assert.equal(host.resolveTarget(window).kind, 'local');
    const result = host.access.authorize(window, { senderFrame: mainFrame });
    assert.equal(result.eligible, true);
  });

  it('refuses a heartbeat from a process that showed a remote target', () => {
    const host = createHost();
    const window = createWindow();
    host.initializeWindow(window, { apiBaseUrl: 'https://remote.example' });
    host.revokeForSwitch(window, { runtimeKey: 'local', apiBaseUrl: LOCAL_URL });
    assert.deepEqual(
      host.reportHeartbeat(window, mainFrame, { visible: true, viewType: 'app' }),
      { ok: false, reason: 'not-local' },
    );
  });

  it('resolves the diagnostics directory inside isolated user data or the log directory', () => {
    assert.equal(
      createHost({ isolatedUserData: true }).diagnosticsDirectory(),
      '/tmp/pialo-host-test/renderer-diagnostics',
    );
    assert.equal(
      createHost({ isolatedUserData: false, getLogsDir: () => '/tmp/pialo-host-test/logs' }).diagnosticsDirectory(),
      '/tmp/pialo-host-test/logs/renderer-diagnostics',
    );
  });

  it('refuses a switch whose key and API address name different targets', () => {
    const host = createHost();
    const window = createWindow();
    host.initializeWindow(window, { apiBaseUrl: LOCAL_URL });
    host.revokeForSwitch(window, { runtimeKey: 'local', apiBaseUrl: 'https://remote.example' });
    assert.equal(host.resolveTarget(window).kind, 'unknown');
    assert.equal(host.access.authorize(window, { senderFrame: mainFrame }).eligible, false);
  });

  it('keeps a relay target when the packaged shell address is local', () => {
    const host = createHost({ hosts: [{ id: 'relay-1', relay: true, apiUrl: 'https://relay.example' }] });
    const window = createWindow();
    host.initializeWindow(window, { relayHostId: 'relay-1' });
    assert.equal(host.resolveTarget(window).kind, 'relay');
    host.revokeForSwitch(window, { runtimeKey: 'host:relay-1', apiBaseUrl: LOCAL_URL });
    assert.equal(host.resolveTarget(window).kind, 'relay');
  });

  it('does not let a renderer report replace a known target with a conflicting one', () => {
    const host = createHost({ hosts: [{ id: 'remote-1', apiUrl: 'https://remote.example' }] });
    const window = createWindow();
    host.initializeWindow(window, { apiBaseUrl: LOCAL_URL });
    host.reportRuntimeKey(window, 'host:remote-1');
    assert.equal(host.resolveTarget(window).kind, 'unknown');
  });
});
