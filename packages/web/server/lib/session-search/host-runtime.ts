import fs from 'node:fs';
import path from 'node:path';

import { SessionManager } from '@earendil-works/pi-coding-agent';
import type { SessionSummary } from '@pialo/contracts';

import type { createArchiveStore } from '../host-sessions/archive-store.js';
import type { createSessionMetadataStore } from '../host-sessions/session-metadata-store.js';
import { sessionParentId } from '../session-lineage.js';
import type { PiHost } from '../pi/server-wiring.js';
import { displaySubagentTranscriptOf } from '../pi/subagent-fork.js';
import { createSessionSearchIndex } from './index.js';
import { createSessionSearchSources, type HostSessionFact, type HostSubagentFact } from './sources.js';

export interface SessionSearchRuntimeDependencies {
  dataDir: string;
  chatsRoots: readonly string[];
  getHost: () => PiHost | null;
  listProjects: () => Promise<Array<{ id: string; path: string }>>;
  resolvePrimaryWorktreeRoot: (directory: string) => Promise<string | null>;
  archiveStore: Pick<ReturnType<typeof createArchiveStore>, 'load'>;
  sessionMetadataStore: Pick<ReturnType<typeof createSessionMetadataStore>, 'get'>;
}

function versionOf(host: PiHost, session: SessionSummary): string {
  const live = host.sessionManager.sessionEntry(session.sessionId);
  if (live) {
    const manager = live.session.sessionManager;
    return `${manager.getLeafId() ?? ''}:${manager.getEntries().length}`;
  }
  return `${session.updatedAt}:${session.messageCount}`;
}

const SAFE_ID = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,198}[A-Za-z0-9])?$/;

function isInside(directory: string, root: string): boolean {
  return directory === root || directory.startsWith(`${root}${path.sep}`);
}

export function createSessionSearchRuntime(dependencies: SessionSearchRuntimeDependencies) {
  const classifications = new Map<string, Promise<{ projectId: string | null; browsable: boolean; ok: boolean }>>();

  const classifyDirectory = (directory: string): Promise<{ projectId: string | null; browsable: boolean; ok: boolean }> => {
    const cached = classifications.get(directory);
    if (cached) return cached;
    const pending = (async () => {
      const projects = await dependencies.listProjects();
      const direct = projects.find((project) => isInside(directory, project.path));
      if (direct) return { projectId: direct.id, browsable: true, ok: true };
      const root = await dependencies.resolvePrimaryWorktreeRoot(directory);
      const worktree = root === null ? undefined : projects.find((project) => project.path === root);
      if (worktree) return { projectId: worktree.id, browsable: true, ok: true };
      const chats = dependencies.chatsRoots.some((chatRoot) => isInside(directory, chatRoot));
      return { projectId: null, browsable: chats, ok: true };
    })();
    classifications.set(directory, pending);
    return pending;
  };

  const factOf = async (host: PiHost, session: SessionSummary): Promise<HostSessionFact> => {
    const fact: HostSessionFact = {
      sessionId: session.sessionId,
      directory: session.directory,
      title: session.title,
      updatedAt: session.updatedAt,
      version: versionOf(host, session),
      parentSessionId: session.lineage?.parentSessionId ?? null,
    };
    if (fact.parentSessionId === null) {
      try {
        fact.parentSessionId = sessionParentId({ metadata: await dependencies.sessionMetadataStore.get(session.sessionId) });
      } catch {
        fact.lineageFailed = true;
      }
    }
    return fact;
  };

  const sources = createSessionSearchSources({
    listSessions: async () => {
      const host = dependencies.getHost();
      if (!host) throw new Error('The Pi host is not ready');
      const { sessions } = await host.sessionManager.list({});
      return Promise.all(sessions.map((session) => factOf(host, session)));
    },
    listSubagents: async (ownerSessionIds) => {
      const root = path.join(dependencies.dataDir, 'subagents');
      let directories: fs.Dirent[];
      try {
        directories = await fs.promises.readdir(root, { withFileTypes: true });
      } catch {
        return [];
      }
      const found: HostSubagentFact[] = [];
      for (const directory of directories) {
        if (!directory.isDirectory() || !SAFE_ID.test(directory.name) || !ownerSessionIds.has(directory.name)) continue;
        let names: string[];
        try {
          names = await fs.promises.readdir(path.join(root, directory.name));
        } catch {
          continue;
        }
        for (const name of names) {
          if (!name.endsWith('.jsonl')) continue;
          const base = name.slice(0, -'.jsonl'.length);
          const separator = base.lastIndexOf('_');
          const childSessionId = separator < 0 ? base : base.slice(separator + 1);
          if (!SAFE_ID.test(childSessionId)) continue;
          let stats: fs.Stats;
          try {
            stats = await fs.promises.stat(path.join(root, directory.name, name));
          } catch {
            continue;
          }
          found.push({
            ownerSessionId: directory.name,
            childSessionId,
            title: null,
            version: `${stats.mtimeMs}:${stats.size}:${stats.ino}`,
          });
        }
      }
      return found;
    },
    readSession: async (directory, sessionId) => {
      const host = dependencies.getHost();
      if (!host) return null;
      return host.readSessionTranscript(directory, sessionId);
    },
    readSubagent: async (fact) => {
      if (!SAFE_ID.test(fact.ownerSessionId) || !SAFE_ID.test(fact.childSessionId)) return null;
      const root = path.join(dependencies.dataDir, 'subagents', fact.ownerSessionId);
      let realRoot: string;
      try {
        realRoot = await fs.promises.realpath(root);
      } catch {
        return null;
      }
      let names: string[];
      try {
        names = await fs.promises.readdir(realRoot);
      } catch {
        return null;
      }
      const suffix = `_${fact.childSessionId}.jsonl`;
      for (const name of names) {
        if (name !== `${fact.childSessionId}.jsonl` && !name.endsWith(suffix)) continue;
        let realFile: string;
        try {
          realFile = await fs.promises.realpath(path.join(realRoot, name));
        } catch {
          continue;
        }
        if (path.dirname(realFile) !== realRoot) continue;
        try {
          const manager = SessionManager.open(realFile);
          if (manager.getSessionId() !== fact.childSessionId) continue;
          const stats = await fs.promises.stat(realFile);
          return {
            messages: displaySubagentTranscriptOf(manager),
            version: `${stats.mtimeMs}:${stats.size}:${stats.ino}`,
          };
        } catch {
          continue;
        }
      }
      return null;
    },
    archiveEntries: () => dependencies.archiveStore.load(),
    classifyDirectory,
    findSession: async (sessionId, directory) => {
      const host = dependencies.getHost();
      if (!host) return null;
      const resolved = await host.sessionManager.directoryOf(sessionId, directory);
      if (!resolved) return null;
      const { sessions } = await host.sessionManager.list({ directory: resolved });
      const session = sessions.find((candidate) => candidate.sessionId === sessionId);
      return session ? factOf(host, session) : null;
    },
  });

  return {
    index: createSessionSearchIndex(sources),
    classifyDirectory,
  };
}
