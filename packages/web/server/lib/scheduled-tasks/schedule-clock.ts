import { CronExpressionParser } from 'cron-parser';
import { DateTime } from 'luxon';

import type { ScheduledTask, ScheduledTaskSchedule } from '../projects/contracts.js';

const SEARCH_DAYS = 8;

const parseTime = (value: string): { hour: number; minute: number } | null => {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (!match) return null;
  return { hour: Number(match[1]), minute: Number(match[2]) };
};

const localCandidate = (day: DateTime, time: string) => {
  const parsed = parseTime(time);
  if (!parsed) return null;
  let candidate = DateTime.fromObject({
    year: day.year,
    month: day.month,
    day: day.day,
    hour: parsed.hour,
    minute: parsed.minute,
  }, { zone: day.zoneName ?? 'UTC' });
  if (!candidate.isValid) return null;
  const offsets = candidate.getPossibleOffsets?.() ?? [];
  if (offsets.length > 1) {
    candidate = offsets.reduce((earliest, entry) => (
      entry.toMillis() < earliest.toMillis() ? entry : earliest
    ));
  }
  return candidate;
};

const nextDaily = (schedule: Extract<ScheduledTaskSchedule, { kind: 'daily' | 'weekly' }>, afterMs: number) => {
  const current = DateTime.fromMillis(afterMs, { zone: schedule.timezone });
  if (!current.isValid) return null;
  const weekdays = schedule.kind === 'weekly' ? new Set(schedule.weekdays) : null;
  for (let offset = 0; offset <= SEARCH_DAYS; offset += 1) {
    const day = current.startOf('day').plus({ days: offset });
    let earliest = Infinity;
    for (const time of schedule.times) {
      const candidate = localCandidate(day, time);
      if (!candidate) continue;
      if (weekdays && !weekdays.has(candidate.weekday % 7)) continue;
      const millis = candidate.toMillis();
      if (millis > afterMs) earliest = Math.min(earliest, millis);
    }
    if (earliest < Infinity) return earliest;
  }
  return null;
};

const nextOnce = (schedule: Extract<ScheduledTaskSchedule, { kind: 'once' }>, afterMs: number) => {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(schedule.date) ? schedule.date : '';
  if (!date) return null;
  const day = DateTime.fromISO(date, { zone: schedule.timezone }).startOf('day');
  if (!day.isValid) return null;
  const candidate = localCandidate(day, schedule.time);
  if (!candidate) return null;
  const millis = candidate.toMillis();
  return millis > afterMs ? millis : null;
};

export const computeNextRunAt = (schedule: ScheduledTaskSchedule, afterMs: number): number | null => {
  if (!Number.isFinite(afterMs)) return null;
  if (schedule.kind === 'daily' || schedule.kind === 'weekly') {
    return nextDaily(schedule, afterMs);
  }
  if (schedule.kind === 'once') {
    return nextOnce(schedule, afterMs);
  }
  try {
    const iterator = CronExpressionParser.parse(schedule.cron, {
      tz: schedule.timezone,
      currentDate: new Date(afterMs),
    });
    for (;;) {
      const next = iterator.next().getTime();
      const local = DateTime.fromMillis(next, { zone: schedule.timezone });
      if (!local.isValid) return null;
      const earliest = Math.min(...local.getPossibleOffsets().map((offset) => offset.toMillis()));
      if (earliest > afterMs && Number.isFinite(earliest)) return earliest;
    }
  } catch {
    return null;
  }
};

export const reconcileNextRunAt = (
  task: Pick<ScheduledTask, 'enabled' | 'schedule' | 'state'>,
  nowMs: number,
): number | undefined => {
  if (!task.enabled) return undefined;
  const scheduled = task.state.nextRunAt;
  if (task.schedule.kind !== 'once' && scheduled !== undefined && scheduled > nowMs) return scheduled;
  return computeNextRunAt(task.schedule, nowMs) ?? undefined;
};
