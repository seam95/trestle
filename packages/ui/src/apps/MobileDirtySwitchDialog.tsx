import React from 'react';

import { Button } from '@/components/ui/button';
import { MobileOverlayPanel } from '@/components/ui/MobileOverlayPanel';
import { toast } from '@/components/ui';
import { CommitInput } from '@/components/views/git/CommitInput';
import { useI18n } from '@/lib/i18n';

export const MobileDirtySwitchDialog: React.FC<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  targetBranch: string;
  changedFileCount: number;
  onCommitAndSwitch: (message: string) => Promise<void>;
  onGenerateMessage: () => Promise<string>;
  onRevertAndSwitch: () => Promise<void>;
}> = ({ open, onOpenChange, targetBranch, changedFileCount, onCommitAndSwitch, onGenerateMessage, onRevertAndSwitch }) => {
  const { t } = useI18n();
  const [commitMessage, setCommitMessage] = React.useState('');
  const [pendingAction, setPendingAction] = React.useState<'commit' | 'revert' | null>(null);
  void onGenerateMessage;
  const isProcessing = pendingAction !== null;

  React.useEffect(() => {
    if (open) return;
    setCommitMessage('');
    setPendingAction(null);
  }, [open]);

  const run = async (action: 'commit' | 'revert', task: () => Promise<void>) => {
    if (isProcessing) return;
    setPendingAction(action);
    try {
      await task();
      onOpenChange(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('gitView.dirtySwitch.actionFailed'));
    } finally {
      setPendingAction(null);
    }
  };

  const description = changedFileCount === 1
    ? t('gitView.dirtySwitch.descriptionSingle', { branch: targetBranch })
    : t('gitView.dirtySwitch.descriptionPlural', { branch: targetBranch, count: changedFileCount });

  return (
    <MobileOverlayPanel
      open={open}
      onClose={() => { if (!isProcessing) onOpenChange(false); }}
      title={t('gitView.dirtySwitch.title')}
      footer={
        <div className="flex gap-2">
          <Button variant="ghost" className="flex-1" onClick={() => onOpenChange(false)} disabled={isProcessing}>
            {t('projectEditDialog.actions.cancel')}
          </Button>
          <Button
            variant="default"
            className="flex-1"
            disabled={!commitMessage.trim() || isProcessing}
            onClick={() => void run('commit', () => onCommitAndSwitch(commitMessage))}
          >
            {t('gitView.dirtySwitch.commitAndSwitch')}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3 px-1 py-1">
        <p className="typography-ui-body text-foreground">{description}</p>
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <CommitInput
              value={commitMessage}
              onChange={setCommitMessage}
              placeholder={t('gitView.commit.messagePlaceholder')}
              disabled={isProcessing}
              isMobile
              hasTouchInput
            />
          </div>
        </div>
        <Button
          variant="destructive"
          className="w-full"
          disabled={isProcessing}
          onClick={() => void run('revert', onRevertAndSwitch)}
        >
          {t('gitView.dirtySwitch.revertAndSwitch')}
        </Button>
      </div>
    </MobileOverlayPanel>
  );
};
