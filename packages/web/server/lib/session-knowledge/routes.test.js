import { describe, expect, test } from 'bun:test';
import express from 'express';
import request from 'supertest';
import { registerSessionKnowledgeRoutes } from './routes.js';

const summary = { notes: [], plans: [], memory: { global: 0, project: 0 } };
const createApp = (overrides = {}) => {
  const app = express();
  registerSessionKnowledgeRoutes(app, {
    sessionKnowledgeRuntime: {
      sync: async () => true,
      collectSummary: async () => summary,
      collectSummaryForSession: async () => summary,
      setPin: async () => ({ notes: [], plans: [] }),
      resolveProject: async () => 'project-1',
      ...overrides,
    },
  });
  return app;
};

describe('session knowledge routes', () => {
  test('trims sync inputs and preserves optional, null and custom styles', async () => {
    const calls = [];
    const app = createApp({ sync: async (...args) => { calls.push(args); return true; } });
    for (const style of [undefined, null, ' custom ']) {
      const response = await request(app).post('/api/session-knowledge/sync').send({
        sessionId: ' session ', directory: ' /project ', responseStyleInstruction: style,
      });
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ synced: true });
    }
    expect(calls).toEqual([
      ['session', '/project', undefined, undefined],
      ['session', '/project', null, undefined],
      ['session', '/project', ' custom ', undefined],
    ]);

    const invalid = await request(app).post('/api/session-knowledge/sync')
      .send({ sessionId: 'session', directory: '/project', responseStyleInstruction: { text: 'invalid' } });
    expect(invalid.status).toBe(400);
  });

  test('passes parsed pins and rejects invalid ones', async () => {
    const calls = [];
    const app = createApp({ sync: async (...args) => { calls.push(args); return true; } });
    await request(app).post('/api/session-knowledge/sync').send({
      sessionId: 'session',
      directory: '/project',
      pins: { notes: ['note-1'] },
    });
    expect(calls).toEqual([['session', '/project', undefined, { notes: ['note-1'], plans: [] }]]);

    for (const pins of [{ notes: 'note-1' }, { plans: [1] }, { unknown: [] }]) {
      const response = await request(createApp()).post('/api/session-knowledge/sync')
        .send({ sessionId: 'session', directory: '/project', pins });
      expect(response.status).toBe(400);
    }
  });

  test('rejects invalid session ids, relative directories and an unknown project', async () => {
    for (const body of [
      { sessionId: null, directory: '/project' },
      { sessionId: 'a', directory: '/project' },
      { sessionId: '../escape', directory: '/project' },
      { sessionId: 'session', directory: 'relative/project' },
      { sessionId: 'session', directory: '/project\u0000suffix' },
    ]) {
      const response = await request(createApp()).post('/api/session-knowledge/sync').send(body);
      expect(response.status).toBe(400);
    }

    const unknown = await request(createApp({ sync: async () => false }))
      .post('/api/session-knowledge/sync')
      .send({ sessionId: 'session', directory: '/project' });
    expect(unknown.status).toBe(400);
    expect(unknown.body).toEqual({ error: 'Unknown session directory' });
  });

  test('selects the summary reader and returns 500 for a read failure', async () => {
    const calls = [];
    const app = createApp({
      collectSummary: async (...args) => { calls.push(args); return summary; },
      collectSummaryForSession: async (...args) => { calls.push(args); return summary; },
    });
    expect((await request(app).get('/api/session-knowledge/summary')).status).toBe(400);
    expect((await request(app).get('/api/session-knowledge/summary').query({ directory: ' /project ' })).body).toEqual(summary);
    expect((await request(app).get('/api/session-knowledge/summary').query({ directory: '/project', sessionId: ' session ' })).body).toEqual(summary);
    expect(calls).toEqual([['/project'], ['session', '/project']]);

    const failed = await request(createApp({
      collectSummaryForSession: async () => { throw new Error('unreadable'); },
    })).get('/api/session-knowledge/summary').query({ directory: '/project', sessionId: 'session' });
    expect(failed.status).toBe(500);
    expect(failed.body).toEqual({ error: 'unreadable' });
  });

  test('requires a boolean pin, a known directory and preserves unchecked failure messages', async () => {
    const pin = { sessionId: 'session', directory: ' /project ', id: ' constructor ', kind: 'note' };
    const calls = [];
    const app = createApp({ setPin: async (...args) => { calls.push(args); return { notes: ['constructor'], plans: [] }; } });
    expect((await request(app).post('/api/session-knowledge/pin').send({ ...pin, pinned: 'true' })).status).toBe(400);
    expect((await request(app).post('/api/session-knowledge/pin').send({ ...pin, pinned: false })).body)
      .toEqual({ pins: { notes: ['constructor'], plans: [] } });
    expect(calls).toEqual([['session', '/project', 'note', 'constructor', false]]);

    const unknown = await request(createApp({ resolveProject: async () => null }))
      .post('/api/session-knowledge/pin').send({ ...pin, pinned: true });
    expect(unknown.status).toBe(400);
    expect(unknown.body).toEqual({ error: 'Unknown session directory' });

    for (const failure of [null, 'failure', { message: 17 }, { message: '' }, new Error('failed')]) {
      const response = await request(createApp({ setPin: async () => { throw failure; } }))
        .post('/api/session-knowledge/pin').send({ ...pin, pinned: true });
      expect(response.status).toBe(500);
      expect(response.body).toEqual({ error: failure?.message ?? 'Unable to update pin' });
    }
  });
});
