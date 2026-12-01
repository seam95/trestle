import type { Session } from '@/lib/pi/model';
import type { WireSubagentSummary } from '@pialo/contracts';

export type SubagentListEntry =
  | {
      kind: 'pi';
      key: string;
      summary: WireSubagentSummary;
      convertedSessionId: string | null;
    }
  | {
      kind: 'session';
      key: string;
      session: Session;
    };

export type SubagentList = {
  entries: SubagentListEntry[];
  count: number;
  finished: number;
  cost: number;
};

const PI_FINISHED_STATUSES = new Set(['completed', 'failed', 'stopped', 'interrupted']);

export const isSubagentChildSession = (session: Pick<Session, 'parentID' | 'kind'> | null | undefined): boolean =>
  Boolean(session?.parentID) && session?.kind !== 'subsession';

const isChildSession = (session: Session, parentSessionId: string): boolean =>
  session.parentID === parentSessionId && isSubagentChildSession(session);

const finishedPi = (summary: WireSubagentSummary): boolean => PI_FINISHED_STATUSES.has(summary.status);

export function buildSubagentList(input: {
  parentSessionId: string | null;
  piSubagents: readonly WireSubagentSummary[];
  childSessions?: readonly Session[];
}): SubagentList {
  const { parentSessionId, piSubagents } = input;
  if (!parentSessionId) {
    return { entries: [], count: 0, finished: 0, cost: 0 };
  }

  const convertedSessionIds = new Set(
    piSubagents
      .map((summary) => summary.promotedSessionId)
      .filter((id): id is string => Boolean(id)),
  );

  const entries: SubagentListEntry[] = piSubagents.map((summary) => ({
    kind: 'pi',
    key: `pi:${summary.childSessionId}`,
    summary,
    convertedSessionId: summary.promotedSessionId ?? null,
  }));

  for (const session of input.childSessions ?? []) {
    if (!isChildSession(session, parentSessionId)) continue;
    if (convertedSessionIds.has(session.id)) continue;
    entries.push({ kind: 'session', key: `session:${session.id}`, session });
  }

  entries.sort((left, right) => {
    const leftRunning = left.kind === 'pi' && (left.summary.status === 'running' || left.summary.status === 'queued');
    const rightRunning = right.kind === 'pi' && (right.summary.status === 'running' || right.summary.status === 'queued');
    if (leftRunning !== rightRunning) return leftRunning ? -1 : 1;
    const leftAt = left.kind === 'pi' ? left.summary.startedAt : left.session.time.created;
    const rightAt = right.kind === 'pi' ? right.summary.startedAt : right.session.time.created;
    return rightAt - leftAt;
  });

  const finished = entries.filter((entry) => (
    entry.kind === 'pi' ? finishedPi(entry.summary) : true
  )).length;
  const cost = entries.reduce((sum, entry) => (
    sum + (entry.kind === 'pi' ? entry.summary.cost ?? 0 : entry.session.cost ?? 0)
  ), 0);

  return { entries, count: entries.length, finished, cost };
}
