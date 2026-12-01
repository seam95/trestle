import React from 'react';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/icon/Icon';
import { useI18n } from '@/lib/i18n';
import { usePendingSubsessionTask } from './usePendingSubsessionTask';

export interface SubsessionPendingTaskBannerViewProps {
  task: string | null;
  briefOwed?: boolean;
  sending: boolean;
  error: string | null;
  onSend: () => Promise<void> | void;
}

export const SubsessionPendingTaskBannerView: React.FC<SubsessionPendingTaskBannerViewProps> = ({
  task,
  briefOwed = false,
  sending,
  error,
  onSend,
}) => {
  const { t } = useI18n();
  if (!task && briefOwed) {
    return (
      <div
        role="status"
        className="mx-3 mt-2 flex items-start gap-2 rounded-xl bg-[var(--status-info-background)] px-3 py-2 text-[var(--status-info)]"
      >
        <Icon name="time" className="mt-0.5 size-4 shrink-0" />
        <div className="min-w-0 flex-1 space-y-1">
          <p className="typography-ui-label font-medium">{t('chat.subsession.briefOwed.title')}</p>
          <p className="typography-meta text-muted-foreground">{t('chat.subsession.briefOwed.description')}</p>
        </div>
      </div>
    );
  }
  if (!task) return null;
  return (
    <div
      role="status"
      className="mx-3 mt-2 flex flex-wrap items-start gap-2 rounded-xl bg-[var(--status-warning-background)] px-3 py-2 text-[var(--status-warning-text)]"
    >
      <Icon name="send-plane" className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1 space-y-1">
        <p className="typography-ui-label font-medium">{t('chat.subsession.pendingTask.title')}</p>
        <p className="typography-meta">{t('chat.subsession.pendingTask.description')}</p>
        <p className="line-clamp-3 whitespace-pre-wrap break-words rounded-md bg-background/60 px-2 py-1 typography-micro text-foreground">
          {task}
        </p>
        {error ? <p className="typography-meta text-[var(--status-error)]">{error}</p> : null}
      </div>
      <Button
        size="sm"
        disabled={sending}
        onClick={() => void onSend()}
      >
        {sending ? t('chat.subsession.pendingTask.sending') : t('chat.subsession.pendingTask.send')}
      </Button>
    </div>
  );
};

export interface SubsessionPendingTaskBannerProps {
  sessionId: string | null;
  directory: string | undefined;
  messageCount: number;
  sessionIsWorking: boolean;
  promptReadOnly: boolean;
}

export const SubsessionPendingTaskBanner: React.FC<SubsessionPendingTaskBannerProps> = (props) => {
  const { task, briefOwed, sending, error, send } = usePendingSubsessionTask(props);
  return <SubsessionPendingTaskBannerView task={task} briefOwed={briefOwed} sending={sending} error={error} onSend={send} />;
};
