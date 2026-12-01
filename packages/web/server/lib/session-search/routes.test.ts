import express from 'express';
import type { AddressInfo } from 'node:net';

import type { Application } from '../shared/http-contracts.js';
import { describe, expect, test } from 'vitest';

import type {
  ConversationSearchHit,
  MessageSearchHit,
  SearchPage,
  WireJson,
} from '@pialo/contracts';

import {
  SearchCursorExpiredError,
  SearchTargetUnavailableError,
  SearchUnavailableError,
  createSessionSearchIndex,
  type SessionSearchDependencies,
} from './index.js';
import { registerSessionSearchRoutes, type SessionSearchRoutesDependencies } from './routes.js';
import { createSessionSearchSources, type SessionSearchHostFacts } from './sources.js';

const emptyConversations: SearchPage<ConversationSearchHit> = {
  coverage: { state: 'complete' },
  items: [],
  total: 0,
  nextCursor: null,
};

const emptyMessages: SearchPage<MessageSearchHit> = {
  coverage: { state: 'complete' },
  items: [],
  total: 0,
  nextCursor: null,
};

function appWith(index: SessionSearchRoutesDependencies['sessionSearchIndex']): Application {
  const app = express();
  registerSessionSearchRoutes(app, { sessionSearchIndex: index });
  return app;
}

async function withServer<T>(app: Application, work: (baseUrl: string) => Promise<T>): Promise<T> {
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => { server.once('listening', resolve); });
  // SAFETY: a listening server always reports an AddressInfo, and the port was chosen by the OS.
  const { port } = server.address() as AddressInfo;
  try {
    return await work(`http://127.0.0.1:${port}`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => { server.close(() => resolve()); });
  }
}

