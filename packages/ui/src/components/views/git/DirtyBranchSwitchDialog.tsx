import React from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui';
import { Icon } from '@/components/icon/Icon';
import { useI18n } from '@/lib/i18n';

interface DirtyBranchSwitchDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  targetBranch: string;
  changedFileCount: number;
  onCommitAndSwitch: (message: string) => Promise<void>;
  onGenerateMessage: () => Promise<string>;
  onRevertAndSwitch: () => Promise<void>;
}

export const DirtyBranchSwitchDialog: React.FC<DirtyBranchSwitchDialogProps> = ({
  open,
  onOpenChange,
  targetBranch,
  changedFileCount,
  onCommitAndSwitch,
  onGenerateMessage,
  onRevertAndSwitch,
}) => {
  const { t } = useI18n();
  const [commitMessage, setCommitMessage] = React.useState('');
  const [pendingAction, setPendingAction] = React.useState<'commit' | 'revert' | null>(null);
  void onGenerateMessage;
  const isProcessing = pendingAction !== null;

  React.useEffect(() => {
    if (!open) {
      setCommitMessage('');
    }
  }, [open]);

  const handleCommitAndSwitch = async () => {
    setPendingAction('commit');
    try {
      const message = commitMessage.trim();
      if (!message) {
        toast.error(t('gitView.toast.enterCommitMessage'));
        return;
      }
      await onCommitAndSwitch(message);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('gitView.dirtySwitch.actionFailed'));
    } finally {
      setPendingAction(null);
    }
  };

  const handleRevertAndSwitch = async () => {
    setPendingAction('revert');
    try {
      await onRevertAndSwitch();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('gitView.dirtySwitch.actionFailed'));
    } finally {
      setPendingAction(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!isProcessing) onOpenChange(next); }}>
      <DialogContent className="max-w-md w-[calc(100vw-2rem)]">
        <div className="flex flex-col gap-4">
          <DialogHeader>
            <div className="flex items-center gap-2">
              <Icon name="alert" className="size-5 shrink-0 text-[var(--status-warning)]" />
              <DialogTitle>{t('gitView.dirtySwitch.title')}</DialogTitle>
            </div>
            <DialogDescription>
              {changedFileCount === 1
                ? t('gitView.dirtySwitch.descriptionSingle', { branch: targetBranch })
                : t('gitView.dirtySwitch.descriptionPlural', { branch: targetBranch, count: changedFileCount })}
            </DialogDescription>
          </DialogHeader>

          <div className="tr-raised tr-field flex items-center gap-2 rounded-lg px-3 py-2">
            <input
              value={commitMessage}
              onChange={(event) => setCommitMessage(event.target.value)}
              placeholder={t('gitView.commit.messagePlaceholder')}
              disabled={isProcessing}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !isProcessing) {
                  event.preventDefault();
                  void handleCommitAndSwitch();
                }
              }}
              className="min-w-0 flex-1 bg-transparent typography-meta text-foreground outline-none placeholder:text-muted-foreground"
            />
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            <Button
              variant="destructive"
              size="sm"
              onClick={() => { void handleRevertAndSwitch(); }}
              disabled={isProcessing}
              className="gap-2"
            >
              {pendingAction === 'revert' ? (
                <Icon name="loader-4" className="size-4 animate-spin" />
              ) : null}
              {t('gitView.dirtySwitch.revertAndSwitch')}
            </Button>
            <Button
              variant="default"
              size="sm"
              onClick={() => { void handleCommitAndSwitch(); }}
              disabled={isProcessing}
              className="gap-2"
            >
              {pendingAction === 'commit' ? (
                <Icon name="loader-4" className="size-4 animate-spin" />
              ) : null}
              {t('gitView.dirtySwitch.commitAndSwitch')}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};
