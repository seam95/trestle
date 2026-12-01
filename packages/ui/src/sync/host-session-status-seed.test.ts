import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { piClient } from '@/lib/pi/client';
import type { Session } from '@/lib/pi/model';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import {
  applyGlobalSessionStatusEvent,
  replaceGlobalSessionStatusById,
  setSessionParentResolver,
  useGlobalSessionStatusStore,
} from './global-session-status';
import {
  HOST_STATUS_SEED_MAX_AGE_MS,
  buildHostStatusSeedEvents,
  buildHostTurnStarts,
  seedGlobalSessionStatusFromHost,
} from './host-session-status-seed';
import { resetSessionOrdering } from './session-ordering';
import { resetSessionActivityTiming, useSessionActivityTimingStore } from './session-activity-timing';
import { applyGlobalBlockingRequestEvents, resetGlobalBlockingRequests, useGlobalBlockingRequestsStore } from './global-blocking-requests';

const NOW = 1_700_000_000_000;

const session = (id: string, directory: string): Session => ({
  id, directory, projectID: 'project', title: id,
  time: { created: 1, updated: 1 }, cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
});

describe('buildHostStatusSeedEvents', () => {
  test('adds busy and retry entries as busy, grouped by resolved directory', () => {
    const events = buildHostStatusSeedEvents({
      serverTime: NOW,
      sessions: {
        a: { status: 'busy', lastUpdateAt: NOW - 1_000 },
        b: { status: 'retry', lastUpdateAt: NOW - 1_000 },
        c: { status: 'idle', lastUpdateAt: NOW },
      },
    }, {
      isKnown: () => false,
      resolveDirectory: (id) => (id === 'a' ? '/repo' : id === 'b' ? '/other' : null),
    });

    expect([...events.keys()]).toEqual(['/repo', '/other']);
    expect(events.get('/repo')).toEqual([{
      type: 'session.status',
      properties: { sessionID: 'a', status: { type: 'busy' } },
    }]);
    expect(events.get('/other')?.[0]?.properties).toEqual({ sessionID: 'b', status: { type: 'busy' } });
  });

  test('skips sessions the client already observed, stale entries, and unresolved directories', () => {
    const events = buildHostStatusSeedEvents({
      serverTime: NOW,
      sessions: {
        known: { status: 'busy', lastUpdateAt: NOW },
        stale: { status: 'busy', lastUpdateAt: NOW - HOST_STATUS_SEED_MAX_AGE_MS - 1 },
        fresh: { status: 'busy', lastUpdateAt: NOW - HOST_STATUS_SEED_MAX_AGE_MS },
        unplaced: { status: 'busy', lastUpdateAt: NOW },
      },
    }, {
      isKnown: (id) => id === 'known',
      resolveDirectory: (id) => (id === 'unplaced' ? null : '/repo'),
    });

    expect([...events.keys()]).toEqual(['/repo']);
    expect(events.get('/repo')).toEqual([{
      type: 'session.status',
      properties: { sessionID: 'fresh', status: { type: 'busy' } },
    }]);
  });
});

describe('buildHostTurnStarts', () => {
  test('moves each start onto this device\'s clock and leaves out what does not apply here', () => {
    const before = Date.now();
    const starts = buildHostTurnStarts({
      serverTime: NOW,
      sessions: {
        running: { status: 'busy', lastUpdateAt: NOW, turnStartedAt: NOW - 20 * 60_000 },
        held: { status: 'idle', lastUpdateAt: NOW, turnStartedAt: NOW - 5 * 60_000 },
        'running-again-here': { status: 'idle', lastUpdateAt: NOW, turnStartedAt: NOW - 5 * 60_000 },
        unknown: { status: 'busy', lastUpdateAt: NOW },
      },
    }, (sessionId) => sessionId === 'held');

    expect([...starts.keys()]).toEqual(['running', 'held']);
    const running = starts.get('running');
    expect(running?.source).toBe('host');
    expect(running?.at).toBeGreaterThanOrEqual(before - 20 * 60_000);
    expect(running?.at).toBeLessThanOrEqual(Date.now() - 20 * 60_000);
  });
});

