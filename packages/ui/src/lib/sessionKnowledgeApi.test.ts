import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { setSessionProjectContextPin, syncSessionKnowledge } from './sessionKnowledgeApi';

let request: ReturnType<typeof spyOn<typeof globalThis, 'fetch'>> | null = null;
const requests: Array<{ path: string; body: unknown }> = [];

const captureWrites = (): void => {
  request = spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const path = new URL(input instanceof Request ? input.url : String(input), 'http://app.test').pathname;
    requests.push({ path, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (path === '/api/session-knowledge/sync') return Response.json({ synced: true });
    return Response.json({ recorded: true, pins: { notes: ['note-1'], plans: [] } });
  });
};

afterEach(() => {
  request?.mockRestore();
  request = null;
  requests.length = 0;
});

describe('session knowledge writes', () => {
  test('distinguishes an omitted, set and cleared response style', async () => {
    captureWrites();
    await syncSessionKnowledge('/repo', 'session-1');
    await syncSessionKnowledge('/repo', 'session-1', 'Keep replies short.');
    await syncSessionKnowledge('/repo', 'session-1', null);
    expect(requests).toEqual([
      { path: '/api/session-knowledge/sync', body: { directory: '/repo', sessionId: 'session-1' } },
      { path: '/api/session-knowledge/sync', body: { directory: '/repo', sessionId: 'session-1', responseStyleInstruction: 'Keep replies short.' } },
      { path: '/api/session-knowledge/sync', body: { directory: '/repo', sessionId: 'session-1', responseStyleInstruction: null } },
    ]);
  });

  test('writes a pin for the requested session and returns the server pins', async () => {
    captureWrites();
    expect(await setSessionProjectContextPin('/repo', 'session-1', 'note', 'note-1', true)).toEqual({ notes: ['note-1'], plans: [] });
    expect(requests).toEqual([
      { path: '/api/session-knowledge/pin', body: { directory: '/repo', sessionId: 'session-1', kind: 'note', id: 'note-1', pinned: true } },
    ]);
  });

  test('sends draft pins with a sync and rejects a refused sync', async () => {
    captureWrites();
    await syncSessionKnowledge('/repo', 'session-1', undefined, undefined, { notes: ['note-1'], plans: ['plan-1'] });
    expect(requests).toEqual([
      {
        path: '/api/session-knowledge/sync',
        body: { directory: '/repo', sessionId: 'session-1', pins: { notes: ['note-1'], plans: ['plan-1'] } },
      },
    ]);

    request?.mockRestore();
    request = spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{}', { status: 500 }));
    await expect(syncSessionKnowledge('/repo', 'session-1', undefined, undefined, { notes: ['note-1'] }))
      .rejects.toThrow('Session knowledge sync failed (500)');
  });
});

test('a summary read while a pin is written is not served from the cache afterwards', async () => {
  const { fetchSessionKnowledgeSummary } = await import('./sessionKnowledgeApi');
  let pinned = false;
  let releasePin!: () => void;
  const pinWritten = new Promise<void>((resolve) => { releasePin = resolve; });
  let summaryReads = 0;
  request = spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const pathname = new URL(input instanceof Request ? input.url : String(input), 'http://app.test').pathname;
    if (pathname === '/api/session-knowledge/pin') {
      await pinWritten;
      pinned = true;
      return Response.json({ pins: { notes: [], plans: ['p1'] } });
    }
    summaryReads += 1;
    return Response.json({ notes: [], plans: pinned ? [{ id: 'p1', title: 'Plan' }] : [] });
  });

  const write = setSessionProjectContextPin('/pin-cache', 'ses_1', 'plan', 'p1', true);
  expect((await fetchSessionKnowledgeSummary('/pin-cache', 'ses_1'))?.plans).toEqual([]);
  releasePin();
  await write;
  expect((await fetchSessionKnowledgeSummary('/pin-cache', 'ses_1'))?.plans.map((plan) => plan.id)).toEqual(['p1']);
  expect(summaryReads).toBe(2);
});

test('a failed summary read is distinct from an empty summary', async () => {
  const { fetchSessionKnowledgeSummary } = await import('./sessionKnowledgeApi');
  request = spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{}', { status: 500 }));
  expect(await fetchSessionKnowledgeSummary('/summary-failure', 'ses_1')).toBeNull();
});

test('an incomplete successful summary is discarded and can be fetched again', async () => {
  const { fetchSessionKnowledgeSummary } = await import('./sessionKnowledgeApi');
  request = spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json({ notes: [] }))
    .mockResolvedValueOnce(Response.json({ notes: [], plans: [{ id: 'p1', title: 'Plan' }] }));

  expect(await fetchSessionKnowledgeSummary('/incomplete-summary', 'ses_1')).toBeNull();
  expect((await fetchSessionKnowledgeSummary('/incomplete-summary', 'ses_1'))?.plans.map((plan) => plan.id)).toEqual(['p1']);
});
