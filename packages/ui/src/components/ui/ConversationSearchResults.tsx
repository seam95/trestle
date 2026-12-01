import * as React from 'react';

import type { SearchLifecycle, SearchMessageTarget } from '@pialo/contracts';

import { useI18n } from '@/lib/i18n';
import type { SessionSearchResult } from '@/lib/search/sessionSearchApi';
import type {
  ConversationSearchGroup,
  ConversationSearchRow,
} from '@/hooks/useConversationSearch';
import type { MatchRange } from '@/lib/search/matchSegments';
import { cn } from '@/lib/utils';
import type { MessageSearchHit } from '@pialo/contracts';

interface GroupMessagesState {
  messages: MessageSearchHit[];
  cursor: string | null;
  loading: boolean;
  failed: boolean;
}

const emptyGroupMessages = (): GroupMessagesState => ({ messages: [], cursor: null, loading: false, failed: false });

function TitleWithRanges({ title, ranges }: { title: string; ranges: ReadonlyArray<MatchRange> }) {
  if (ranges.length === 0) return <span dir="auto">{title}</span>;
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  ranges.forEach(([start, end], index) => {
    if (start > cursor) parts.push(title.slice(cursor, start));
    parts.push(<mark key={`${start}-${index}`} className="bg-transparent font-semibold text-foreground">{title.slice(start, end)}</mark>);
    cursor = end;
  });
  if (cursor < title.length) parts.push(title.slice(cursor));
  return <span dir="auto">{parts}</span>;
}

function statusLabel(status: ConversationSearchGroup['status'], t: ReturnType<typeof useI18n>['t']): string | null {
  if (status === 'partial') return t('search.omni.status.partial');
  if (status === 'stale') return t('search.omni.status.stale');
  if (status === 'unsupported') return t('search.omni.status.unsupported');
  if (status === 'unavailable') return t('search.omni.status.failed');
  if (status === 'target-unavailable') return t('search.omni.status.targetUnavailable');
  if (status === 'error') return t('search.omni.status.error');
  return null;
}

export interface ConversationSearchResultsProps {
  group: ConversationSearchGroup;
  lifecycle: SearchLifecycle;
  query: string;
  onSelectRow: (row: ConversationSearchRow) => void;
  onLoadMore: (lifecycle: SearchLifecycle) => void;
  onLoadGroup: (rootSessionId: string, group: 'parent' | 'children', cursor?: string) => Promise<SessionSearchResult<MessageSearchHit>>;
  onOpenTarget: (target: SearchMessageTarget, query: string) => void;
}

