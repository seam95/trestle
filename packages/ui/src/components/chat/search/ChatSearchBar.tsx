import * as React from 'react';

import { Icon } from '@/components/icon/Icon';
import { useI18n } from '@/lib/i18n';
import { isIMECompositionEvent } from '@/lib/ime';
import { cn } from '@/lib/utils';
import type { ChatSearchState } from '@/hooks/useChatSearch';

export interface ChatSearchBarProps {
  state: ChatSearchState;
  onQueryChange: (query: string) => void;
  onNext: () => void;
  onPrevious: () => void;
  onClose: () => void;
}

export const ChatSearchBar: React.FC<ChatSearchBarProps> = ({
  state,
  onQueryChange,
  onNext,
  onPrevious,
  onClose,
}) => {
  const { t } = useI18n();
  const status = state.status;
  const label = status === 'searching'
    ? t('chat.search.searching')
    : status === 'unsupported'
      ? t('chat.search.unavailable')
      : status === 'error' || status === 'unavailable'
        ? t('chat.search.error')
        : status === 'target-unavailable'
          ? t('search.omni.status.targetUnavailable')
          : status === 'partial'
            ? t('search.omni.status.partial')
            : state.hits.length === 0 && state.query.trim().length > 0 && status === 'ok'
              ? t('chat.search.noResults')
              : state.total === null
                ? `${Math.max(0, state.index + 1)}`
                : t('chat.search.position', { current: Math.max(0, state.index + 1), total: state.total });

  return (
    <div
      data-find-surface="chat"
      className="absolute end-3 top-3 z-30 flex items-center gap-1.5 rounded-lg border border-edge bg-[var(--panel-surface)] px-2 py-1.5 shadow-lg"
    >
      <Icon name="search" className="size-3.5 shrink-0 text-muted-foreground" />
      <input
        autoFocus
        value={state.query}
        dir="auto"
        aria-label={t('chat.search.placeholder')}
        placeholder={t('chat.search.placeholder')}
        className="w-44 min-w-0 bg-transparent typography-ui-label text-foreground outline-none placeholder:text-muted-foreground"
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={(event) => {
          if (isIMECompositionEvent(event)) return;
          if (event.key === 'Enter') {
            event.preventDefault();
            if (event.shiftKey) onPrevious();
            else onNext();
            return;
          }
          if (event.key === 'Escape') {
            event.preventDefault();
            onClose();
          }
        }}
      />
      <span aria-live="polite" className={cn('min-w-8 shrink-0 text-center typography-micro tabular-nums', status === 'error' && 'text-destructive')}>
        {label}
      </span>
      <button
        type="button"
        aria-label={t('chat.search.previous')}
        className="rounded p-0.5 text-muted-foreground hover:text-foreground"
        onClick={onPrevious}
      >
        <Icon name="arrow-up-s" className="size-4" />
      </button>
      <button
        type="button"
        aria-label={t('chat.search.next')}
        className="rounded p-0.5 text-muted-foreground hover:text-foreground"
        onClick={onNext}
      >
        <Icon name="arrow-down-s" className="size-4" />
      </button>
      <button
        type="button"
        aria-label={t('chat.search.close')}
        className="rounded p-0.5 text-muted-foreground hover:text-foreground"
        onClick={onClose}
      >
        <Icon name="close" className="size-4" />
      </button>
    </div>
  );
};
