import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { registerCommonRequestMiddleware } from '../server-frame/core-routes.js';
import { registerSessionProjectRoutes } from './session-directory.js';

const fixture = (overrides = {}) => {
  const projects = [{ id: 'kept', path: '/kept', label: 'Keep me' }];
  const deps = {
    validateDirectoryPath: async (directory) => ({ ok: true, directory }),
    resolveSessionDirectory: async () => '/outside',
    registerSessionProject: vi.fn(async (resolve) => {
      const project = await resolve(projects);
      if (!projects.some((entry) => entry.id === project.id)) projects.push(project);
      return project;
    }),
    ...overrides,
  };
  const app = express();
  registerCommonRequestMiddleware(app, { express });
  registerSessionProjectRoutes(app, deps);
  const adopt = (directory = '/outside') => request(app)
    .post('/api/projects/session-directory')
    .send({ sessionId: 'one', directory });
  return { projects, deps, adopt };
};

describe('session destination project registration', () => {
  it('registers an allowed destination once without activating it', async () => {
    const f = fixture();
    await f.adopt().expect(200);
    await f.adopt().expect(200);
    expect(f.projects.map((entry) => entry.path)).toEqual(['/kept', '/outside']);
    expect(f.projects[0].label).toBe('Keep me');
  });

  it('reuses a registered ancestor', async () => {
    const f = fixture({ resolveSessionDirectory: async () => '/kept/child' });
    const response = await f.adopt('/kept/child').expect(200);
    expect(response.body.project.id).toBe('kept');
    expect(f.projects).toHaveLength(1);
  });

  it('registers a sibling folder of a registered checkout as its own project', async () => {
    const f = fixture({ resolveSessionDirectory: async () => '/repo/tools' });
    f.projects.splice(0, 1, { id: 'app', path: '/repo/app' });
    const response = await f.adopt('/repo/tools').expect(200);
    expect(response.body.project.path).toBe('/repo/tools');
    expect(f.projects.map((entry) => entry.path)).toEqual(['/repo/app', '/repo/tools']);
  });

  it('reuses a project whose linked worktree root matches the destination', async () => {
    const emitWorktreeChanged = vi.fn();
    const f = fixture({
      resolveSessionDirectory: async () => '/worktrees/feature',
      linkedWorktreeRoot: async (directory) => (directory === '/worktrees/feature' ? '/kept' : null),
      emitWorktreeChanged,
    });
    const response = await f.adopt('/worktrees/feature').expect(200);
    expect(response.body.project.id).toBe('kept');
    expect(f.projects).toHaveLength(1);
    expect(emitWorktreeChanged).toHaveBeenCalledWith(expect.objectContaining({
      directories: ['/kept', '/worktrees/feature'],
    }));
  });

  it('refuses a session Pi does not know', async () => {
    const f = fixture({ resolveSessionDirectory: async () => null });
    await f.adopt().expect(404);
    expect(f.deps.registerSessionProject).not.toHaveBeenCalled();
  });

  it('refuses a directory that no longer matches the recorded session directory', async () => {
    const f = fixture({ resolveSessionDirectory: async () => '/new' });
    await f.adopt().expect(409);
    expect(f.deps.registerSessionProject).not.toHaveBeenCalled();
  });

  it('reports a failed write without registering the project', async () => {
    const f = fixture({ registerSessionProject: async () => { throw new Error('disk full'); } });
    await f.adopt().expect(503);
    expect(f.projects).toHaveLength(1);
  });

  it('rejects an invalid directory before touching the project registry', async () => {
    const f = fixture({ validateDirectoryPath: async () => ({ ok: false, error: 'missing' }) });
    await f.adopt().expect(400);
    expect(f.deps.registerSessionProject).not.toHaveBeenCalled();
  });
});