function postJson(baseUrl: string, pathname: string, body: WireJson, signal?: AbortSignal) {
  const init: RequestInit = {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
  if (signal !== undefined) init.signal = signal;
  return fetch(`${baseUrl}${pathname}`, init);
}

function failing(error: Error): SessionSearchRoutesDependencies['sessionSearchIndex'] {
  return {
    searchConversations: async () => { throw error; },
    searchSessionMessages: async () => { throw error; },
  };
}

describe('session search routes', () => {
  test('rejects an invalid mode, role and oversized query with 400 and no-store', async () => {
    const app = appWith({
      searchConversations: async () => emptyConversations,
      searchSessionMessages: async () => emptyMessages,
    });
    await withServer(app, async (baseUrl) => {
      for (const body of [
        { mode: 'titles', query: 'needle', scope: { kind: 'all' }, lifecycle: 'active', role: 'any' },
        { mode: 'roots', query: 'needle', scope: { kind: 'all' }, lifecycle: 'active', role: 'owner' },
        { mode: 'roots', query: 'x'.repeat(201), scope: { kind: 'all' }, lifecycle: 'active', role: 'any' },
      ]) {
        const response = await postJson(baseUrl, '/api/pialo/search/conversations', body);
        expect(response.status).toBe(400);
        expect(response.headers.get('cache-control')).toBe('private, no-store');
        const payload: { error: { code: string } } = await response.json();
        expect(payload.error.code).toBe('SEARCH_INVALID_REQUEST');
      }
    });
  });

  test('returns a page with a private no-store header', async () => {
    const app = appWith({
      searchConversations: async () => emptyConversations,
      searchSessionMessages: async () => emptyMessages,
    });
    await withServer(app, async (baseUrl) => {
      const response = await postJson(baseUrl, '/api/pialo/search/conversations', {
        mode: 'roots',
        query: 'needle',
        scope: { kind: 'all' },
        lifecycle: 'active',
        role: 'any',
      });
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(await response.json()).toEqual(emptyConversations);
    });
  });

  test('maps an unavailable target to 404 and an expired cursor to 409', async () => {
    await withServer(appWith(failing(new SearchTargetUnavailableError('gone'))), async (baseUrl) => {
      const response = await postJson(baseUrl, '/api/pialo/search/conversations', {
        mode: 'group-messages',
        query: 'needle',
        scope: { kind: 'all' },
        lifecycle: 'active',
        role: 'any',
        rootSessionId: 'root',
        group: 'parent',
      });
      expect(response.status).toBe(404);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      const payload: { error: { code: string } } = await response.json();
      expect(payload.error.code).toBe('SEARCH_TARGET_UNAVAILABLE');
    });
    await withServer(appWith(failing(new SearchTargetUnavailableError('gone'))), async (baseUrl) => {
      const response = await postJson(baseUrl, '/api/pialo/search/sessions/missing/messages', { query: 'needle' });
      expect(response.status).toBe(404);
      const payload: { error: { code: string } } = await response.json();
      expect(payload.error.code).toBe('SEARCH_TARGET_UNAVAILABLE');
    });
    await withServer(appWith(failing(new SearchCursorExpiredError('stale'))), async (baseUrl) => {
      const response = await postJson(baseUrl, '/api/pialo/search/conversations', {
        mode: 'roots',
        query: 'needle',
        scope: { kind: 'all' },
        lifecycle: 'active',
        role: 'any',
        cursor: 'stale',
      });
      expect(response.status).toBe(409);
      const payload: { error: { code: string } } = await response.json();
      expect(payload.error.code).toBe('SEARCH_CURSOR_EXPIRED');
    });
  });

  test('maps an unavailable source to 503 and an unexpected error to 500', async () => {
    await withServer(appWith(failing(new SearchUnavailableError('host is starting'))), async (baseUrl) => {
      const response = await postJson(baseUrl, '/api/pialo/search/conversations', {
        mode: 'roots',
        query: 'needle',
        scope: { kind: 'all' },
        lifecycle: 'active',
        role: 'any',
      });
      expect(response.status).toBe(503);
      const payload: { error: { code: string } } = await response.json();
      expect(payload.error.code).toBe('SEARCH_UNAVAILABLE');
    });
    await withServer(appWith(failing(new Error('boom'))), async (baseUrl) => {
      const response = await postJson(baseUrl, '/api/pialo/search/sessions/one/messages', { query: 'needle' });
      expect(response.status).toBe(500);
      const payload: { error: { code: string } } = await response.json();
      expect(payload.error.code).toBe('SEARCH_FAILED');
    });
  });

  test('aborts the index work when the request closes', async () => {
    let resolveStarted: () => void = () => {};
    const started = new Promise<void>((resolve) => { resolveStarted = resolve; });
    let resolveAborted: () => void = () => {};
    const aborted = new Promise<void>((resolve) => { resolveAborted = resolve; });
    const signals: AbortSignal[] = [];
    const app = appWith({
      searchConversations: (_input, signal) => new Promise((resolve) => {
        if (signal) signals.push(signal);
        resolveStarted();
        signal?.addEventListener('abort', () => {
          resolveAborted();
          resolve(emptyConversations);
        });
      }),
      searchSessionMessages: async () => emptyMessages,
    });
    await withServer(app, async (baseUrl) => {
      const controller = new AbortController();
      const pending = postJson(baseUrl, '/api/pialo/search/conversations', {
        mode: 'roots',
        query: 'needle',
        scope: { kind: 'all' },
        lifecycle: 'active',
        role: 'any',
      }, controller.signal);
      await started;
      controller.abort();
      await expect(pending).rejects.toBeDefined();
      await aborted;
      expect(signals[0]?.aborted).toBe(true);
    });
  });
});

function factsOf(): SessionSearchHostFacts {
  const sessions = [
    { sessionId: 'a', directory: '/project-a', title: 'Project A', updatedAt: 4, version: 'a1', parentSessionId: null },
    { sessionId: 'b', directory: '/project-b', title: 'Project B', updatedAt: 3, version: 'b1', parentSessionId: null },
    { sessionId: 'cli', directory: '/unregistered', title: 'Pi CLI', updatedAt: 2, version: 'c1', parentSessionId: null },
    { sessionId: 'other', directory: '/chats', title: 'Chat', updatedAt: 1, version: 'o1', parentSessionId: null },
  ];
  const transcripts = new Map([
    ['a', 'needle in project A'],
    ['b', 'needle in project B'],
    ['cli', 'needle in the CLI'],
    ['other', 'needle in chats'],
  ]);
  const classifications = new Map<string, { projectId: string | null; browsable: boolean; ok: boolean }>([
    ['/project-a', { projectId: 'pa', browsable: true, ok: true }],
    ['/project-b', { projectId: 'pb', browsable: true, ok: true }],
    ['/unregistered', { projectId: null, browsable: false, ok: true }],
    ['/chats', { projectId: null, browsable: true, ok: true }],
  ]);
  return {
    listSessions: async () => sessions,
    listSubagents: async () => [],
    readSession: async (directory, sessionId) => {
      void directory;
      const text = transcripts.get(sessionId);
      return text === undefined
        ? null
        : { messages: [{ role: 'user', content: text, timestamp: 1, entryId: `${sessionId}-1` }], version: 'v1' };
    },
    readSubagent: async () => null,
    archiveEntries: async () => ({ ok: true, entries: { b: 3 } }),
    classifyDirectory: async (directory) => classifications.get(directory) ?? { projectId: null, browsable: false, ok: true },
    findSession: async (sessionId) => sessions.find((session) => session.sessionId === sessionId) ?? null,
  };
}

function indexOf(): ReturnType<typeof createSessionSearchIndex> {
  const deps: SessionSearchDependencies = createSessionSearchSources(factsOf());
  return createSessionSearchIndex({ ...deps, waitMs: 5 });
}

async function roots(
  index: ReturnType<typeof createSessionSearchIndex>,
  scope: { kind: 'all' } | { kind: 'project'; projectId: string } | { kind: 'other' },
  lifecycle: 'active' | 'archived',
): Promise<SearchPage<ConversationSearchHit>> {
  const page = await index.searchConversations({ mode: 'roots', query: 'needle', scope, lifecycle, role: 'any' });
  // SAFETY: the roots mode always returns a page of conversation hits.
  return page as SearchPage<ConversationSearchHit>;
}

describe('session search range', () => {
  test('limits a project before paging and keeps archived sessions in their own lifecycle', async () => {
    const index = indexOf();
    const projectA = await roots(index, { kind: 'project', projectId: 'pa' }, 'active');
    expect(projectA.items.map((hit) => hit.root.sessionId)).toEqual(['a']);
    expect(projectA.items[0]?.childMatchTotal).toBe(0);

    const archivedB = await roots(index, { kind: 'all' }, 'archived');
    expect(archivedB.items.map((hit) => hit.root.sessionId)).toEqual(['b']);
  });

  test('treats managed chats as other and drops unregistered Pi CLI directories', async () => {
    const index = indexOf();
    const other = await roots(index, { kind: 'other' }, 'active');
    expect(other.items.map((hit) => hit.root.sessionId)).toEqual(['other']);
    const all = await roots(index, { kind: 'all' }, 'active');
    expect(all.items.map((hit) => hit.root.sessionId).sort()).toEqual(['a', 'other']);
  });

  test('does not expose snippets or counts from a session outside the requested project', async () => {
    const index = indexOf();
    const projectB = await roots(index, { kind: 'project', projectId: 'pb' }, 'active');
    const text = JSON.stringify(projectB);
    expect(text).not.toContain('project A');
    expect(text).not.toContain('CLI');
  });
});
