import React from 'react';
import type { TranscriptMessage, WireSubagentSummary } from '@pialo/contracts';

import { formatCost } from '@/components/chat/work-status/subagentCost';
import { formatTelemetryTokens } from '@/components/chat/work-status/telemetry';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui';
import { usePiSubagents } from '@/hooks/usePiSubagents';
import { usePiSubagentTranscriptResult } from '@/hooks/usePiSubagentTranscript';
import { useSubagentFocusWindow } from '@/hooks/useSubagentFocusWindow';
import { useI18n } from '@/lib/i18n';
import { ChatView } from '@/components/views/ChatView';

import { projectSubagentTranscript } from './piSubagentTranscriptModel';
import { PiSubagentStatusText } from './PiSubagentStatusText';
import { PromotionFailure, SubagentPromotionButton } from './SubagentPromotionButton';
import { type SubagentPromotionController, useSubagentPromotion } from './subagentPromotion';

export interface PiSubagentChatPaneBodyProps {
  summary: WireSubagentSummary | null;
  fallbackSummary: WireSubagentSummary | null;
  messages: TranscriptMessage[] | null | undefined;
  state: 'loading' | 'ready' | 'error';
  onRetry: () => void;
  focusEntryId?: string | null;
  focusQuery?: string | null;
  focusError?: boolean;
  onRetryFocus?: () => void;
  parentSessionId: string;
  childSessionId: string;
  directory: string | null;
  onStop: () => void;
  promotion: SubagentPromotionController;
}

export const PiSubagentChatPaneBody: React.FC<PiSubagentChatPaneBodyProps> = ({
  summary,
  fallbackSummary,
  messages,
  state,
  onRetry,
  focusEntryId = null,
  focusQuery = null,
  focusError = false,
  onRetryFocus,
  parentSessionId,
  childSessionId,
  directory,
  onStop,
  promotion,
}) => {
  const { t } = useI18n();
  const effectiveSummary = summary ?? fallbackSummary;
  const canStop = effectiveSummary?.status === 'running' || effectiveSummary?.status === 'queued';
  const interruptedLabel = t('chat.toolPart.background.stoppedLabel');
  const projected = React.useMemo(
    () => (messages ? projectSubagentTranscript(messages, childSessionId, effectiveSummary?.status, interruptedLabel) : []),
    [childSessionId, effectiveSummary?.status, interruptedLabel, messages],
  );
  const transcript = React.useMemo(() => ({
    sessionKey: `${parentSessionId}:${childSessionId}`,
    sessionId: childSessionId,
    messages: projected,
    state,
    sessionIsWorking: canStop,
    directory,
    onRetry,
    focusEntryId,
    focusQuery,
  }), [canStop, childSessionId, directory, focusEntryId, focusQuery, onRetry, parentSessionId, projected, state]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      {effectiveSummary ? (
        <div className="shrink-0 border-b border-edge-muted px-3 py-2">
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <p className="truncate typography-ui-label text-foreground" dir="auto">
                {effectiveSummary.name ? `${effectiveSummary.name} · ${effectiveSummary.role}` : effectiveSummary.role}
              </p>
              {effectiveSummary.worktree ? (
                <p className="mt-0.5 truncate typography-micro text-muted-foreground" dir="auto">
                  {effectiveSummary.worktree.branch ?? effectiveSummary.worktree.path}
                </p>
              ) : null}
              <p className="mt-0.5 truncate typography-micro text-muted-foreground" dir="auto">
                <PiSubagentStatusText summary={effectiveSummary} />
                {effectiveSummary.tokens !== undefined && effectiveSummary.tokens > 0
                  ? ` · ${formatTelemetryTokens(effectiveSummary.tokens)} tokens`
                  : ''}
                {effectiveSummary.cost !== undefined && effectiveSummary.cost > 0
                  ? ` · ${formatCost(effectiveSummary.cost)}`
                  : ''}
              </p>
              {effectiveSummary.error ? (
                <p className="typography-micro text-[var(--status-error)]" dir="auto">{effectiveSummary.error}</p>
              ) : null}
              <PromotionFailure failure={promotion.failure} />
            </div>
            {canStop ? (
              <Button size="xs" variant="ghost" className="shrink-0" onClick={onStop}>
                {t('chat.toolPart.background.stopLabel')}
              </Button>
            ) : (
              <SubagentPromotionButton promotion={promotion} />
            )}
          </div>
        </div>
      ) : null}
      {focusError ? (
        <div className="flex shrink-0 items-center gap-2 border-b border-edge-muted px-3 py-1.5">
          <span className="min-w-0 flex-1 typography-micro text-muted-foreground">
            {t('search.omni.status.targetUnavailable')}
          </span>
          {onRetryFocus ? (
            <Button size="xs" variant="ghost" onClick={onRetryFocus}>
              {t('chat.container.sessionLoadError.retry')}
            </Button>
          ) : null}
        </div>
      ) : null}
      <div className="min-h-0 flex-1">
        <ChatView externalTranscript={transcript} active />
      </div>
    </div>
  );
};

export interface PiSubagentChatPaneProps {
  parentSessionId: string;
  childSessionId: string;
  directory: string | null;
}

export const PiSubagentChatPane: React.FC<PiSubagentChatPaneProps> = ({ parentSessionId, childSessionId, directory }) => {
  const { t } = useI18n();
  const { subagents, resources, stop, transcript } = usePiSubagents(parentSessionId);
  const promotion = useSubagentPromotion(parentSessionId, childSessionId, directory);
  const liveSubagent = subagents.find((item) => item.childSessionId === childSessionId);
  const focus = useSubagentFocusWindow(parentSessionId, directory, childSessionId);
  const { messages, summary, state, retry } = usePiSubagentTranscriptResult({
    childSessionId,
    open: true,
    status: liveSubagent?.status ?? 'completed',
    endedAt: liveSubagent?.endedAt,
    refreshSignal: resources,
    loadTranscript: transcript,
  });

  const detailHasTarget = Boolean(focus.request && messages?.some((message) => (
    message.entryId === focus.request?.entryId
  )));
  const focusMessages = focus.request && !detailHasTarget ? focus.target?.messages ?? null : null;
  const drawnMessages = focusMessages ?? messages;
  const drawnState = focus.request && !detailHasTarget && !focus.target && !focus.error ? 'loading' : state;

  return (
    <PiSubagentChatPaneBody
      summary={liveSubagent ?? null}
      fallbackSummary={summary}
      messages={drawnMessages}
      state={drawnState}
      onRetry={retry}
      focusEntryId={focus.request?.entryId ?? null}
      focusQuery={focus.request?.query || null}
      focusError={focus.error}
      onRetryFocus={focus.retry}
      parentSessionId={parentSessionId}
      childSessionId={childSessionId}
      directory={directory}
      promotion={promotion}
      onStop={() => {
        void stop(childSessionId, liveSubagent?.executionId).catch(() => toast.error(t('chat.toolPart.subagent.stopFailed')));
      }}
    />
  );
};
