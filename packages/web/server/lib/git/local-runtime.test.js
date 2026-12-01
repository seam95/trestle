import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { registerGitRoutes } from './routes.js';
import { waitForActiveWorktreeBootstrap } from './service.js';
import { createWorktreeBootstrapStore } from './worktree-bootstrap-storage.js';

let api;
let repository;
let root;
const git = (...args) => execFileSync('git', args, { cwd: repository, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

beforeEach(() => {
  root = fs.mkdtempSync(path.join(process.env.PIALO_DATA_DIR, 'git-routes-'));
  vi.stubEnv('XDG_DATA_HOME', root);
  vi.stubEnv('GIT_CONFIG_GLOBAL', path.join(root, 'gitconfig'));
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  repository = path.join(root, 'repository');
  fs.mkdirSync(repository);
  git('init', '-b', 'main');
  git('config', 'user.name', 'Fixture Author');
  git('config', 'user.email', 'fixture@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(repository, 'example.txt'), 'before\n');
  git('add', 'example.txt');
  git('commit', '-m', 'Initial commit');
  const app = express();
  app.use(express.json());
  registerGitRoutes(app, { worktreeBootstrapStore: createWorktreeBootstrapStore({ filePath: path.join(root, 'bootstrap.json') }) });
  api = request(app);
});

afterEach(() => vi.unstubAllEnvs());

it('reads and commits local changes and creates a branch worktree through the default Git routes', async () => {
  fs.writeFileSync(path.join(repository, 'example.txt'), 'after\n');
  const query = { directory: repository };
  const status = await api.get('/api/git/status').query(query).expect(200);
  expect(status.body.files).toEqual([expect.objectContaining({ path: 'example.txt' })]);
  const diff = await api.get('/api/git/diff').query({ ...query, path: 'example.txt' }).expect(200);
  expect(diff.body.diff).toContain('+after');
  await api.post('/api/git/stage').query(query).send({ paths: ['example.txt'] }).expect(200);
  await api.post('/api/git/commit').query(query).send({ message: 'Save changes' }).expect(200);
  expect(git('log', '-1', '--format=%s')).toBe('Save changes');

  const worktree = await api.post('/api/git/worktrees').query(query)
    .send({ mode: 'new', branchName: 'review', startRef: 'main' }).expect(200);
  await waitForActiveWorktreeBootstrap(worktree.body.path);
  await api.get('/api/git/worktrees/bootstrap-status').query({ directory: worktree.body.path }).expect(200)
    .expect(({ body }) => expect(body.status).toBe('ready'));
  expect(fs.readFileSync(path.join(worktree.body.path, 'example.txt'), 'utf8')).toBe('after\n');
  const listed = await api.get('/api/git/worktrees').query(query).expect(200);
  expect(JSON.stringify(listed.body)).toContain('review');
});

it('plans a system fetch with local repository authority and rejects a changed remote', async () => {
  git('remote', 'add', 'origin', 'https://example.invalid/team/repository.git');
  const query = { directory: repository };
  await api.post('/api/git/managed-ssh-credentials').send({ operation: 'inventory' }).expect(200);
  const context = await api.get('/api/git/network-context').query(query).expect(200);
  const { repositoryId, bindingRevision, configRevision, remotes: [remote] } = context.body;
  const { transportMode, ...endpoint } = remote.fetch;
  const plan = await api.post('/api/git/network-operations').send({
    operation: 'fetch', fetchScope: 'remote', directory: repository,
    repositoryId, bindingRevision, configRevision, remote: { name: remote.name, endpoint }, transportMode,
  }).expect(201);
  expect(plan.body).toMatchObject({ state: 'planned', transport: { mode: 'system' } });

  git('remote', 'set-url', 'origin', 'https://example.invalid/team/another.git');
  const result = await api.post(`/api/git/network-operations/${plan.body.operationId}/execute`).send({}).expect(200);
  expect(result.body).toMatchObject({ state: 'conflicted', error: { code: 'STALE_CONFIG' } });
});

it('selects a managed key for SSH and system credentials for HTTPS using the same identity', async () => {
  git('remote', 'add', 'origin', 'git@example.invalid:team/repository.git');
  git('remote', 'set-url', '--push', 'origin', 'https://author@example.invalid/team/repository.git');
  const query = { directory: repository };
  const profile = await api.post('/api/git/identities').send({
    id: 'fixture-author', name: 'Fixture Author', userName: 'Selected Author', userEmail: 'selected@example.invalid',
    transport: 'ssh', sshCredentialId: 'ocgit:v1:ssh:fixture-key',
  }).expect(200);
  await api.post('/api/git/set-identity').query(query).send({ profileId: profile.body.id }).expect(200);
  expect(git('config', 'user.name')).toBe('Selected Author');
  const context = await api.get('/api/git/network-context').query(query).expect(200);
  expect(context.body.remotes).toEqual([{
    name: 'origin',
    fetch: { displayUrl: 'git@example.invalid:team/repository.git', fingerprint: expect.any(String), transportMode: 'managed' },
    push: { displayUrl: 'https://example.invalid/team/repository.git', fingerprint: expect.any(String), transportMode: 'system' },
  }]);
  await api.post('/api/git/set-identity').query(query).send({ profileId: 'global' }).expect(200);
  const reset = await api.get('/api/git/network-context').query(query).expect(200);
  expect(reset.body.remotes[0].fetch.transportMode).toBe('system');
});
