import React from 'react';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Icon } from '@/components/icon/Icon';
import { ButtonTooltip } from '@/components/ui/action-toolbar';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { SessionSearchInput } from '@/components/session/SessionSearchInput';
import { useI18n, type I18nKey } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import {
  countAdvancedGraphFilters,
  isCustomRangeInverted,
  type GitGraphDatePreset,
  type GitGraphFilterState,
} from './gitGraphFilter';

const ALL_REFS_VALUE = '__all_refs__';

const DATE_PRESETS: GitGraphDatePreset[] = ['all', '7d', '30d', '90d', 'custom'];

const DATE_PRESET_LABEL_KEY = {
  all: 'gitView.graph.search.dateAll',
  '7d': 'gitView.graph.search.date7',
  '30d': 'gitView.graph.search.date30',
  '90d': 'gitView.graph.search.date90',
  custom: 'gitView.graph.search.dateCustom',
} satisfies Record<GitGraphDatePreset, I18nKey>;

const isDatePreset = (value: string): value is GitGraphDatePreset =>
  DATE_PRESETS.some((preset) => preset === value);

interface GitGraphFilterBarProps {
  filter: GitGraphFilterState;
  onChange: (patch: Partial<GitGraphFilterState>) => void;
  onReset: () => void;
  searchReset?: number;
  localBranches: string[];
  remoteBranches: string[];
  authors: string[];
  inputRef?: React.RefObject<HTMLInputElement | null>;
}

