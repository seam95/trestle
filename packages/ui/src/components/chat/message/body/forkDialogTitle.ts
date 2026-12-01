import { resolveForkTitle } from '@pialo/contracts';

const UNTITLED_SESSION_TITLE = 'Untitled';

export function customForkTitle(title: string, edited: boolean): string | undefined {
  const trimmed = title.trim();
  return edited && trimmed.length > 0 ? trimmed : undefined;
}

export function forkSuggestedTitle(sourceTitle: string | undefined): string {
  const trimmed = sourceTitle?.trim() ?? '';
  if (!trimmed || trimmed === UNTITLED_SESSION_TITLE) return '';
  return resolveForkTitle(undefined, trimmed) ?? '';
}
