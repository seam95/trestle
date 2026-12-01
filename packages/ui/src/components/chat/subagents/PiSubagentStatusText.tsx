import React from 'react';
import type { WireSubagentSummary } from '@pialo/contracts';

import { useI18n } from '@/lib/i18n';
import { useConfigStore } from '@/stores/useConfigStore';

import { subagentModelLabel, subagentStatusLabelKey } from './panel';
import { usePiSubagentDurationLabel } from './subagentDuration';

export const PiSubagentStatusText: React.FC<{ summary: WireSubagentSummary }> = ({ summary }) => {
  const { t } = useI18n();
  const providers = useConfigStore((state) => state.providers);
  const duration = usePiSubagentDurationLabel(summary);
  return <>{[t(subagentStatusLabelKey(summary.status)), duration, subagentModelLabel(summary, providers)].filter(Boolean).join(' · ')}</>;
};
