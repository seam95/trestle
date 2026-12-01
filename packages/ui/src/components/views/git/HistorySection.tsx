import React from 'react';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { Icon } from "@/components/icon/Icon";
import { HistoryCommitRow } from './HistoryCommitRow';
import { ButtonTooltip } from '@/components/ui/action-toolbar';
import type { GitLogEntry, GitLogResponse, CommitFileEntry } from '@/lib/api/types';
import { useI18n } from '@/lib/i18n';
import { assignLanes } from './gitGraph';
import type { LanedCommit } from './gitGraph';

const LOG_SIZE_OPTIONS = [
  { labelKey: 'gitView.history.logSize25', value: 25 },
  { labelKey: 'gitView.history.logSize50', value: 50 },
  { labelKey: 'gitView.history.logSize100', value: 100 },
] as const;

interface HistorySectionProps {
  mode?: 'history' | 'graph';
  log: GitLogResponse | null;
  isLogLoading: boolean;
  logMaxCount: number;
  onLogMaxCountChange: (count: number) => void;
  onLoadMore?: () => void;
  expandedCommitHashes: Set<string>;
  onToggleCommit: (hash: string) => void;
  commitFilesMap: Map<string, CommitFileEntry[]>;
  loadingCommitHashes: Set<string>;
  onCopyHash: (hash: string) => void;
  directory: string | undefined;
  showHeader?: boolean;
  contentMaxHeightClassName?: string;
  branchDivider?: {
    insertBeforeIndex: number;
    branchName: string;
    direction: 'up' | 'down';
  } | null;
  onConflict?: (result: { conflict: boolean; conflictFiles?: string[]; operation: 'cherry-pick' | 'revert' | 'merge' | 'rebase' }) => void;
  onActionSuccess?: () => void;
  showGraphLanes?: boolean;
  highlightQuery?: string;
  highlightAuthor?: string;
  isFiltered?: boolean;
  errorMessage?: string | null;
  onRetry?: () => void;
  onClearFilters?: () => void;
}

