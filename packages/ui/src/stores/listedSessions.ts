import type { Session } from '@/lib/pi/model';
import { splitGlobalSessionsByArchived } from '@/stores/globalSessions';
import { mergeSessionRecord } from '@/stores/globalSessionStructure';

const preserveKnownArchive = (session: Session, known?: Session | null): Session => {
  const archivedAt = known?.time.archived;
  if (archivedAt === undefined || session.time.archived !== undefined) return session;
  return { ...session, time: { ...session.time, archived: archivedAt } };
};

export const mergeListedSession = (session: Session, known?: Session | null): Session => (
  mergeSessionRecord(preserveKnownArchive(session, known), known)
);

export const mergeListedSessions = (
  sessions: readonly Session[],
  known: ReadonlyMap<string, Session>,
): { active: Session[]; archived: Session[] } => (
  splitGlobalSessionsByArchived(sessions.map((session) => mergeListedSession(session, known.get(session.id))))
);
