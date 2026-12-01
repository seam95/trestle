export const SEARCH_QUERY_MAX_CODE_POINTS = 200;

export const CONVERSATION_SEARCH_PAGE = { defaultLimit: 20, maxLimit: 100 } as const;
export const GROUP_MESSAGE_SEARCH_PAGE = { defaultLimit: 8, maxLimit: 100 } as const;
export const SESSION_MESSAGE_SEARCH_PAGE = { defaultLimit: 100, maxLimit: 200 } as const;

export type SearchLifecycle = "active" | "archived";
export type SearchMessageRole = "any" | "user" | "assistant";

export type ConversationSearchScope =
  | { kind: "all" }
  | { kind: "project"; projectId: string }
  | { kind: "other" };

export interface ConversationSearchRootsRequest {
  mode: "roots";
  query: string;
  scope: ConversationSearchScope;
  lifecycle: SearchLifecycle;
  role: SearchMessageRole;
  cursor?: string;
  limit?: number;
}

export interface ConversationSearchGroupRequest {
  mode: "group-messages";
  query: string;
  scope: ConversationSearchScope;
  lifecycle: SearchLifecycle;
  role: SearchMessageRole;
  rootSessionId: string;
  group: "parent" | "children";
  cursor?: string;
  limit?: number;
}

export type ConversationSearchRequest =
  | ConversationSearchRootsRequest
  | ConversationSearchGroupRequest;

export interface SessionMessageSearchRequest {
  query: string;
  directory?: string;
  role?: SearchMessageRole;
  cursor?: string;
  limit?: number;
}

export type SearchCoverage =
  | { state: "complete" }
  | { state: "building" }
  | { state: "partial"; reason: "read-failed" | "budget" };

export interface SearchPage<T> {
  coverage: SearchCoverage;
  items: T[];
  total: number | null;
  nextCursor: string | null;
}

export interface ConversationRootSummary {
  sessionId: string;
  directory: string | null;
  title: string | null;
}

export interface MessageSearchSource {
  kind: "parent" | "ownWork" | "subagent";
  title?: string;
  agentRole?: string;
}

export type SearchMessageTarget =
  | {
      kind: "session";
      sessionId: string;
      directory: string;
      entryId: string;
    }
  | {
      kind: "subagent";
      ownerSessionId: string;
      ownerDirectory: string;
      childSessionId: string;
      entryId: string;
    };

export interface MessageSearchHit {
  role: "user" | "assistant";
  snippet: string;
  timestamp: number | null;
  source: MessageSearchSource;
  target: SearchMessageTarget;
}

export interface ConversationSearchHit {
  root: ConversationRootSummary;
  archived: boolean;
  updatedAt: number | null;
  bestParentMatch: MessageSearchHit | null;
  parentMatchTotal: number | null;
  childMatchTotal: number | null;
  hasChildMatches: boolean;
}

const SESSION_ID_PATTERNS = [
  /^ses_[a-z0-9]+$/i,
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
];

export function normalizeSearchQuery(query: string): string {
  const trimmed = query.trim();
  let normalized = "";
  let codePoints = 0;
  for (const char of trimmed) {
    if (codePoints === SEARCH_QUERY_MAX_CODE_POINTS) break;
    normalized += char;
    codePoints += 1;
  }
  return normalized;
}

export function parseSearchTerms(query: string): string[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [];
  const terms: string[] = [];
  let index = 0;
  while (index < normalized.length) {
    const char = normalized.charAt(index);
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    if (char === '"') {
      const end = normalized.indexOf('"', index + 1);
      const phrase = (end < 0 ? normalized.slice(index + 1) : normalized.slice(index + 1, end)).trim();
      if (phrase) terms.push(phrase);
      index = end < 0 ? normalized.length : end + 1;
      continue;
    }
    let end = index;
    while (end < normalized.length && !/\s/.test(normalized.charAt(end)) && normalized.charAt(end) !== '"') end += 1;
    terms.push(normalized.slice(index, end));
    index = end;
  }
  return [...new Set(terms)];
}

export function isExactSessionIdQuery(query: string): boolean {
  const trimmed = query.trim();
  return SESSION_ID_PATTERNS.some((pattern) => pattern.test(trimmed));
}
