import { toast } from '@/components/ui';
import { useFireworksCelebration } from '@/contexts/FireworksContext';
import { useEasterEggCopy } from '@/lib/easter-eggs/easterEggCopy';
import { netDeletionLine } from '@/lib/easter-eggs/lines';
import { getCurrentIntlLocale, useI18n } from '@/lib/i18n';

const seed = () => Math.floor(Math.random() * 1000);

export function useCommitCelebration() {
  const { t } = useI18n();
  const { triggerFireworks } = useFireworksCelebration();
  const copy = useEasterEggCopy();

  const committed = (
    summary: { insertions: number; deletions: number },
    { origin }: { origin?: HTMLElement } = {},
  ): boolean => {
    const line = copy ? netDeletionLine(copy, summary, getCurrentIntlLocale(), seed()) : null;
    if (line) toast.success(line.title, { description: line.description });
    else toast.success(t('gitView.toast.commitCreated'));
    if (line) triggerFireworks({ kind: 'deletion', origin });
    return line !== null;
  };

  return { committed };
}
