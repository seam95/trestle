
import type { SubagentStatus } from '@pialo/contracts';

import { parsePiSubagentTabDedupeKey } from '@/components/chat/subagents/panel';

type TitledSession = {
  id: string;
  title?: string | null;
  time?: { updated?: number } | null;
};

type SessionSlice = {
  session: readonly TitledSession[];
};

export const EMPTY_SESSION_TITLE_MAP: ReadonlyMap<string, string> = new Map<string, string>();

export type PiSubagentTabMeta = {
  title: string;
  status: SubagentStatus;
};

type PiSubagentSummarySlice = {
  childSessionId: string;
  description: string;
  status: SubagentStatus;
};

type PiSubagentsBySession = Readonly<Record<string, { subagents: readonly PiSubagentSummarySlice[] } | undefined>>;

export const EMPTY_PI_SUBAGENT_TAB_META_MAP: ReadonlyMap<string, PiSubagentTabMeta> = new Map();

export const arePiSubagentTabMetaMapsEqual = (
  a: ReadonlyMap<string, PiSubagentTabMeta>,
  b: ReadonlyMap<string, PiSubagentTabMeta>,
): boolean => {
  if (a.size !== b.size) return false;
  for (const [key, value] of a) {
    const other = b.get(key);
    if (!other || other.title !== value.title || other.status !== value.status) return false;
  }
  return true;
};

export const buildPiSubagentTabMetaMap = (
  tabs: readonly { dedupeKey: string }[],
  subagentsBySession: PiSubagentsBySession,
): ReadonlyMap<string, PiSubagentTabMeta> => {
  const next = new Map<string, PiSubagentTabMeta>();
  for (const tab of tabs) {
    const ref = parsePiSubagentTabDedupeKey(tab.dedupeKey);
    if (!ref) continue;
    const summary = subagentsBySession[ref.sessionId]?.subagents.find(
      (item) => item.childSessionId === ref.childSessionId,
    );
    if (!summary) continue;
    next.set(tab.dedupeKey, { title: summary.description, status: summary.status });
  }
  return next.size === 0 ? EMPTY_PI_SUBAGENT_TAB_META_MAP : next;
};

export const areTitleMapsEqual = (a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>): boolean => {
  if (a.size !== b.size) return false;
  for (const [key, value] of a) {
    if (b.get(key) !== value) return false;
  }
  return true;
};

const getSessionUpdatedAt = (session: TitledSession): number => {
  const updatedAt = session.time?.updated;
  return typeof updatedAt === 'number' && Number.isFinite(updatedAt) ? updatedAt : 0;
};

export const buildSessionTitleMap = (states: Iterable<SessionSlice>, sessionIDs: readonly string[]): ReadonlyMap<string, string> => {
  if (sessionIDs.length === 0) return EMPTY_SESSION_TITLE_MAP;
  const wanted = new Set(sessionIDs);
  const updatedAtById = new Map<string, number>();
  const next = new Map<string, string>();
  for (const state of states) {
    for (const session of state.session) {
      if (!wanted.has(session.id)) continue;
      const title = session.title?.trim();
      if (!title) continue;
      const updatedAt = getSessionUpdatedAt(session);
      const seenAt = updatedAtById.get(session.id);
      if (seenAt !== undefined && seenAt > updatedAt) continue;
      updatedAtById.set(session.id, updatedAt);
      next.set(session.id, title);
    }
  }
  return next.size === 0 ? EMPTY_SESSION_TITLE_MAP : next;
};

export const getSessionIDFromDedupeKey = (dedupeKey: string | undefined): string | null => {
  if (!dedupeKey || !dedupeKey.startsWith('session:')) {
    return null;
  }

  const sessionID = dedupeKey.slice('session:'.length).trim();
  return sessionID || null;
};

export const piSubagentTabLabel = (
  tab: { dedupeKey?: string; label: string | null; sessionTitleFallback?: string | null },
  metaByKey: ReadonlyMap<string, PiSubagentTabMeta>,
  untitled: string,
): string | null => {
  if (!parsePiSubagentTabDedupeKey(tab.dedupeKey)) {
    return null;
  }

  const liveTitle = metaByKey.get(tab.dedupeKey ?? '')?.title.trim();
  if (liveTitle) {
    return liveTitle;
  }

  return tab.sessionTitleFallback?.trim() || tab.label?.trim() || untitled;
};
