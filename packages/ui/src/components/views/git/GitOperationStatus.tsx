import React from 'react';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/icon/Icon';
import { useI18n, type I18nKey } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import type { GitOperationRead } from '@/lib/boundGitNetworkOperation';
import { isGitOperationUnresolved } from './useGitOperationRecovery';

interface GitOperationStatusProps {
  entry: GitOperationRead | null;
  onRefresh: () => void;
  onCancel: () => void;
  className?: string;
}

const stateKey = (entry: GitOperationRead): I18nKey => (
  entry.availability === 'unavailable' ? 'gitView.operation.state.unavailable' : `gitView.operation.state.${entry.operation.state}`
);

export const GitOperationStatus: React.FC<GitOperationStatusProps> = ({ entry, onRefresh, onCancel, className }) => {
  const { t } = useI18n();
  if (!entry) return null;
  const unresolved = isGitOperationUnresolved(entry);
  const message = entry.availability === 'available' && 'error' in entry.operation
    ? entry.operation.error.message
    : null;

  return (
    <div
      data-git-operation-status={entry.availability === 'available' ? entry.operation.state : 'unavailable'}
      className={cn(
        'flex items-start gap-2 rounded-lg border border-edge bg-[var(--surface-elevated)] px-3 py-2',
        className,
      )}
    >
      <Icon
        name={unresolved ? 'loader-4' : entry.operation.state === 'failed' ? 'error-warning' : 'check'}
        className={cn('mt-0.5 size-4 shrink-0', unresolved && 'animate-spin', !unresolved && entry.operation.state === 'failed' && 'text-[var(--status-error)]')}
      />
      <div className="min-w-0 flex-1">
        <p className="typography-ui-label text-foreground">{t('gitView.operation.title')}</p>
        <p className="typography-meta text-muted-foreground">
          {t(stateKey(entry))}
          {message ? `: ${message}` : ''}
        </p>
        {entry.availability === 'available' && entry.operation.state === 'outcome-unknown' ? (
          <p className="typography-micro text-muted-foreground">{t('gitView.operation.unknownHint')}</p>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Button type="button" variant="ghost" size="sm" onClick={onRefresh}>
          {t('gitView.operation.refresh')}
        </Button>
        {unresolved ? (
          <Button type="button" variant="outline" size="sm" onClick={onCancel}>
            {t('gitView.operation.cancel')}
          </Button>
        ) : null}
      </div>
    </div>
  );
};
