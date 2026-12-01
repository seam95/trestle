import { describe, expect, test } from 'bun:test';
import type { Session } from '@/lib/pi/model';
import type { WireSubagentSummary } from '@pialo/contracts';

import { buildSubagentList } from './subagentList';

const session = (overrides: Partial<Session> & Pick<Session, 'id'>): Session => ({
  projectID: 'project',
  directory: '/repo',
  title: overrides.id,
  cost: 0,
  tokens: { input: 0, output: 0 },
  time: { created: 1, updated: 1 },
  ...overrides,
});

const summary = (overrides: Partial<WireSubagentSummary> & Pick<WireSubagentSummary, 'childSessionId'>): WireSubagentSummary => ({
  role: 'explore',
  description: 'Explore',
  status: 'completed',
  startedAt: 10,
  ...overrides,
});

describe('buildSubagentList', () => {
  test('lists running and finished Pi records plus child sessions, and counts their cost', () => {
    const list = buildSubagentList({
      parentSessionId: 'parent',
      piSubagents: [
        summary({ childSessionId: 'running', status: 'running', startedAt: 30, cost: 0.5 }),
        summary({ childSessionId: 'finished', status: 'completed', startedAt: 20, cost: 0.25 }),
      ],
      childSessions: [
        session({ id: 'archived-child', parentID: 'parent', time: { created: 5, updated: 6, archived: 7 }, cost: 0.125 }),
        session({ id: 'other-project-child', parentID: 'someone-else' }),
        session({ id: 'live-child', parentID: 'parent' }),
      ],
    });

    expect(list.entries.map((entry) => entry.key)).toEqual([
      'pi:running',
      'pi:finished',
      'session:archived-child',
      'session:live-child',
    ]);
    expect(list.count).toBe(4);
    expect(list.finished).toBe(3);
    expect(list.cost).toBeCloseTo(0.875);
  });

  test('a subsession that the agent started with start_session stays out of the list', () => {
    const list = buildSubagentList({
      parentSessionId: 'parent',
      piSubagents: [summary({ childSessionId: 'child', status: 'completed' })],
      childSessions: [
        session({ id: 'subsession', parentID: 'parent', kind: 'subsession' }),
        session({ id: 'worker', parentID: 'parent' }),
      ],
    });

    expect(list.entries.map((entry) => entry.key)).toEqual(['pi:child', 'session:worker']);
    expect(list.count).toBe(2);
  });

  test('a converted record keeps one history row and its writable copy adds neither a row nor cost', () => {
    const list = buildSubagentList({
      parentSessionId: 'parent',
      piSubagents: [
        summary({ childSessionId: 'child', status: 'completed', cost: 0.2, promotedSessionId: 'converted' }),
      ],
      childSessions: [
        session({ id: 'converted', parentID: 'parent', time: { created: 5, updated: 6, archived: 7 }, cost: 0.9 }),
      ],
    });

    expect(list.entries).toHaveLength(1);
    expect(list.entries[0]?.kind).toBe('pi');
    expect(list.count).toBe(1);
    expect(list.cost).toBeCloseTo(0.2);
  });

  test('a running record sorts before finished work even when it started later', () => {
    const list = buildSubagentList({
      parentSessionId: 'parent',
      piSubagents: [
        summary({ childSessionId: 'finished', status: 'completed', startedAt: 100 }),
        summary({ childSessionId: 'running', status: 'queued', startedAt: 1 }),
      ],
    });

    expect(list.entries.map((entry) => entry.key)).toEqual(['pi:running', 'pi:finished']);
  });

  test('no parent session yields an empty list', () => {
    expect(buildSubagentList({ parentSessionId: null, piSubagents: [summary({ childSessionId: 'child' })] }))
      .toEqual({ entries: [], count: 0, finished: 0, cost: 0 });
  });
});