describe('seedGlobalSessionStatusFromHost', () => {
  let originalGetSnapshot: typeof piClient.getHostSessionStatusSnapshot;
  let snapshot: Awaited<ReturnType<typeof piClient.getHostSessionStatusSnapshot>>;
  let requests = 0;

  beforeEach(() => {
    resetGlobalBlockingRequests();
    replaceGlobalSessionStatusById(new Map());
    resetSessionOrdering();
    resetSessionActivityTiming();
    requests = 0;
    originalGetSnapshot = piClient.getHostSessionStatusSnapshot;
    piClient.getHostSessionStatusSnapshot = async () => {
      requests += 1;
      return snapshot;
    };
    useGlobalSessionsStore.getState().applySnapshot([
      session('busy-elsewhere', '/unopened'),
      session('settled-here', '/repo'),
    ], [], 'ready');
  });

  afterEach(() => {
    resetGlobalBlockingRequests();
    piClient.getHostSessionStatusSnapshot = originalGetSnapshot;
    replaceGlobalSessionStatusById(new Map());
    useGlobalSessionsStore.getState().resetForRuntimeSwitch();
  });

  test('seeds an unopened directory session and never overrides a live observation', async () => {
    // A live idle arrived for this session before the host answered: the host
    // still lists it busy (its map lags), and the seed must not resurrect it.
    applyGlobalSessionStatusEvent('/repo', { type: 'session.idle', properties: { sessionID: 'settled-here' } });
    snapshot = {
      serverTime: NOW,
      sessions: {
        'busy-elsewhere': { status: 'busy', lastUpdateAt: NOW },
        'settled-here': { status: 'busy', lastUpdateAt: NOW },
      },
    };

    await seedGlobalSessionStatusFromHost();

    const state = useGlobalSessionStatusStore.getState();
    expect(state.statusById.get('busy-elsewhere')).toEqual({ status: { type: 'busy' }, directory: '/unopened' });
    expect(state.statusById.has('settled-here')).toBe(false);
    expect([...state.activeSessionIds]).toEqual(['busy-elsewhere']);
  });

  // Regression (#5259): the phone counts a turn from when it began on the host.
  test('a session it seeds busy counts from the host\'s turn start', async () => {
    snapshot = {
      serverTime: NOW,
      sessions: { 'busy-elsewhere': { status: 'busy', lastUpdateAt: NOW, turnStartedAt: NOW - 20 * 60_000 } },
    };

    const before = Date.now();
    await seedGlobalSessionStatusFromHost();

    const start = useSessionActivityTimingStore.getState().startedAt.get('busy-elsewhere');
    expect(start).toBeGreaterThanOrEqual(before - 20 * 60_000);
    expect(start).toBeLessThanOrEqual(Date.now() - 20 * 60_000);
  });

  test('a parent idling while its subagent runs counts from the parent\'s turn start', async () => {
    setSessionParentResolver((sessionId) => (sessionId === 'busy-elsewhere' ? 'settled-here' : undefined));
    snapshot = {
      serverTime: NOW,
      sessions: {
        'busy-elsewhere': { status: 'busy', lastUpdateAt: NOW, turnStartedAt: NOW - 3 * 60_000 },
        'settled-here': { status: 'idle', lastUpdateAt: NOW, turnStartedAt: NOW - 20 * 60_000 },
      },
    };

    try {
      const before = Date.now();
      await seedGlobalSessionStatusFromHost();
      const start = useSessionActivityTimingStore.getState().startedAt.get('settled-here');
      expect(start).toBeGreaterThanOrEqual(before - 20 * 60_000);
      expect(start).toBeLessThanOrEqual(Date.now() - 20 * 60_000);
    } finally {
      setSessionParentResolver(() => undefined);
    }
  });

  test('a failed fetch and an absent entry leave existing activity untouched', async () => {
    applyGlobalSessionStatusEvent('/repo', { type: 'session.status', properties: { sessionID: 'settled-here', status: { type: 'busy' } } });
    snapshot = null;
    await seedGlobalSessionStatusFromHost();
    expect(useGlobalSessionStatusStore.getState().statusById.has('settled-here')).toBe(true);

    snapshot = { serverTime: NOW, sessions: {} };
    await seedGlobalSessionStatusFromHost();
    expect(useGlobalSessionStatusStore.getState().statusById.has('settled-here')).toBe(true);
  });

  test('coalesces overlapping calls into one request', async () => {
    snapshot = { serverTime: NOW, sessions: {} };
    await Promise.all([seedGlobalSessionStatusFromHost(), seedGlobalSessionStatusFromHost()]);
    expect(requests).toBe(1);
    await seedGlobalSessionStatusFromHost();
    expect(requests).toBe(2);
  });

  test('a complete empty host snapshot preserves live forms and permissions', async () => {
    applyGlobalBlockingRequestEvents('/repo', [
      { type: 'permission.asked', properties: { id: 'permission', sessionID: 'settled-here', action: 'bash', resources: [] } },
      { type: 'form.created', properties: { form: { id: 'form', sessionID: 'settled-here', title: 'Answer', fields: [{ key: 'answer', type: 'boolean' }] } } },
    ]);
    snapshot = { serverTime: NOW, sessions: {}, pending: {} };
    await seedGlobalSessionStatusFromHost();

    const entry = useGlobalBlockingRequestsStore.getState().bySession.get('settled-here');
    expect(entry?.permissions.map(request => request.id)).toEqual(['permission']);
    expect(entry?.forms.map(request => request.id)).toEqual(['form']);
  });
});
