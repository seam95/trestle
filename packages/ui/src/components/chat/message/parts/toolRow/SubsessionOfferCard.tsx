import React from 'react';
import { z } from 'zod';

import { Button } from '@/components/ui/button';
import { Icon } from '@/components/icon/Icon';
import { useI18n } from '@/lib/i18n';
import type { ToolInput } from '@/lib/pi/model';
import { piClient } from '@/lib/pi/client';
import type { ToolPartProps } from './types';

type OfferChoice = 'new_session' | 'do_here' | 'dont_ask_again';

const offerInputSchema = z.object({ title: z.string().optional() }).passthrough();

const offerTitleOf = (input: ToolInput | undefined): string => (
  offerInputSchema.parse(input ?? {}).title?.trim() ?? ''
);

export const SubsessionOfferCard: React.FC<ToolPartProps> = ({ part }) => {
  const { t } = useI18n();
  const title = offerTitleOf(part.state.input) || t('chat.subsession.offer.waiting');
  const [sending, setSending] = React.useState<OfferChoice | null>(null);
  const [failed, setFailed] = React.useState(false);

  const answer = React.useCallback(async (choice: OfferChoice): Promise<void> => {
    setSending(choice);
    setFailed(false);
    try {
      await piClient.respondToTool(part.sessionID, part.callID, { choice });
    } catch {
      setFailed(true);
      setSending(null);
    }
  }, [part.callID, part.sessionID]);

  return (
    <div className="tr-tile mx-3 my-2 flex flex-col gap-3 rounded-xl px-3.5 py-3" role="group" aria-label={t('chat.subsession.offer.aria')}>
      <div className="flex items-start gap-2">
        <Icon name="chat-ai-3" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1 space-y-1">
          <p className="typography-ui-label font-medium text-foreground">{t('chat.subsession.offer.title', { title })}</p>
          <p className="typography-meta text-muted-foreground">{t('chat.subsession.offer.description')}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={sending !== null} onClick={() => void answer('new_session')}>
          {t('chat.subsession.offer.newSession')}
        </Button>
        <Button size="sm" variant="outline" disabled={sending !== null} onClick={() => void answer('do_here')}>
          {t('chat.subsession.offer.doHere')}
        </Button>
        <Button size="sm" variant="ghost" disabled={sending !== null} onClick={() => void answer('dont_ask_again')}>
          {t('chat.subsession.offer.dontAskAgain')}
        </Button>
      </div>
      {failed ? <p className="typography-meta text-[var(--status-error)]">{t('chat.subsession.offer.failed')}</p> : null}
    </div>
  );
};
