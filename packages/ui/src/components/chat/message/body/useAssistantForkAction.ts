import React from 'react';
import { flushSync } from 'react-dom';
import { toast } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { ForkCancelledError } from '@/lib/pi/client-ecosystem';
import { forkAfterMessage } from '@/sync/session-fork';
import { getAllSyncSessions } from '@/sync/sync-refs';
import { forkSuggestedTitle } from './forkDialogTitle';

type AssistantForkActionParams = {
  sessionId: string | undefined;
  messageId: string;
  enabled: boolean;
};

export const useAssistantForkAction = ({ sessionId, messageId, enabled }: AssistantForkActionParams) => {
  const { t } = useI18n();
  const [isForkDialogOpen, setIsForkDialogOpen] = React.useState(false);
  const [isForkDialogMounted, setIsForkDialogMounted] = React.useState(false);
  const [isForking, setIsForking] = React.useState(false);
  const [initialTitle, setInitialTitle] = React.useState('');

  const handleOpenForkDialog = React.useCallback(() => {
    if (!enabled || !sessionId) return;
    const sourceTitle = getAllSyncSessions().find((session) => session.id === sessionId)?.title;
    setInitialTitle(forkSuggestedTitle(sourceTitle));
    setIsForkDialogMounted(true);
    setIsForkDialogOpen(true);
  }, [enabled, sessionId]);

  const handleConfirmFork = React.useCallback(async (customTitle: string | undefined) => {
    if (!sessionId) return;
    setIsForking(true);
    try {
      const forked = await forkAfterMessage(sessionId, messageId, {
        title: customTitle,
        beforeOpen: () => flushSync(() => {
          setIsForkDialogOpen(false);
          setIsForkDialogMounted(false);
        }),
      });
      if (!forked) return;
      setIsForkDialogOpen(false);
      toast.success(t('chat.messageBody.forkDialog.toast.success'));
    } catch (error) {
      if (error instanceof ForkCancelledError) {
        setIsForkDialogOpen(false);
        setIsForkDialogMounted(false);
        return;
      }
      console.error('[fork] failed to fork from the message', error);
      toast.error(t('chat.chatInput.toast.forkFailed'));
    } finally {
      setIsForking(false);
    }
  }, [messageId, sessionId, t]);

  return {
    isForkDialogOpen,
    isForkDialogMounted,
    isForking,
    initialTitle,
    setIsForkDialogOpen,
    handleOpenForkDialog,
    handleConfirmFork,
  };
};