export function ConversationSearchResults({
  group,
  lifecycle,
  query,
  onSelectRow,
  onLoadMore,
  onLoadGroup,
  onOpenTarget,
}: ConversationSearchResultsProps) {
  const { t } = useI18n();
  const [expanded, setExpanded] = React.useState<string | null>(null);
  const [messages, setMessages] = React.useState<Record<string, GroupMessagesState>>({});
  const [expandedGroup, setExpandedGroup] = React.useState<'parent' | 'children' | null>(null);

  const loadGroup = async (rootSessionId: string, kind: 'parent' | 'children', cursor?: string) => {
    const key = `${rootSessionId}:${kind}`;
    setMessages((current) => ({
      ...current,
      [key]: { ...(current[key] ?? emptyGroupMessages()), loading: true, failed: false },
    }));
    const result = await onLoadGroup(rootSessionId, kind, cursor);
    setMessages((current) => ({
      ...current,
      [key]: result.status === 'ok'
        ? { messages: [...(cursor ? (current[key]?.messages ?? []) : []), ...result.page.items], cursor: result.page.nextCursor, loading: false, failed: false }
        : { ...(current[key] ?? emptyGroupMessages()), loading: false, failed: true },
    }));
  };

  const toggle = (rootSessionId: string, kind: 'parent' | 'children') => {
    if (expanded === rootSessionId && expandedGroup === kind) {
      setExpanded(null);
      setExpandedGroup(null);
      return;
    }
    setExpanded(rootSessionId);
    setExpandedGroup(kind);
    if (!messages[`${rootSessionId}:${kind}`]) void loadGroup(rootSessionId, kind);
  };

  const status = statusLabel(group.status, t);

  return (
    <div className="flex flex-col gap-1">
      {status ? (
        <div className="px-2 py-1.5 typography-micro text-muted-foreground" role="status">{status}</div>
      ) : null}
      {group.rows.map((row) => {
        const open = expanded === row.sessionId;
        const kind = open ? expandedGroup : null;
        const messageState = kind ? messages[`${row.sessionId}:${kind}`] : undefined;
        return (
          <div key={row.sessionId} className="rounded-md">
            <div className={cn('group flex items-start gap-2 rounded-md px-2 py-1.5 hover:bg-[var(--interactive-hover)]', row.sessionId === expanded && 'bg-[var(--interactive-selection)]')}>
              <button
                type="button"
                className="min-w-0 flex-1 text-start"
                onClick={() => onSelectRow(row)}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate typography-ui-label text-foreground">
                    <TitleWithRanges title={row.title} ranges={row.titleRanges} />
                  </span>
                  {row.archived ? <span className="typography-micro text-muted-foreground">{t('search.omni.result.archivedTag')}</span> : null}
                </span>
                {row.message ? (
                  <span dir="auto" className="mt-0.5 block truncate typography-micro text-muted-foreground">{row.message.snippet}</span>
                ) : null}
                {row.directory ? (
                  <span dir="auto" className="mt-0.5 block truncate typography-micro text-muted-foreground">{row.directory}</span>
                ) : null}
              </button>
              {row.hasChildMatches ? (
                <button
                  type="button"
                  aria-expanded={open && kind === 'children'}
                  aria-label={t('search.omni.result.loadMoreChildren')}
                  className="ms-auto shrink-0 rounded px-1.5 py-0.5 typography-micro text-muted-foreground hover:text-foreground"
                  onClick={() => toggle(row.sessionId, 'children')}
                >
                  {t('search.omni.result.sourceOwnWork')} {row.childMatchTotal ?? ''}
                </button>
              ) : null}
              {row.parentMatchTotal !== null && row.parentMatchTotal > 1 ? (
                <button
                  type="button"
                  aria-expanded={open && kind === 'parent'}
                  className="shrink-0 rounded px-1.5 py-0.5 typography-micro text-muted-foreground hover:text-foreground"
                  onClick={() => toggle(row.sessionId, 'parent')}
                >
                  +{row.parentMatchTotal - 1}
                </button>
              ) : null}
            </div>
            {open && messageState ? (
              <div className="ms-3 border-s border-edge-muted ps-2">
                {messageState.messages.map((hit) => (
                  <button
                    key={`${hit.target.entryId}-${hit.role}`}
                    type="button"
                    className="block w-full rounded px-2 py-1 text-start hover:bg-[var(--interactive-hover)]"
                    onClick={() => onOpenTarget(hit.target, query)}
                  >
                    <span className="flex items-center gap-1.5 typography-micro text-muted-foreground">
                      <span>{hit.role === 'user' ? t('search.omni.result.byYou') : t('search.omni.result.byAgent')}</span>
                      {hit.source.title ? <span dir="auto" className="truncate">· {hit.source.title}</span> : null}
                    </span>
                    <span dir="auto" className="mt-0.5 block truncate typography-ui-label text-foreground">{hit.snippet}</span>
                  </button>
                ))}
                {messageState.loading ? <div className="px-2 py-1 typography-micro text-muted-foreground">{t('search.omni.status.searching')}</div> : null}
                {messageState.failed ? <div className="px-2 py-1 typography-micro text-destructive">{t('search.omni.status.errorMessagesOnly')}</div> : null}
                {messageState.cursor ? (
                  <button
                    type="button"
                    className="px-2 py-1 typography-micro text-muted-foreground hover:text-foreground"
                    onClick={() => void loadGroup(row.sessionId, kind === 'parent' ? 'parent' : 'children', messageState.cursor ?? undefined)}
                  >
                    {t('search.omni.result.loadMore')}
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        );
      })}
      {group.nextCursor ? (
        <button
          type="button"
          className="rounded px-2 py-1 text-start typography-micro text-muted-foreground hover:text-foreground"
          onClick={() => onLoadMore(lifecycle)}
        >
          {t('search.omni.result.loadMore')}
        </button>
      ) : null}
    </div>
  );
}
