import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { AgentSettlement, SessionStateRecord } from '@pialo/contracts';

import { createSessionStateStore, deriveSessionState } from './session-state.js';

let dataDir = '';

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-pi-state-'));
});

afterEach(() => {
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const base = {
  isStreaming: false,
  pendingMessageCount: 0,
  runId: 'run-1',
  cancelled: false,
  handledCompletionId: undefined,
};

describe('deriveSessionState', () => {
  test('a streaming session is running without a completion', () => {
    expect(
      deriveSessionState({ ...base, isStreaming: true, lastSettlement: null }),
    ).toEqual({
      execution: 'running',
      runId: 'run-1',
      needsInput: null,
      completion: null,
      completionUnread: false,
      queuedCount: 0,
      backgroundWork: false,
    });
  });

  test('a settled run reports a completion and unread state', () => {
    const state = deriveSessionState({ ...base, lastSettlement: { stopReason: 'stop' } });
    expect(state.completion).toEqual({ completionId: 'completion:run-1', outcome: 'succeeded' });
    expect(state.completionUnread).toBe(true);
  });

  test('a handled completion is read', () => {
    const state = deriveSessionState({
      ...base,
      lastSettlement: { stopReason: 'stop' },
      handledCompletionId: 'completion:run-1',
    });
    expect(state.completionUnread).toBe(false);
  });

  test('outcomes map from the terminal stop reason', () => {
    const outcome = (settlement: AgentSettlement) =>
      deriveSessionState({ ...base, lastSettlement: settlement }).completion;
    expect(outcome({ stopReason: 'error' })).toMatchObject({ outcome: 'failed', failure: 'error' });
    expect(outcome({ stopReason: 'length' })).toMatchObject({ outcome: 'failed', failure: 'length' });
    expect(outcome({ stopReason: 'aborted' })).toMatchObject({ outcome: 'interrupted' });
    expect(outcome({ stopReason: 'pending' })).toMatchObject({ outcome: 'interrupted' });
    expect(outcome({ stopReason: 'deferred' })).toMatchObject({ outcome: 'interrupted' });
  });

  test('a cancelled run is never unread', () => {
    const state = deriveSessionState({
      ...base,
      cancelled: true,
      lastSettlement: { stopReason: 'stop' },
    });
    expect(state.completion).toMatchObject({ outcome: 'cancelled' });
    expect(state.completionUnread).toBe(false);
  });
});

describe('session state store', () => {
  test('persists records and receipts and reloads them', () => {
    const published: SessionStateRecord[] = [];
    const store = createSessionStateStore({ dataDir, publish: (record) => published.push(record) });
    store.initialize();
    const state = deriveSessionState({ ...base, lastSettlement: { stopReason: 'stop' } });
    store.record('session-1', '/project', state, 'project-1');
    expect(published).toHaveLength(1);
    expect(store.get('session-1')).toMatchObject({
      sessionId: 'session-1',
      directory: '/project',
      projectId: 'project-1',
    });
    const acknowledged = store.acknowledge('session-1', 'completion:run-1');
    expect(acknowledged?.state.completionUnread).toBe(false);
    expect(store.handledCompletionId('session-1')).toBe('completion:run-1');

    const reloaded = createSessionStateStore({ dataDir });
    reloaded.initialize();
    expect(reloaded.get('session-1')?.state.completionUnread).toBe(false);
    expect(reloaded.handledCompletionId('session-1')).toBe('completion:run-1');
  });

  test('publishes one start per live run and clears it on settlement or restart', () => {
    const published: SessionStateRecord[] = [];
    const store = createSessionStateStore({ dataDir, publish: (record) => published.push(record) });
    const running = deriveSessionState({ ...base, isStreaming: true, lastSettlement: null });
    const idle = deriveSessionState({ ...base, lastSettlement: { stopReason: 'stop' } });
    const now = vi.spyOn(Date, 'now');
    try {
      now.mockReturnValue(1_000);
      store.record('session-1', '/project', { ...running, runId: null });
      expect(published.at(-1)).toMatchObject({ turnStartedAt: 1_000 });
      now.mockReturnValue(3_000);
      store.record('session-1', '/project', running);
      expect(store.list()).toMatchObject([{ turnStartedAt: 1_000, lastActivityAt: 3_000 }]);

      store.record('session-1', '/project', { ...idle, backgroundWork: true });
      expect(store.get('session-1')).toMatchObject({ turnStartedAt: 1_000 });
      store.record('session-1', '/project', idle);
      expect(store.get('session-1')).not.toHaveProperty('turnStartedAt');
      now.mockReturnValue(4_000);
      store.record('session-1', '/project', running);
      expect(published.at(-1)).toMatchObject({ turnStartedAt: 4_000 });

      const restarted = createSessionStateStore({ dataDir });
      restarted.initialize();
      expect(restarted.get('session-1')?.state.execution).toBe('idle');
      expect(restarted.get('session-1')).not.toHaveProperty('turnStartedAt');
    } finally {
      now.mockRestore();
    }
  });

  test('a restart clears a stale background flag and keeps a settled completion', () => {
    const running: SessionStateRecord = {
      sessionId: 'running',
      directory: '/project',
      lastActivityAt: 1,
      state: {
        execution: 'running', runId: 'run-1', needsInput: null, completion: null,
        completionUnread: false, queuedCount: 0, backgroundWork: true,
      },
    };
    const idle: SessionStateRecord = {
      sessionId: 'idle',
      directory: '/project',
      lastActivityAt: 2,
      state: {
        execution: 'idle',
        runId: 'run-2',
        needsInput: null,
        completion: { completionId: 'completion:run-2', outcome: 'succeeded' },
        completionUnread: true,
        queuedCount: 0,
        backgroundWork: true,
      },
    };
    fs.writeFileSync(path.join(dataDir, 'session-lifecycle.json'), JSON.stringify({ version: 1, records: [running, idle] }));
    fs.writeFileSync(path.join(dataDir, 'session-receipts.json'), JSON.stringify({ version: 1, receipts: { idle: 'completion:run-0' } }));

    const store = createSessionStateStore({ dataDir });
    store.initialize();
    expect(store.get('running')?.state).toMatchObject({ execution: 'idle', backgroundWork: false });
    expect(store.get('idle')?.state).toMatchObject({
      backgroundWork: false,
      completionUnread: true,
      completion: { completionId: 'completion:run-2', outcome: 'succeeded' },
    });
    expect(store.handledCompletionId('idle')).toBe('completion:run-0');

    const reopened = createSessionStateStore({ dataDir });
    reopened.initialize();
    expect(reopened.get('running')?.state.backgroundWork).toBe(false);
    expect(reopened.get('idle')?.state.backgroundWork).toBe(false);

    const state = deriveSessionState({ ...base, lastSettlement: null });
    reopened.record('idle', '/project', { ...state, backgroundWork: true });
    expect(reopened.get('idle')?.state.backgroundWork).toBe(true);
  });

  test('filters by directory and removes one session', () => {
    const store = createSessionStateStore({ dataDir });
    store.initialize();
    const state = deriveSessionState({ ...base, lastSettlement: null });
    store.record('a', '/one', state);
    store.record('b', '/two', state);
    expect(store.list('/one').map((record) => record.sessionId)).toEqual(['a']);
    store.remove('a');
    expect(store.list()).toHaveLength(1);
    expect(store.acknowledge('missing', 'x')).toBeUndefined();
  });

  test('a corrupt file starts from an empty record set', () => {
    fs.writeFileSync(path.join(dataDir, 'session-lifecycle.json'), '{ nope');
    const store = createSessionStateStore({ dataDir });
    store.initialize();
    expect(store.list()).toEqual([]);
  });
});
