import type { GitAPI } from '@/lib/api/types';
import type { I18nKey, I18nParams } from '@/lib/i18n';

type DirtySwitchCommitScope = {
  targetBranch: string | null;
  directory: string | null | undefined;
  sourceBranch: string | null;
  git: Pick<GitAPI, 'createGitCommit'>;
  toast: { success: (message: string) => void; error: (message: string) => void };
  t: (key: I18nKey, params?: I18nParams) => string;
  refreshStatusAndBranches: () => Promise<void>;
  closeDialog: () => void;
  performCheckout: (branch: string) => Promise<void>;
};

export const commitAndSwitchBranch = async (message: string, scope: DirtySwitchCommitScope): Promise<void> => {
  const { targetBranch, directory, sourceBranch, git, toast, t } = scope;
  if (!targetBranch || !directory) return;
  if (!git.createGitCommit) throw new Error('Git commit is unavailable on this runtime');
  await git.createGitCommit(directory, message, { addAll: true });
  toast.success(sourceBranch
    ? t('gitView.dirtySwitch.committedNotPushed', { branch: sourceBranch })
    : t('gitView.toast.commitCreated'));
  await scope.refreshStatusAndBranches();
  scope.closeDialog();
  await scope.performCheckout(targetBranch);
};
