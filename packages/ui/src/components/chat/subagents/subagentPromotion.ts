import React from 'react';
import type { SessionSummary } from '@pialo/contracts';

import { usePiSubagentSummary } from '@/hooks/usePiSubagents';
import { useI18n, type I18nKey } from '@/lib/i18n';
import { useBuiltinPluginsStore } from '@/stores/useBuiltinPluginsStore';
import { usePiSubagentsStore } from '@/stores/usePiSubagentsStore';
import { useSessionUIStore } from '@/sync/session-ui-store';

const FINISHED_STATUSES = new Set(['completed', 'failed', 'stopped', 'interrupted']);

export interface SubagentPromotionController {
  convert: () => void;
  openSession: (onOpened?: () => void) => void;
  convertible: boolean;
  pending: boolean;
  promotedSessionId: string | undefined;
  failure: string | null;
}

export function conversionFailureKeyOf(error: Error): I18nKey {
  const code = 'code' in error ? error.code : undefined;
  if (code === 'SESSION_CONFLICT') return 'subagents.record.convertFailed.conflict';
  if (code === 'INVALID_PARAMS') return 'subagents.record.convertFailed.unavailable';
  if (code === 'SESSION_NOT_FOUND') return 'subagents.record.convertFailed.missing';
  return 'subagents.record.convertFailed.unknown';
}

export function useSubagentPromotion(
  parentSessionId: string,
  childSessionId: string,
  directory: string | null,
): SubagentPromotionController {
  const { t } = useI18n();
  const promote = usePiSubagentsStore((state) => state.promote);
  const setCurrentSession = useSessionUIStore((state) => state.setCurrentSession);
  const summary = usePiSubagentSummary(parentSessionId, childSessionId);
  const [pending, setPending] = React.useState(false);
  const [failure, setFailure] = React.useState<string | null>(null);

  const subagentsEnabled = useBuiltinPluginsStore((state) => state.subagentsEnabled);
  const subsessionsEnabled = useBuiltinPluginsStore((state) => state.subsessionsEnabled);
  const promotedSessionId = summary?.promotedSessionId;
  const convertible = summary !== undefined
    && FINISHED_STATUSES.has(summary.status)
    && subagentsEnabled
    && subsessionsEnabled;

  const request = React.useCallback((onSession: (session: SessionSummary) => void) => {
    if (!directory || pending) return;
    setPending(true);
    setFailure(null);
    promote(parentSessionId, directory, childSessionId).then(
      (session) => {
        setPending(false);
        onSession(session);
      },
      (error) => {
        setFailure(t(conversionFailureKeyOf(error instanceof Error ? error : new Error(String(error)))));
        setPending(false);
      },
    );
  }, [childSessionId, directory, parentSessionId, pending, promote, t]);

  const convert = React.useCallback(() => {
    request((session) => {
      setCurrentSession(session.sessionId, session.directory);
    });
  }, [request, setCurrentSession]);

  const openSession = React.useCallback((onOpened?: () => void) => {
    request((session) => {
      setCurrentSession(session.sessionId, session.directory);
      onOpened?.();
    });
  }, [request, setCurrentSession]);

  return {
    convert,
    openSession,
    convertible,
    pending,
    promotedSessionId,
    failure,
  };
}
