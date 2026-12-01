import { beforeEach, describe, expect, test } from 'bun:test';

import type { MessageSearchHit, SearchPage } from '@pialo/contracts';

import { createSessionSearchApi } from './sessionSearchApi';

import type { RuntimeFetchOptions } from '@/lib/runtime-fetch';

let nextResponse: () => Response | Promise<Response> = () => Response.json({});
let lastInit: RuntimeFetchOptions | undefined;
let lastUrl = '';

const api = createSessionSearchApi(async (url, init) => {
  lastUrl = url;
  lastInit = init;
  return nextResponse();
});
const { searchConversations, searchGroupMessages, searchSessionMessages } = api;

const messagePage: SearchPage<MessageSearchHit> = {
  coverage: { state: 'complete' },
  items: [],
  total: 0,
  nextCursor: null,
};

describe('session search API', () => {
  beforeEach(() => {
    nextResponse = () => Response.json({});
    lastInit = undefined;
    lastUrl = '';
  });

  test('parses a complete conversation page', async () => {
    const page = {
      coverage: { state: 'complete' },
      items: [{
        root: { sessionId: 'a', directory: '/repo', title: 'A' },
        archived: false,
        updatedAt: 1,
        bestParentMatch: null,
        parentMatchTotal: 0,
        childMatchTotal: 1,
        hasChildMatches: true,
      }],
      total: 1,
      nextCursor: null,
    };
    nextResponse = () => Response.json(page);
    const result = await searchConversations({ mode: 'roots', query: 'needle', scope: { kind: 'all' }, lifecycle: 'active', role: 'any' });
    expect(result.status).toBe('ok');
    expect(result.status === 'ok' ? result.page.items[0]?.root.sessionId : null).toBe('a');
    expect(lastUrl).toBe('/api/pialo/search/conversations');
  });

  test('maps the server error codes to distinct statuses', async () => {
    const cases: Array<[number, string, string]> = [
      [404, 'SEARCH_TARGET_UNAVAILABLE', 'target-unavailable'],
      [409, 'SEARCH_CURSOR_EXPIRED', 'stale'],
      [503, 'SEARCH_UNAVAILABLE', 'unavailable'],
      [500, 'SEARCH_FAILED', 'error'],
    ];
    for (const [status, code, expected] of cases) {
      nextResponse = () => Response.json({ error: { code } }, { status });
      const result = await searchConversations({ mode: 'roots', query: 'needle', scope: { kind: 'all' }, lifecycle: 'active', role: 'any' });
      expect(result.status).toBe(expected);
    }
  });

  test('treats a missing route and a 501 as an unsupported host', async () => {
    nextResponse = () => new Response('<html>not found</html>', { status: 404 });
    expect((await searchConversations({ mode: 'roots', query: 'needle', scope: { kind: 'all' }, lifecycle: 'active', role: 'any' })).status).toBe('unsupported');

    nextResponse = () => new Response('', { status: 501 });
    expect((await searchConversations({ mode: 'roots', query: 'needle', scope: { kind: 'all' }, lifecycle: 'active', role: 'any' })).status).toBe('unsupported');
  });

  test('an error never becomes an empty success', async () => {
    nextResponse = () => { throw new Error('offline'); };
    expect((await searchConversations({ mode: 'roots', query: 'needle', scope: { kind: 'all' }, lifecycle: 'active', role: 'any' })).status).toBe('error');

    nextResponse = () => Response.json({ unexpected: true });
    expect((await searchConversations({ mode: 'roots', query: 'needle', scope: { kind: 'all' }, lifecycle: 'active', role: 'any' })).status).toBe('error');
  });

  test('parses a group page and a single session page from their routes', async () => {
    nextResponse = () => Response.json(messagePage);
    const group = await searchGroupMessages({
      mode: 'group-messages',
      query: 'needle',
      scope: { kind: 'all' },
      lifecycle: 'active',
      role: 'any',
      rootSessionId: 'root',
      group: 'children',
    });
    expect(group.status).toBe('ok');

    const session = await searchSessionMessages('ses/slash', { query: 'needle' });
    expect(session.status).toBe('ok');
    expect(lastUrl).toBe('/api/pialo/search/sessions/ses%2Fslash/messages');
  });

  test('passes the abort signal through to the runtime fetch', async () => {
    nextResponse = () => Response.json(messagePage);
    const controller = new AbortController();
    await searchSessionMessages('one', { query: 'needle' }, controller.signal);
    expect(lastInit?.signal).toBe(controller.signal);
  });
});
