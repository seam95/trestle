import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  createRendererDiagnosticsAccess,
  isApplicationMainFrame,
} from './renderer-diagnostics-access.mjs';

const APP_ORIGINS = ['pialo-ui://app', 'http://127.0.0.1:51761'];

const mainFrame = (origin = 'pialo-ui://app') => ({ parent: null, origin });
const subFrame = (origin = 'pialo-ui://app') => ({ parent: {}, origin });

const windowWith = ({ id = 1, pid = 100, url = 'pialo-ui://app/index.html', destroyed = false } = {}) => {
  const listeners = [];
  return {
    window: {
      isDestroyed: () => destroyed,
      webContents: {
        id,
        getOSProcessId: () => pid,
        getURL: () => url,
      },
      on: (event, listener) => listeners.push([event, listener]),
      emit: (event, detail) => listeners.filter(([name]) => name === event).forEach(([, listener]) => listener(detail)),
    },
    listeners,
  };
};

const createAccess = ({ target = () => ({ kind: 'local', apiBaseUrl: 'http://127.0.0.1:51761' }), identities = new Map() } = {}) => {
  const exposures = [];
  const access = createRendererDiagnosticsAccess({
    resolveTarget: target,
    getAllowedOrigins: () => APP_ORIGINS,
    resolveProcessIdentity: (contents) => {
      const pid = contents.getOSProcessId();
      return { pid, creationTime: identities.get(pid) ?? 1_700_000_000_000 };
    },
    onRemoteExposure: (entry) => exposures.push(entry),
  });
  return { access, exposures };
};

describe('application main frame', () => {
  it('accepts only the top frame of an app document', () => {
    assert.equal(isApplicationMainFrame(mainFrame(), APP_ORIGINS), true);
    assert.equal(isApplicationMainFrame(mainFrame('http://127.0.0.1:51761'), APP_ORIGINS), true);
    assert.equal(isApplicationMainFrame(subFrame(), APP_ORIGINS), false);
    assert.equal(isApplicationMainFrame(mainFrame('https://remote.example'), APP_ORIGINS), false);
    assert.equal(isApplicationMainFrame(null, APP_ORIGINS), false);
  });

  it('refuses a frame that throws while reading its identity', () => {
    const disposed = { get parent() { throw new Error('Render frame was disposed'); } };
    assert.equal(isApplicationMainFrame(disposed, APP_ORIGINS), false);
  });
});

