
import { z } from 'zod';

import { runtimeFetch } from './runtime-fetch';
import { captureRuntimeInstance, getRuntimeInstanceGeneration, getRuntimeKey } from './runtime-switch';

interface SessionKnowledgeSyncBody {
  directory: string;
  sessionId: string;
  responseStyleInstruction?: string | null;
  pins?: { notes?: string[]; plans?: string[] };
}

const syncResponseSchema = z.object({ synced: z.literal(true) });

export const syncSessionKnowledge = async (
  directory: string | null | undefined,
  sessionId: string | null | undefined,
  responseStyleInstruction?: string | null,
  expectedRuntimeKey = getRuntimeKey(),
  pins?: { notes?: string[]; plans?: string[] },
): Promise<void> => {
  if (!directory || !sessionId) return;
  if (expectedRuntimeKey !== getRuntimeKey()) return;
  invalidateSummary(directory, sessionId);
  const body: SessionKnowledgeSyncBody = { directory, sessionId };
  if (responseStyleInstruction !== undefined) body.responseStyleInstruction = responseStyleInstruction;
  if (pins !== undefined) body.pins = pins;
  const response = await runtimeFetch('/api/session-knowledge/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    directory,
  });
  if (!response.ok) {
    throw new Error(`Session knowledge sync failed (${response.status})`);
  }
  syncResponseSchema.parse(await response.json());
};

const summaryResponseSchema = z.object({
  notes: z.array(z.object({ id: z.string(), body: z.string() })),
  plans: z.array(z.object({ id: z.string(), title: z.string() })),
  memory: z.object({ global: z.number(), project: z.number() }).default({ global: 0, project: 0 }),
});

export type SessionKnowledgeSummary = z.infer<typeof summaryResponseSchema>;

const SUMMARY_FRESH_MS = 5_000;
const summaryCache = new Map<string, { at: number; request: Promise<SessionKnowledgeSummary | null> }>();
const summaryCacheKey = (directory: string, sessionId: string | null | undefined): string => (
  `${getRuntimeInstanceGeneration()}\u0000${getRuntimeKey()}\u0000${directory}\u0000${sessionId ?? ''}`
);

const invalidateSummary = (directory: string, sessionId: string | null | undefined): void => {
  summaryCache.delete(summaryCacheKey(directory, sessionId));
};

export const fetchSessionKnowledgeSummary = (
  directory: string | null,
  sessionId?: string | null,
): Promise<SessionKnowledgeSummary | null> => {
  if (!directory) return Promise.resolve(null);
  const key = summaryCacheKey(directory, sessionId);
  const cached = summaryCache.get(key);
  const now = Date.now();
  if (cached && now - cached.at < SUMMARY_FRESH_MS) {
    return cached.request;
  }
  for (const [cachedKey, entry] of summaryCache) {
    if (now - entry.at >= SUMMARY_FRESH_MS) summaryCache.delete(cachedKey);
  }
  const isCurrent = captureRuntimeInstance();
  const request = requestSessionKnowledgeSummary(directory, sessionId).then((summary) => {
    if (!summary && summaryCache.get(key)?.request === request) summaryCache.delete(key);
    return isCurrent() ? summary : null;
  });
  summaryCache.set(key, { at: now, request });
  return request;
};

const requestSessionKnowledgeSummary = async (
  directory: string,
  sessionId?: string | null,
): Promise<SessionKnowledgeSummary | null> => {
  try {
    const params = new URLSearchParams({ directory });
    if (sessionId) params.set('sessionId', sessionId);
    const response = await runtimeFetch(
      `/api/session-knowledge/summary?${params.toString()}`,
      { cache: 'no-store' },
    );
    if (!response.ok) return null;
    return summaryResponseSchema.parse(await response.json());
  } catch {
    return null;
  }
};

export type SessionProjectContextPins = { notes: string[]; plans: string[] };

const sessionProjectContextPinsResponseSchema = z.object({
  pins: z.object({ notes: z.array(z.string()), plans: z.array(z.string()) }),
});

export const setSessionProjectContextPin = async (
  directory: string,
  sessionId: string,
  kind: 'note' | 'plan',
  id: string,
  pinned: boolean,
): Promise<SessionProjectContextPins | null> => {
  const isCurrent = captureRuntimeInstance();
  invalidateSummary(directory, sessionId);
  try {
    const response = await runtimeFetch('/api/session-knowledge/pin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ directory, sessionId, kind, id, pinned }),
      directory,
    });
    if (!response.ok) return null;
    const { pins } = sessionProjectContextPinsResponseSchema.parse(await response.json());
    return isCurrent() ? pins : null;
  } catch {
    return null;
  } finally {
    if (isCurrent()) invalidateSummary(directory, sessionId);
  }
};
