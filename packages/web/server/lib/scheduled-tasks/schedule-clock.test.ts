import { describe, expect, test } from 'vitest';

import type { ScheduledTask, ScheduledTaskSchedule } from '../projects/contracts.js';
import { computeNextRunAt, reconcileNextRunAt } from './schedule-clock.js';

const task = (schedule: ScheduledTaskSchedule, enabled = true, nextRunAt?: number): Pick<ScheduledTask, 'enabled' | 'schedule' | 'state'> => {
  const state: ScheduledTask['state'] = {
    createdAt: 0,
    updatedAt: 0,
    lastStatus: 'idle',
  };
  if (nextRunAt !== undefined) state.nextRunAt = nextRunAt;
  return { enabled, schedule, state };
};

describe('schedule clock', () => {
  test('finds the next daily local time in its zone', () => {
    const schedule: ScheduledTaskSchedule = {
      kind: 'daily',
      times: ['09:00', '17:30'],
      timezone: 'America/New_York',
    };
    const after = Date.UTC(2026, 0, 15, 15, 0);
    expect(computeNextRunAt(schedule, after)).toBe(Date.UTC(2026, 0, 15, 22, 30));
  });

  test('maps weekly weekdays from Sunday zero', () => {
    const schedule: ScheduledTaskSchedule = {
      kind: 'weekly',
      times: ['09:00'],
      weekdays: [0],
      timezone: 'UTC',
    };
    const after = Date.UTC(2026, 0, 13, 10, 0);
    expect(computeNextRunAt(schedule, after)).toBe(Date.UTC(2026, 0, 18, 9, 0));
  });

  test('moves a missing DST local time forward', () => {
    const schedule: ScheduledTaskSchedule = {
      kind: 'daily',
      times: ['02:30'],
      timezone: 'America/New_York',
    };
    const after = Date.UTC(2026, 2, 8, 5, 0);
    expect(computeNextRunAt(schedule, after)).toBe(Date.UTC(2026, 2, 8, 7, 30));
  });

  test('chooses the earliest instant when a shifted time crosses another daily time', () => {
    const schedule: ScheduledTaskSchedule = {
      kind: 'daily',
      times: ['02:30', '03:00'],
      timezone: 'America/New_York',
    };
    expect(computeNextRunAt(schedule, Date.UTC(2026, 2, 8, 5))).toBe(Date.UTC(2026, 2, 8, 7));
    expect(computeNextRunAt(schedule, Date.UTC(2026, 2, 8, 7))).toBe(Date.UTC(2026, 2, 8, 7, 30));
  });

  test('fires a repeated DST local time once, at the earlier occurrence', () => {
    const schedule: ScheduledTaskSchedule = {
      kind: 'daily',
      times: ['01:30'],
      timezone: 'America/New_York',
    };
    const after = Date.UTC(2026, 10, 1, 4, 0);
    expect(computeNextRunAt(schedule, after)).toBe(Date.UTC(2026, 10, 1, 5, 30));
  });

  test('does not replay missed daily windows after downtime', () => {
    const schedule: ScheduledTaskSchedule = {
      kind: 'daily',
      times: ['09:00'],
      timezone: 'America/New_York',
    };
    const after = Date.UTC(2026, 10, 2, 15, 0);
    expect(computeNextRunAt(schedule, after)).toBe(Date.UTC(2026, 10, 3, 14, 0));
  });

  test('skips the second cron occurrence when the host resumes during fall-back', () => {
    expect(computeNextRunAt({ kind: 'cron', cron: '30 1 * * *', timezone: 'America/New_York' },
      Date.UTC(2026, 10, 1, 6))).toBe(Date.UTC(2026, 10, 2, 6, 30));
  });

  test('computes cron and once schedules', () => {
    expect(computeNextRunAt({
      kind: 'cron',
      cron: '*/15 * * * *',
      timezone: 'UTC',
    }, Date.UTC(2026, 0, 1, 10, 1))).toBe(Date.UTC(2026, 0, 1, 10, 15));
    expect(computeNextRunAt({
      kind: 'once',
      date: '2026-01-02',
      time: '09:00',
      timezone: 'UTC',
    }, Date.UTC(2026, 0, 1, 10, 0))).toBe(Date.UTC(2026, 0, 2, 9, 0));
    expect(computeNextRunAt({
      kind: 'once',
      date: '2026-01-01',
      time: '09:00',
      timezone: 'UTC',
    }, Date.UTC(2026, 0, 1, 10, 0))).toBeNull();
  });

  test('keeps a future run, recomputes a stale one, and clears disabled tasks', () => {
    const schedule: ScheduledTaskSchedule = {
      kind: 'daily',
      times: ['09:00'],
      timezone: 'UTC',
    };
    const now = Date.UTC(2026, 0, 1, 10, 0);
    expect(reconcileNextRunAt(task(schedule, true, Date.UTC(2026, 0, 2, 9, 0)), now))
      .toBe(Date.UTC(2026, 0, 2, 9, 0));
    expect(reconcileNextRunAt(task(schedule, true, Date.UTC(2026, 0, 1, 9, 0)), now))
      .toBe(Date.UTC(2026, 0, 2, 9, 0));
    expect(reconcileNextRunAt(task(schedule, false), now)).toBeUndefined();
  });
});
