import type { TranscriptMessage } from '@pialo/contracts';

import { extractSearchableMessages } from './extract.js';
import type {
  SearchSessionSource,
  SessionSearchDependencies,
  SourceListInput,
  SourceListResult,
  SourceReadResult,
} from './index.js';

export interface HostSessionFact {
  sessionId: string;
  directory: string;
  title: string | null;
  updatedAt: number | null;
  version: string;
  parentSessionId: string | null;
  lineageFailed?: boolean;
}

export interface HostSubagentFact {
  ownerSessionId: string;
  childSessionId: string;
  title: string | null;
  version: string;
}

export interface DirectoryClassification {
  projectId: string | null;
  browsable: boolean;
  ok: boolean;
}

export interface SessionSearchHostFacts {
  listSessions: () => Promise<HostSessionFact[]>;
  listSubagents: (ownerSessionIds: ReadonlySet<string>) => Promise<HostSubagentFact[]>;
  readSession: (directory: string, sessionId: string) => Promise<{ messages: TranscriptMessage[]; version: string } | null>;
  readSubagent: (fact: HostSubagentFact) => Promise<{ messages: TranscriptMessage[]; version: string } | null>;
  archiveEntries: () => Promise<{ ok: boolean; entries: Record<string, number | null> }>;
  classifyDirectory: (directory: string) => Promise<DirectoryClassification>;
  findSession: (sessionId: string, directory?: string) => Promise<HostSessionFact | null>;
}

function archivedIn(entries: Record<string, number | null>, sessionId: string): boolean {
  return entries[sessionId] != null;
}

function inScope(projectId: string | null, scope: SourceListInput['scope']): boolean {
  if (scope.kind === 'all') return true;
  if (scope.kind === 'project') return projectId === scope.projectId;
  return projectId === null;
}

function inLifecycle(archived: boolean, lifecycle: SourceListInput['lifecycle']): boolean {
  return archived === (lifecycle === 'archived');
}

function sessionSource(
  fact: HostSessionFact,
  projectId: string | null,
  archived: boolean,
): SearchSessionSource {
  const source: SearchSessionSource = {
    sessionId: fact.sessionId,
    directory: fact.directory,
    title: fact.title,
    archived,
    updatedAt: fact.updatedAt,
    parentSessionId: fact.parentSessionId,
    kind: 'session',
    ownerSessionId: null,
    ownerDirectory: null,
    version: fact.version,
  };
  if (projectId !== null) source.projectId = projectId;
  return source;
}

export function createSessionSearchSources(facts: SessionSearchHostFacts): Pick<
  SessionSearchDependencies,
  'listSources' | 'findSource' | 'readSource'
> {
  const classifyCache = new Map<string, Promise<DirectoryClassification>>();
  const classificationOf = (directory: string): Promise<DirectoryClassification> => {
    const cached = classifyCache.get(directory);
    if (cached) return cached;
    const pending = facts.classifyDirectory(directory).catch(() => ({ projectId: null, browsable: false, ok: false }));
    classifyCache.set(directory, pending);
    return pending;
  };

  const listSources = async (input: SourceListInput): Promise<SourceListResult> => {
    const [archive, sessions] = await Promise.all([facts.archiveEntries(), facts.listSessions()]);
    const classified = await Promise.all(sessions.map((session) => classificationOf(session.directory)));
    const lineageFailed = sessions.some((session) => session.lineageFailed === true);
    const classificationFailed = classified.some((classification) => classification.ok !== true);
    const visible = sessions.flatMap((session, index) => {
      const classification = classified[index];
      if (!classification || !classification.ok || !classification.browsable || session.lineageFailed === true) return [];
      const archived = archivedIn(archive.entries, session.sessionId);
      if (!inScope(classification.projectId, input.scope) || !inLifecycle(archived, input.lifecycle)) return [];
      return [{ fact: session, projectId: classification.projectId, archived }];
    });
    const sources = visible.map(({ fact, projectId, archived }) => sessionSource(fact, projectId, archived));
    const owners = new Map(sources.map((source) => [source.sessionId, source]));
    const subagents = sources.length === 0
      ? []
      : await facts.listSubagents(new Set(owners.keys()));
    for (const subagent of subagents) {
      const owner = owners.get(subagent.ownerSessionId);
      if (!owner) continue;
      const source: SearchSessionSource = {
        sessionId: subagent.childSessionId,
        directory: owner.directory,
        title: subagent.title,
        archived: owner.archived,
        updatedAt: owner.updatedAt,
        parentSessionId: owner.sessionId,
        kind: 'subagent',
        ownerSessionId: owner.sessionId,
        ownerDirectory: owner.directory,
        version: subagent.version,
      };
      if (owner.projectId !== undefined) source.projectId = owner.projectId;
      sources.push(source);
    }
    return archive.ok && !lineageFailed && !classificationFailed
      ? { ok: true, sources }
      : { ok: true, sources, partial: 'read-failed' };
  };

  const findSource = async (sessionId: string, directory?: string, signal?: AbortSignal): Promise<SearchSessionSource | null> => {
    signal?.throwIfAborted();
    const fact = await facts.findSession(sessionId, directory);
    signal?.throwIfAborted();
    if (!fact) return null;
    const archive = await facts.archiveEntries();
    signal?.throwIfAborted();
    const classification = await classificationOf(fact.directory);
    return sessionSource(fact, classification.projectId, archivedIn(archive.entries, fact.sessionId));
  };

  const readSource = async (source: SearchSessionSource, signal?: AbortSignal): Promise<SourceReadResult | null> => {
    signal?.throwIfAborted();
    if (source.kind === 'subagent') {
      if (!source.ownerSessionId) return null;
      const result = await facts.readSubagent({
        ownerSessionId: source.ownerSessionId,
        childSessionId: source.sessionId,
        title: source.title,
        version: source.version,
      });
      signal?.throwIfAborted();
      return result === null ? null : { messages: extractSearchableMessages(result.messages, { subagent: true }), version: result.version };
    }
    if (!source.directory) return null;
    const result = await facts.readSession(source.directory, source.sessionId);
    signal?.throwIfAborted();
    return result === null ? null : { messages: extractSearchableMessages(result.messages), version: result.version };
  };

  return { listSources, findSource, readSource };
}