describe('renderer diagnostics capture access', () => {
  it('grants the local document and records its process identity', () => {
    const { access } = createAccess();
    const { window } = windowWith({ pid: 111 });
    const result = access.authorize(window, { senderFrame: mainFrame() });
    assert.equal(result.eligible, true);
    assert.equal(result.grant.pid, 111);
    assert.equal(result.grant.processCreationTime, 1_700_000_000_000);
    assert.equal(result.grant.webContentsId, 1);
    assert.equal(access.isGrantCurrent(window, result.grant), true);
  });

  it('refuses a remote direct target even in the packaged local shell', () => {
    const { access } = createAccess({ target: () => ({ kind: 'remote', transport: 'direct', apiBaseUrl: 'https://remote.example' }) });
    const { window } = windowWith();
    const result = access.authorize(window, { senderFrame: mainFrame() });
    assert.equal(result.eligible, false);
    assert.equal(result.reason, 'target-remote');
  });

  it('refuses relay and SSH targets', () => {
    for (const kind of ['relay', 'ssh']) {
      const { access } = createAccess({ target: () => ({ kind, transport: kind }) });
      const { window } = windowWith();
      const result = access.authorize(window, { senderFrame: mainFrame() });
      assert.equal(result.eligible, false);
      assert.equal(result.reason, `target-${kind}`);
    }
  });

  it('refuses an unknown target instead of trusting the page origin or a reported key', () => {
    const { access } = createAccess({ target: () => ({ kind: 'unknown' }) });
    const { window } = windowWith();
    const result = access.authorize(window, { senderFrame: mainFrame() });
    assert.equal(result.eligible, false);
    assert.equal(result.reason, 'target-unknown');
  });

  it('refuses a subframe and a remote document', () => {
    const { access } = createAccess();
    const { window } = windowWith();
    assert.equal(access.authorize(window, { senderFrame: subFrame() }).reason, 'not-application-main-frame');
    assert.equal(access.authorize(window, { senderFrame: mainFrame('https://remote.example') }).reason, 'not-application-main-frame');
  });

  it('blocks a local window whose renderer process already showed a remote target', () => {
    let target = { kind: 'remote', transport: 'direct' };
    const { access, exposures } = createAccess({ target: () => target });
    const { window } = windowWith({ pid: 222 });
    access.noteTarget(window, { kind: 'remote' });
    assert.equal(exposures.length, 1);
    target = { kind: 'local', apiBaseUrl: 'http://127.0.0.1:51761' };
    const blocked = access.authorize(window, { senderFrame: mainFrame() });
    assert.equal(blocked.eligible, false);
    assert.equal(blocked.reason, 'remote-exposed-process');

    // A new local renderer process may capture again, the old one may not.
    const { window: fresh } = windowWith({ id: 2, pid: 223 });
    assert.equal(access.authorize(fresh, { senderFrame: mainFrame() }).eligible, true);
    assert.equal(access.authorize(window, { senderFrame: mainFrame() }).eligible, false);
  });

  it('does not record a local document for a process that already showed a remote target', () => {
    let target = { kind: 'remote', transport: 'direct' };
    const { access } = createAccess({ target: () => target });
    const { window } = windowWith({ pid: 301 });
    access.noteTarget(window);
    target = { kind: 'local' };
    assert.equal(access.noteLocalDocument(window), null);
    assert.equal(access.currentGrant(window), null);
  });

  it('shares the remote exposure across windows and invalidates an existing grant', () => {
    let target = { kind: 'local', apiBaseUrl: 'http://127.0.0.1:51761' };
    const { access } = createAccess({ target: () => target });
    const first = windowWith({ id: 1, pid: 300 });
    const grant = access.authorize(first.window, { senderFrame: mainFrame() }).grant;
    assert.equal(access.isGrantCurrent(first.window, grant), true);

    const second = windowWith({ id: 2, pid: 300 });
    access.noteTarget(second.window, { kind: 'remote', transport: 'direct' });
    target = { kind: 'local', apiBaseUrl: 'http://127.0.0.1:51761' };
    assert.equal(access.currentGrant(first.window), null);
    assert.equal(access.isGrantCurrent(first.window, grant), false);
    assert.equal(access.authorize(second.window, { senderFrame: mainFrame() }).reason, 'remote-exposed-process');
  });

  it('invalidates a grant on revocation, navigation and in-flight cancellation', () => {
    const { access } = createAccess();
    const { window } = windowWith({ url: 'pialo-ui://app/index.html' });
    const first = access.authorize(window, { senderFrame: mainFrame() });
    assert.equal(access.isGrantCurrent(window, first.grant), true);

    access.invalidateInFlight(window, 'remote-switch');
    assert.equal(access.isGrantCurrent(window, first.grant), false);

    const second = access.authorize(window, { senderFrame: mainFrame() });
    window.webContents.getURL = () => 'pialo-ui://app/other.html';
    assert.equal(access.isGrantCurrent(window, second.grant), false);

    const third = access.authorize(window, { senderFrame: mainFrame() });
    access.revoke(window, 'navigation');
    assert.equal(access.isGrantCurrent(window, third.grant), false);
  });

  it('notifies listeners when a grant is revoked so in-flight work can stop', () => {
    const revoked = [];
    const access = createRendererDiagnosticsAccess({
      resolveTarget: () => ({ kind: 'local' }),
      getAllowedOrigins: () => APP_ORIGINS,
      resolveProcessIdentity: () => ({ pid: 1, creationTime: 1 }),
      onRevoke: (entry) => revoked.push(entry),
    });
    const { window } = windowWith();
    access.revoke(window, 'navigation');
    assert.deepEqual(revoked.map((entry) => entry.reason), ['navigation']);
  });

  it('records a local document from a heartbeat so metrics can see its renderer process', () => {
    const { access } = createAccess();
    const { window } = windowWith({ pid: 111 });
    assert.equal(access.noteLocalDocument(window).pid, 111);
    assert.equal(access.currentGrant(window).pid, 111);
  });

  it('exposes the current grant for metrics and the heartbeat while it remains valid', () => {
    const { access } = createAccess();
    const { window } = windowWith({ pid: 111 });
    assert.equal(access.currentGrant(window), null);
    const result = access.authorize(window, { senderFrame: mainFrame() });
    assert.equal(result.eligible, true);
    const current = access.currentGrant(window);
    assert.equal(current.pid, 111);
    assert.equal(current.generation, result.grant.generation);
    window.webContents.getURL = () => 'pialo-ui://app/other.html';
    assert.equal(access.currentGrant(window), null);
  });

  it('recognizes a local document by frame and target for non-capture reporting', () => {
    const { access } = createAccess();
    assert.equal(access.isLocalDocument({ frame: mainFrame(), target: { kind: 'local' } }), true);
    assert.equal(access.isLocalDocument({ frame: subFrame(), target: { kind: 'local' } }), false);
    assert.equal(access.isLocalDocument({ frame: mainFrame(), target: { kind: 'remote' } }), false);
  });

  it('allows device settings only from a local app document aimed at the local server', () => {
    const { access } = createAccess();
    assert.equal(access.canAccessSettings({ senderIsLocal: true, frame: mainFrame(), target: { kind: 'local' } }), true);
    assert.equal(access.canAccessSettings({ senderIsLocal: false, frame: mainFrame(), target: { kind: 'local' } }), false);
    assert.equal(access.canAccessSettings({ senderIsLocal: true, frame: subFrame(), target: { kind: 'local' } }), false);
    assert.equal(access.canAccessSettings({ senderIsLocal: true, frame: mainFrame('https://remote.example'), target: { kind: 'local' } }), false);
    assert.equal(access.canAccessSettings({ senderIsLocal: true, frame: mainFrame(), target: { kind: 'remote' } }), false);
    assert.equal(access.canAccessSettings({ senderIsLocal: true, frame: mainFrame(), target: { kind: 'relay' } }), false);
    assert.equal(access.canAccessSettings({ senderIsLocal: true, frame: mainFrame(), target: { kind: 'ssh' } }), false);
  });

  it('refuses a destroyed window and an unknown process identity', () => {
    const destroyed = windowWith({ destroyed: true });
    const { access } = createAccess();
    assert.equal(access.authorize(destroyed.window, { senderFrame: mainFrame() }).reason, 'window-gone');

    const withoutTime = createRendererDiagnosticsAccess({
      resolveTarget: () => ({ kind: 'local' }),
      getAllowedOrigins: () => APP_ORIGINS,
      resolveProcessIdentity: () => ({ pid: 1 }),
    });
    const { window } = windowWith();
    assert.equal(withoutTime.authorize(window, { senderFrame: mainFrame() }).reason, 'process-unknown');
  });
});
