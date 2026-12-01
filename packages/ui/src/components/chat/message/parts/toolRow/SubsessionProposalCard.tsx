import React from 'react';
import { z } from 'zod';

import { Button } from '@/components/ui/button';
import { Icon } from '@/components/icon/Icon';
import { useI18n } from '@/lib/i18n';
import { useSubsessionProposalCard } from '@/hooks/useSubsessionProposalCard';
import type { ToolPartProps } from './types';

const proposalInputSchema = z.object({ title: z.string().optional() }).passthrough();

export interface SubsessionProposalCardProps extends ToolPartProps {
  proposalId: string;
}

export const SubsessionProposalCard: React.FC<SubsessionProposalCardProps> = ({ part, proposalId }) => {
  const { t } = useI18n();
  const fallbackTitle = proposalInputSchema.parse(part.state.input ?? {}).title?.trim() ?? '';
  const { title, prompt, status, busy, failed, start, dismiss } = useSubsessionProposalCard({
    sessionID: part.sessionID,
    proposalId,
    fallbackTitle,
  });

  return (
    <div className="tr-tile mx-3 my-2 flex flex-col gap-3 rounded-xl px-3.5 py-3" role="group" aria-label={t('chat.subsession.proposal.aria')}>
      <div className="flex items-start gap-2">
        <Icon name="booklet" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1 space-y-1">
          <p className="typography-ui-label font-medium text-foreground">
            {status === 'pending' ? t('chat.subsession.proposal.title') : title || t('chat.subsession.proposal.title')}
          </p>
          {title && status === 'pending' ? <p className="typography-meta font-medium text-foreground">{title}</p> : null}
          {prompt ? <p className="line-clamp-3 whitespace-pre-wrap break-words typography-meta text-muted-foreground">{prompt}</p> : null}
        </div>
      </div>
      {status === 'pending' ? (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={busy} onClick={() => void start()}>
            {t('chat.subsession.proposal.start')}
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void dismiss()}>
            {t('chat.subsession.proposal.dismiss')}
          </Button>
        </div>
      ) : (
        <p className="typography-meta text-muted-foreground">
          {status === 'started'
            ? t('chat.subsession.proposal.started')
            : status === 'dismissed'
              ? t('chat.subsession.proposal.dismissed')
              : t('chat.subsession.proposal.unavailable')}
        </p>
      )}
      {failed ? <p className="typography-meta text-[var(--status-error)]">{t('chat.subsession.proposal.failed')}</p> : null}
    </div>
  );
};
