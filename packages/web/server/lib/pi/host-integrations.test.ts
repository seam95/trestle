import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test, vi } from 'vitest';

import type { PialoEventClient } from '../server-frame/pialo-events-routes.js';
import { createProjectIdFromPath } from '../projects/project-id.js';
import { createKnowledgeProjectResolver, createPlanShower } from './host-integrations.js';

// SAFETY: the shower only compares and stores the client object and hands it to the writer, which the test replaces.
const client = (): PialoEventClient => ({}) as PialoEventClient;

test('Chats keep their configured knowledge keys beneath an enclosing project', async () => {
  const project = await fs.mkdtemp(path.join(os.tmpdir(), 'tr-knowledge-owner-'));
  try {
    const actual = path.join(project, 'actual-chats');
    const configured = path.join(project, 'configured-chats');
    const legacy = path.join(project, 'legacy-chats');
    await fs.mkdir(actual);
    await fs.mkdir(legacy);
    await fs.symlink(actual, configured, 'junction');
    const resolve = createKnowledgeProjectResolver({
      readProjects: async () => [{ id: 'project', path: project }],
      resolvePrimaryWorktreeRoot: async () => null,
      chatsRoots: [configured, legacy],
    });
    expect(await resolve(path.join(await fs.realpath(actual), 'session'))).toBe(createProjectIdFromPath(configured));
    expect(await resolve(path.join(legacy, 'session'))).toBe(createProjectIdFromPath(legacy));
    expect(await resolve(path.join(project, 'other'))).toBe('project');
  } finally {
    await fs.rm(project, { recursive: true, force: true });
  }
});

test('a plan show request reaches every connected window and counts the deliveries', () => {
  const clients = new Set([client(), client()]);
  const writeSseEvent = vi.fn();
  const showPlan = createPlanShower({ getClients: () => clients, writeSseEvent });
  const request = { projectId: 'project-1', planId: 'p1', title: 'Plan one', directory: '/project', sessionId: 'ses_agent' };

  expect(showPlan(request)).toBe(2);
  expect(writeSseEvent).toHaveBeenCalledTimes(2);
  for (const [target] of writeSseEvent.mock.calls) {
    expect(clients.has(target)).toBe(true);
  }
  expect(writeSseEvent.mock.calls[0]?.[1]).toEqual({ type: 'pialo:plan-open-request', properties: request });
});

test('a window that throws on write is dropped and is not counted', () => {
  const healthy = client();
  const broken = client();
  const clients = new Set([broken, healthy]);
  const writeSseEvent = vi.fn((target: PialoEventClient) => {
    if (target === broken) throw new Error('socket hang up');
  });
  const showPlan = createPlanShower({ getClients: () => clients, writeSseEvent });

  expect(showPlan({ projectId: 'project-1', planId: 'p1', title: 'Plan one', directory: '/project', sessionId: 'ses_agent' })).toBe(1);
  expect([...clients]).toEqual([healthy]);
});

test('a plan show request with no window connected answers zero', () => {
  const showPlan = createPlanShower({ getClients: () => new Set<PialoEventClient>(), writeSseEvent: vi.fn() });

  expect(showPlan({ projectId: 'project-1', planId: 'p1', title: 'Plan one', directory: '/project', sessionId: 'ses_agent' })).toBe(0);
});
