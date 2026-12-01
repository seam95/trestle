import React from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { formatCost } from '@/components/chat/work-status/subagentCost';
import { useEffectiveDirectory } from '@/hooks/useEffectiveDirectory';
import { usePiSubagents } from '@/hooks/usePiSubagents';
import { usePiSubagentTranscript } from '@/hooks/usePiSubagentTranscript';
import { useI18n } from '@/lib/i18n';
import { usePiSubagentsStore } from '@/stores/usePiSubagentsStore';

import { PiSubagentStatusText } from './PiSubagentStatusText';
import { PromotionFailure, SubagentPromotionButton } from './SubagentPromotionButton';
import { useSubagentPromotion } from './subagentPromotion';
import { PiSubagentTranscriptView } from './PiSubagentTranscriptView';
import { useSubagentFocusWindow } from '@/hooks/useSubagentFocusWindow';

const ActivePiSubagentTranscriptDialog: React.FC<{
  sessionId: string;
  childSessionId: string;
  onClose: () => void;
}> = ({ sessionId, childSessionId, onClose }) => {
  const { t } = useI18n();
  const directory = useEffectiveDirectory();
  const { subagents, resources, stop, transcript } = usePiSubagents(sessionId);
  const promotion = useSubagentPromotion(sessionId, childSessionId, directory ?? null);
  const subagent = subagents.find((item) => item.childSessionId === childSessionId);
  const focus = useSubagentFocusWindow(sessionId, directory ?? null, childSessionId);
  const messages = usePiSubagentTranscript({
    childSessionId,
    open: true,
    status: subagent?.status ?? 'completed',
    endedAt: subagent?.endedAt,
    refreshSignal: resources,
    loadTranscript: transcript,
  });

  const canStop = subagent?.status === 'running' || subagent?.status === 'queued';
  const detailHasTarget = Boolean(focus.request && messages?.some((message) => message.entryId === focus.request?.entryId));
  const drawnMessages = focus.request && !detailHasTarget ? focus.target?.messages ?? messages : messages;

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="flex max-h-[82dvh] max-w-2xl flex-col gap-3 overflow-hidden">
        <DialogHeader className="shrink-0 pe-6">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <DialogTitle className="truncate">
                {subagent?.description || t('chat.workStatus.subagent.untitled')}
              </DialogTitle>
              {subagent ? (
                <DialogDescription className="mt-0.5">
                  {subagent.role} · <PiSubagentStatusText summary={subagent} />
                  {subagent.tokens !== undefined && subagent.tokens > 0 ? ` · ${subagent.tokens} tokens` : ''}
                  {subagent.cost !== undefined && subagent.cost > 0 ? ` · ${formatCost(subagent.cost)}` : ''}
                </DialogDescription>
              ) : null}
            </div>
            {canStop ? (
              <Button size="xs" variant="ghost" onClick={() => void stop(childSessionId, subagent?.executionId)}>
                {t('chat.toolPart.background.stopLabel')}
              </Button>
            ) : (
              <SubagentPromotionButton
                promotion={{ ...promotion, openSession: () => promotion.openSession(onClose) }}
              />
            )}
          </div>
          {subagent?.error ? (
            <p className="typography-micro text-[var(--status-error)]">{subagent.error}</p>
          ) : null}
          <PromotionFailure failure={promotion.failure} />
          {focus.error ? (
            <div className="mt-1 flex items-center gap-2">
              <span className="min-w-0 flex-1 typography-micro text-muted-foreground">{t('search.omni.status.targetUnavailable')}</span>
              <Button size="xs" variant="ghost" onClick={focus.retry}>
                {t('chat.container.sessionLoadError.retry')}
              </Button>
            </div>
          ) : null}
        </DialogHeader>
        <ScrollableOverlay outerClassName="min-h-0 flex-1" className="pe-1" disableHorizontal>
          <PiSubagentTranscriptView
            messages={drawnMessages}
            childSessionId={childSessionId}
            status={subagent?.status}
            directory={directory}
          />
        </ScrollableOverlay>
      </DialogContent>
    </Dialog>
  );
};

export const PiSubagentTranscriptDialog: React.FC = () => {
  const modalTarget = usePiSubagentsStore((state) => state.modalTarget);
  const closeModal = usePiSubagentsStore((state) => state.closeModal);

  if (!modalTarget) return null;

  return (
    <ActivePiSubagentTranscriptDialog
      key={modalTarget.childSessionId}
      sessionId={modalTarget.sessionId}
      childSessionId={modalTarget.childSessionId}
      onClose={closeModal}
    />
  );
};
