import type { WireSubagentSummary } from '@pialo/contracts';

import { formatSessionActivityDuration } from '@/components/session/sessionActivityDurationFormat';
import { useDurationTickerNow } from '@/hooks/useDurationTicker';
import { useI18n } from '@/lib/i18n';

type DurationSummary = Pick<WireSubagentSummary, 'status' | 'startedAt' | 'endedAt' | 'durationMs'>;

export function isPiSubagentRunning(summary: Pick<WireSubagentSummary, 'status'>): boolean {
  return summary.status === 'running' || summary.status === 'queued';
}

export function usePiSubagentDurationLabel(summary: DurationSummary | null | undefined): string | null {
  const { t } = useI18n();
  const running = summary !== null && summary !== undefined && isPiSubagentRunning(summary);
  const now = useDurationTickerNow(running);
  if (!summary) return null;
  const durationMs = running
    ? Math.max(0, now - summary.startedAt)
    : summary.durationMs ?? (summary.endedAt !== undefined ? summary.endedAt - summary.startedAt : undefined);
  return durationMs === undefined ? null : formatSessionActivityDuration(durationMs, t);
}