export const HistorySection: React.FC<HistorySectionProps> = ({
  mode = 'history',
  log,
  isLogLoading,
  logMaxCount,
  onLogMaxCountChange,
  onLoadMore,
  expandedCommitHashes,
  onToggleCommit,
  commitFilesMap,
  loadingCommitHashes,
  onCopyHash,
  directory,
  showHeader = true,
  contentMaxHeightClassName = 'max-h-[50vh]',
  branchDivider = null,
  onConflict,
  onActionSuccess,
  showGraphLanes = true,
  highlightQuery = '',
  highlightAuthor = '',
  isFiltered = false,
  errorMessage = null,
  onRetry,
  onClearFilters,
}) => {
  const { t } = useI18n();
  const selectedLogSizeOption = LOG_SIZE_OPTIONS.find((option) => option.value === logMaxCount);
  const [isOpen, setIsOpen] = React.useState(true);
  const isGraphMode = mode === 'graph';
  const lanesVisible = isGraphMode && showGraphLanes;

  const laned: LanedCommit[] = React.useMemo(
    () => (lanesVisible && log ? assignLanes(log.all) : []),
    [lanesVisible, log]
  );

  const maxLanes = React.useMemo(
    () => Math.max(1, ...laned.map((l) => l.lane + 1)),
    [laned]
  );

  const lanedByHash = React.useMemo(
    () => new Map(laned.map((l) => [l.commit.hash, l])),
    [laned]
  );

  const entries = log?.all ?? [];
  if (!log && !errorMessage && !isGraphMode) return null;

  const hasDivider =
    branchDivider !== null &&
    branchDivider.insertBeforeIndex > 0 &&
    branchDivider.insertBeforeIndex < entries.length;
  const hasDividerBelowLoaded = branchDivider !== null && branchDivider.insertBeforeIndex === entries.length;
  const hasSplitHistory = hasDivider || hasDividerBelowLoaded;

  const topEntries = hasDivider
    ? entries.slice(0, branchDivider.insertBeforeIndex)
    : hasDividerBelowLoaded
      ? entries
      : [];
  const bottomEntries = hasDivider ? entries.slice(branchDivider.insertBeforeIndex) : [];

  const dividerIcon = branchDivider?.direction === 'down'
    ? <Icon name="arrow-down-s" className="size-3.5" />
    : <Icon name="arrow-up" className="size-3.5" />;

  const renderCommitList = (entries: GitLogEntry[]) => (
    <ul className="divide-y divide-edge">
      {entries.map((entry) => (
        <HistoryCommitRow
          key={entry.hash}
          entry={entry}
          mode={mode}
          laned={lanesVisible ? lanedByHash.get(entry.hash) : undefined}
          totalLanes={lanesVisible ? maxLanes : undefined}
          isExpanded={expandedCommitHashes.has(entry.hash)}
          onToggle={() => onToggleCommit(entry.hash)}
          files={commitFilesMap.get(entry.hash) ?? []}
          isLoadingFiles={loadingCommitHashes.has(entry.hash)}
          onCopyHash={onCopyHash}
          directory={directory}
          onConflict={onConflict}
          onActionSuccess={onActionSuccess}
          highlightQuery={highlightQuery}
          highlightAuthor={highlightAuthor}
        />
      ))}
    </ul>
  );

  const canLoadMore = isGraphMode ? Boolean(onLoadMore) : log?.hasMore ?? (entries.length >= logMaxCount);

  const loadMoreButton = canLoadMore ? (
    <div className="flex justify-center py-2 border-t border-edge-muted">
      <ButtonTooltip sideOffset={8} label={t('contextTooltips.git.showOlderCommits')}>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={onLoadMore ?? (() => onLogMaxCountChange(logMaxCount + 25))}
          disabled={isLogLoading}
          className="px-3 text-muted-foreground hover:text-foreground"
        >
          {isLogLoading ? (
            <span className="flex items-center gap-1">
              <Icon name="loader-4" className="size-3 animate-spin" />
              {t('gitView.history.loadingMore')}
            </span>
          ) : (
            t('gitView.history.loadMore')
          )}
        </Button>
      </ButtonTooltip>
    </div>
  ) : null;

  const content = (
    <ScrollableOverlay outerClassName={`min-h-0 ${contentMaxHeightClassName}`} className="h-full w-full">
      {errorMessage ? (
        <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center">
          <Icon name="alert" className="size-5 text-[var(--status-danger)]" />
          <p className="typography-ui-label text-foreground">{t('gitView.graph.search.failed')}</p>
          <p className="typography-meta text-muted-foreground">{errorMessage}</p>
          {onRetry ? (
            <Button type="button" variant="outline" size="sm" onClick={onRetry}>
              {t('gitView.graph.search.retry')}
            </Button>
          ) : null}
        </div>
      ) : !log ? (
        isLogLoading ? (
          <div className="flex h-full items-center justify-center gap-2 p-4 text-muted-foreground" role="status">
            <Icon name="loader-4" className="size-4 animate-spin" />
            {t('gitView.history.loadingMore')}
          </div>
        ) : null
      ) : entries.length === 0 ? (
        <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center">
          <p className="typography-ui-label text-muted-foreground">
            {isFiltered ? t('gitView.graph.search.empty') : t('gitView.history.noCommits')}
          </p>
          {isFiltered && onClearFilters ? (
            <Button type="button" variant="outline" size="sm" onClick={onClearFilters}>
              {t('gitView.graph.search.clearFilters')}
            </Button>
          ) : null}
        </div>
      ) : hasSplitHistory && branchDivider ? (
        <>
          <div className="flex flex-col gap-0">
            {topEntries.length > 0 ? (
              <div className="rounded-xl tr-tile overflow-hidden">
                {renderCommitList(topEntries)}
              </div>
            ) : null}

            <div className="flex items-center gap-2 px-3 py-1.5" aria-hidden>
              <span className="h-px flex-1 bg-edge" />
              <span className="inline-flex max-w-[80%] items-center gap-1 typography-micro text-muted-foreground">
                <span dir="ltr" className="truncate" title={branchDivider.branchName}>{branchDivider.branchName}</span>
                {dividerIcon}
              </span>
              <span className="h-px flex-1 bg-edge" />
            </div>

            {bottomEntries.length > 0 ? (
              <div className="rounded-xl tr-tile overflow-hidden">
                {renderCommitList(bottomEntries)}
              </div>
            ) : null}
          </div>
          {loadMoreButton}
        </>
      ) : (
        <>
          {isGraphMode && isFiltered && !lanesVisible ? (
            <div className="flex items-center gap-2 border-b border-edge-muted px-3 py-1.5 typography-meta text-muted-foreground">
              <Icon name="git-branch" className="size-3.5 shrink-0" />
              <span className="truncate">{t('gitView.graph.search.lanesHidden')}</span>
              <span className="ms-auto shrink-0">{t('gitView.graph.search.resultCount', { count: log.total })}</span>
              {onClearFilters ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-6 shrink-0 px-1.5"
                  onClick={onClearFilters}
                >
                  {t('gitView.graph.search.clearFilters')}
                </Button>
              ) : null}
            </div>
          ) : null}
          {renderCommitList(entries)}
          {loadMoreButton}
        </>
      )}
    </ScrollableOverlay>
  );

  if (!showHeader) {
    if (hasSplitHistory) {
      return <section className="h-full min-h-0">{content}</section>;
    }
    return (
      <section className="h-full min-h-0 rounded-xl tr-tile overflow-hidden">
        {content}
      </section>
    );
  }

  return (
    <Collapsible
      open={isOpen}
      onOpenChange={setIsOpen}
      className="rounded-xl tr-tile overflow-hidden"
    >
      <CollapsibleTrigger className="flex w-full items-center justify-between px-3 h-10 hover:bg-transparent">
        <h3 className="typography-ui-header font-semibold text-foreground">{t('gitView.history.title')}</h3>
        <div className="flex items-center gap-2">
          {isOpen && (
            <div
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <Select
                value={String(logMaxCount)}
                onValueChange={(value) => onLogMaxCountChange(Number(value))}
                disabled={isLogLoading}
              >
                <ButtonTooltip sideOffset={8} label={t('contextTooltips.git.commitCount')}>
                  <SelectTrigger
                    className="w-auto"
                    disabled={isLogLoading}
                  >
                    <SelectValue placeholder={t('gitView.history.commitsPlaceholder')}>
                      {selectedLogSizeOption ? t(selectedLogSizeOption.labelKey) : undefined}
                    </SelectValue>
                  </SelectTrigger>
                </ButtonTooltip>
                <SelectContent>
                  {LOG_SIZE_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={String(option.value)}>
                      {t(option.labelKey)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {isOpen ? (
            <Icon name="arrow-up-s" className="size-4 text-muted-foreground" />
          ) : (
            <Icon name="arrow-down-s" className="size-4 text-muted-foreground" />
          )}
        </div>
      </CollapsibleTrigger>

      <CollapsibleContent>{content}</CollapsibleContent>
    </Collapsible>
  );
};
