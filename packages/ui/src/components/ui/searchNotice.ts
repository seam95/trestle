import type { ConversationSearchGroup } from '@/hooks/useConversationSearch';

export type SearchNotice = 'building' | 'searching' | null;

export function searchNotice(statuses: ReadonlyArray<ConversationSearchGroup['status']>): SearchNotice {
  if (statuses.some((status) => status === 'building')) return 'building';
  if (statuses.some((status) => status === 'searching')) return 'searching';
  return null;
}

export function searchSettledEmpty(groups: ReadonlyArray<ConversationSearchGroup>): boolean {
  return groups.every((group) => group.status === 'ok' && group.rows.length === 0);
}