export const GitGraphFilterBar: React.FC<GitGraphFilterBarProps> = ({
  filter,
  onChange,
  onReset,
  searchReset,
  localBranches,
  remoteBranches,
  authors,
  inputRef,
}) => {
  const { t } = useI18n();
  const authorsListId = React.useId();
  const [advancedOpen, setAdvancedOpen] = React.useState(
    () => countAdvancedGraphFilters(filter) > 0,
  );
  const activeCount = countAdvancedGraphFilters(filter);
  const invertedRange = isCustomRangeInverted(filter);

  const selectedBranchLabel = filter.ref.replace(/^refs\/(heads|remotes)\//, '');
  const selectRef = (value: string) => {
    onChange({ ref: value === ALL_REFS_VALUE ? '' : value });
  };

  return (
    <div className="space-y-2 border-b border-edge-muted px-3 py-2">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <SessionSearchInput
            key={searchReset}
            value={filter.query}
            onSearch={(query) => onChange({ query })}
            placeholder={t('gitView.graph.search.placeholder')}
            label={t('gitView.graph.search.aria')}
            clearLabel={t('gitView.graph.search.clear')}
            inputRef={inputRef}
          />
        </div>

        <ButtonTooltip label={t('gitView.graph.search.branchFilter')} sideOffset={8}>
          <Select
            value={filter.ref === '' ? ALL_REFS_VALUE : filter.ref}
            onValueChange={selectRef}
          >
            <SelectTrigger
              className={cn('w-44 shrink-0', filter.ref !== '' && 'border-edge-strong')}
              aria-label={t('gitView.graph.search.branchFilter')}
            >
              <SelectValue>{selectedBranchLabel || t('gitView.graph.search.allRefs')}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_REFS_VALUE}>{t('gitView.graph.search.allRefs')}</SelectItem>
              {localBranches.length > 0 ? (
                <SelectGroup>
                  <SelectLabel>{t('gitView.graph.search.localRefs')}</SelectLabel>
                  {localBranches.map((branch) => (
                    <SelectItem key={branch} value={`refs/heads/${branch}`}>
                      {branch}
                    </SelectItem>
                  ))}
                </SelectGroup>
              ) : null}
              {remoteBranches.length > 0 ? (
                <SelectGroup>
                  <SelectLabel>{t('gitView.graph.search.remoteRefs')}</SelectLabel>
                  {remoteBranches.map((branch) => (
                    <SelectItem key={branch} value={`refs/remotes/${branch}`}>
                      {branch}
                    </SelectItem>
                  ))}
                </SelectGroup>
              ) : null}
            </SelectContent>
          </Select>
        </ButtonTooltip>

        <Button
          type="button"
          variant="outline"
          size="sm"
          className={cn('shrink-0 gap-1.5 px-2.5', activeCount > 0 && 'border-edge-strong')}
          onClick={() => setAdvancedOpen((open) => !open)}
          aria-expanded={advancedOpen}
        >
          {activeCount > 0
            ? t('gitView.graph.search.filtersActive', { count: activeCount })
            : t('gitView.graph.search.filters')}
          <Icon name={advancedOpen ? 'arrow-up-s' : 'arrow-down-s'} className="size-3.5" />
        </Button>
      </div>

      {advancedOpen ? (
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex w-44 flex-col gap-1">
            <span className="typography-micro text-muted-foreground">
              {t('gitView.graph.search.author')}
            </span>
            <Input
              value={filter.author}
              onChange={(event) => onChange({ author: event.target.value })}
              placeholder={t('gitView.graph.search.authorPlaceholder')}
              list={authorsListId}
              inputSize="compact"
            />
            <datalist id={authorsListId}>
              {authors.map((author) => (
                <option key={author} value={author} />
              ))}
            </datalist>
          </label>

          <label className="flex w-56 flex-col gap-1">
            <span className="typography-micro text-muted-foreground">
              {t('gitView.graph.search.path')}
            </span>
            <Input
              value={filter.path}
              onChange={(event) => onChange({ path: event.target.value })}
              placeholder={t('gitView.graph.search.pathPlaceholder')}
              inputSize="compact"
            />
          </label>

          <label className="flex w-40 flex-col gap-1">
            <span className="typography-micro text-muted-foreground">
              {t('gitView.graph.search.dateRange')}
            </span>
            <Select
              value={filter.datePreset}
              onValueChange={(value) => {
                if (isDatePreset(value)) onChange({ datePreset: value });
              }}
            >
              <SelectTrigger
                aria-label={t('gitView.graph.search.dateRange')}
                className="w-full"
              >
                <SelectValue>{t(DATE_PRESET_LABEL_KEY[filter.datePreset])}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {DATE_PRESETS.map((preset) => (
                  <SelectItem key={preset} value={preset}>
                    {t(DATE_PRESET_LABEL_KEY[preset])}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>

          {filter.datePreset === 'custom' ? (
            <>
              <label className="flex w-36 flex-col gap-1">
                <span className="typography-micro text-muted-foreground">
                  {t('gitView.graph.search.since')}
                </span>
                <Input
                  type="date"
                  value={filter.since}
                  onChange={(event) => onChange({ since: event.target.value })}
                  aria-invalid={invertedRange || undefined}
                  inputSize="compact"
                />
              </label>
              <label className="flex w-36 flex-col gap-1">
                <span className="typography-micro text-muted-foreground">
                  {t('gitView.graph.search.until')}
                </span>
                <Input
                  type="date"
                  value={filter.until}
                  onChange={(event) => onChange({ until: event.target.value })}
                  aria-invalid={invertedRange || undefined}
                  inputSize="compact"
                />
              </label>
            </>
          ) : null}

          <div className="flex h-7 items-center gap-1.5 typography-ui-label text-foreground">
            <Checkbox
              checked={filter.noMerges}
              onChange={(checked) => onChange({ noMerges: checked })}
              ariaLabel={t('gitView.graph.search.noMerges')}
            />
            <span>{t('gitView.graph.search.noMerges')}</span>
          </div>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 px-2"
            onClick={onReset}
          >
            {t('gitView.graph.search.reset')}
          </Button>

          {invertedRange ? (
            <p className="w-full typography-micro text-[var(--status-warning)]" role="alert">
              {t('gitView.graph.search.invalidRange')}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};
