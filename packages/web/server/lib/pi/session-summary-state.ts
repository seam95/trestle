import type { SessionState, SessionSummary, WireJson } from '@pialo/contracts';

import type { createArchiveStore } from '../host-sessions/archive-store.js';
import { PiHostError } from './errors.js';

export type SessionMetadataReader = (sessionId: string) => Promise<Record<string, WireJson>>;

export type SessionArchiveRead =
  | { ok: true; archivedAtById: ReadonlyMap<string, number> }
  | { ok: false };

export type SessionArchiveReader = () => Promise<SessionArchiveRead>;

const EMPTY_ARCHIVE: ReadonlyMap<string, number> = new Map();

export const readSessionArchive = (
  archive: Pick<ReturnType<typeof createArchiveStore>, 'load' | 'getAll'>,
): SessionArchiveReader => async () => {
  const read = await archive.load();
  if (!read.ok) return { ok: false };
  const archivedAtById = new Map<string, number>();
  for (const [sessionId, archivedAt] of Object.entries(await archive.getAll())) {
    if (archivedAt !== null) archivedAtById.set(sessionId, archivedAt);
  }
  return { ok: true, archivedAtById };
};

const stamp = (
  summary: SessionSummary,
  readState: (sessionId: string) => SessionState | undefined,
  archivedAtById: ReadonlyMap<string, number>,
  readPendingTask?: (sessionId: string) => string | undefined,
  readBriefOwed?: (sessionId: string) => boolean,
): SessionSummary => {
  const next: SessionSummary = { ...summary };
  const state = summary.state ?? readState(summary.sessionId);
  if (state !== undefined) next.state = state;
  const archivedAt = archivedAtById.get(summary.sessionId);
  if (archivedAt !== undefined) next.archivedAt = archivedAt;
  if (
    next.pendingTask === undefined
    && next.lineage?.kind === 'subsession'
    && next.firstPrompt === undefined
    && next.messageCount === 0
    && !next.isStreaming
  ) {
    const pendingTask = readPendingTask?.(summary.sessionId);
    if (pendingTask !== undefined) next.pendingTask = pendingTask;
    if (next.pendingTask === undefined && readBriefOwed?.(summary.sessionId) === true) next.briefOwed = true;
  }
  return next;
};

const stampMetadata = async (
  summary: SessionSummary,
  readMetadata?: SessionMetadataReader,
): Promise<SessionSummary> => {
  if (readMetadata === undefined) return summary;
  try {
    const metadata = await readMetadata(summary.sessionId);
    return Object.keys(metadata).length > 0 ? { ...summary, metadata } : summary;
  } catch (error) {
    console.warn('[session-metadata] Failed to read metadata for a session', error);
    return { ...summary, metadataUnavailable: true };
  }
};

export const stampListedSessions = async (
  summaries: readonly SessionSummary[],
  readState: (sessionId: string) => SessionState | undefined,
  readArchive: SessionArchiveReader,
  readPendingTask?: (sessionId: string) => string | undefined,
  readMetadata?: SessionMetadataReader,
  readBriefOwed?: (sessionId: string) => boolean,
): Promise<SessionSummary[]> => {
  const archive = await readArchive();
  if (!archive.ok) {
    throw new PiHostError('INTERNAL_ERROR', 'The session archive could not be read');
  }
  return Promise.all(summaries.map(async (summary) => stampMetadata(
    stamp(summary, readState, archive.archivedAtById, readPendingTask, readBriefOwed),
    readMetadata,
  )));
};

export const stampOpenedSession = async (
  summary: SessionSummary,
  readState: (sessionId: string) => SessionState | undefined,
  readArchive: SessionArchiveReader,
  readPendingTask?: (sessionId: string) => string | undefined,
  readMetadata?: SessionMetadataReader,
  readBriefOwed?: (sessionId: string) => boolean,
): Promise<SessionSummary> => {
  const archive = await readArchive();
  return stampMetadata(
    stamp(summary, readState, archive.ok ? archive.archivedAtById : EMPTY_ARCHIVE, readPendingTask, readBriefOwed),
    readMetadata,
  );
};
