import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createScheduledTasksRuntime } from './runtime.js';

const tempDirs = [];
const makeProject = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-scheduled-runtime-'));
  tempDirs.push(root);
  return root;
};

afterEach(() => {
  for (const root of tempDirs.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

const task = (overrides = {}) => ({
  id: 'task-1',
  name: 'Daily digest',
  enabled: true,
  schedule: { kind: 'cron', cron: '0 9 * * *', timezone: 'UTC' },
  execution: { prompt: 'digest', providerID: 'openai', modelID: 'gpt-5' },
  state: { createdAt: 0, updatedAt: 0, lastStatus: 'idle' },
  ...overrides,
});

const createRuntime = (overrides = {}) => {
  const projectPath = overrides.projectPath ?? makeProject();
  const projectConfigRuntime = {
    listScheduledTasks: vi.fn(async () => [task()]),
    reconcileLoopTasks: vi.fn(async (_projectID, loops) => loops.map((loop) => task({ id: `loop:${loop.filePath}` }))),
    updateScheduledTaskStateIf: vi.fn(async () => ({ task: null, tasks: [task()], updated: false })),
    ...(overrides.projectConfigRuntime ?? {}),
  };
  const runtime = createScheduledTasksRuntime({
    projectConfigRuntime,
    listProjects: async () => [{ id: 'project-1', path: projectPath }],
    chatsScope: overrides.chatsScope ?? null,
    readSessionDirectory: overrides.readSessionDirectory ?? (async () => projectPath),
    isSessionArchived: overrides.isSessionArchived ?? (async () => false),
    resolvePrimaryWorktreeRoot: overrides.resolvePrimaryWorktreeRoot ?? null,
    ...overrides.executorOptions,
    logger: { warn: vi.fn() },
  });
  return { runtime, projectConfigRuntime, projectPath };
};

describe('scheduled task config runtime', () => {
  it('syncs a project through loop discovery without starting an executor', async () => {
    const { runtime, projectConfigRuntime, projectPath } = createRuntime();
    fs.mkdirSync(path.join(projectPath, '.agents', 'loops'), { recursive: true });
    fs.writeFileSync(path.join(projectPath, '.agents', 'loops', 'daily.md'), `---
name: daily
schedule: "0 9 * * *"
model: openai/gpt-5
enabled: true
---

Run it.
`);

    const tasks = await runtime.syncProject('project-1');
    expect(projectConfigRuntime.reconcileLoopTasks).toHaveBeenCalledWith(
      'project-1',
      expect.arrayContaining([expect.objectContaining({ filePath: path.join(projectPath, '.agents', 'loops', 'daily.md') })]),
    );
    expect(tasks).toHaveLength(1);
    expect(runtime.getStatus()).toMatchObject({
      hasEnabledScheduledTasks: true,
      hasRunningScheduledTasks: false,
      enabledScheduledTasksCount: 1,
      runningScheduledTasksCount: 0,
    });
  });

  it('lists JSON-configured tasks for the chats scope', async () => {
    const chatsScope = { id: 'chats-id', root: '/chats', contains: () => true, toStorageID: (id) => id };
    const { runtime } = createRuntime({ chatsScope });
    await expect(runtime.syncProject('chats-id')).resolves.toEqual([task()]);
  });

  it('returns a stable 503 for a manual run', async () => {
    const { runtime } = createRuntime();
    await expect(runtime.runNow('project-1', 'task-1')).resolves.toMatchObject({
      ok: false,
      statusCode: 503,
      reason: 'executor-unavailable',
    });
  });

  it('refuses manual dispatch while the scheduler is paused with a Pi host available', async () => {
    const { runtime, projectConfigRuntime } = createRuntime({
      executorOptions: {
        getPiHost: () => ({ generationId: 1, host: {} }),
        resolveSessionDefaults: async () => ({}),
        worktreeBridge: {},
        publishScheduledTaskRan: () => {},
      },
    });
    await runtime.pause();
    await expect(runtime.runNow('project-1', 'task-1')).resolves.toMatchObject({ ok: false, statusCode: 503 });
    expect(projectConfigRuntime.updateScheduledTaskStateIf).not.toHaveBeenCalled();
  });

  it('start syncs configured projects and stop clears them', async () => {
    const { runtime } = createRuntime({
      projectConfigRuntime: { reconcileLoopTasks: async () => [task()] },
    });
    await runtime.start();
    expect(runtime.getStatus().enabledScheduledTasksCount).toBe(1);
    runtime.stop();
    expect(runtime.getStatus().enabledScheduledTasksCount).toBe(0);
  });

  it('validates a targeted session inside the project', async () => {
    const projectPath = makeProject();
    const { runtime } = createRuntime({ projectPath, readSessionDirectory: async () => projectPath });
    await expect(runtime.validateTarget('project-1', 'ses_1234')).resolves.toEqual({ directory: projectPath });
  });

  it('rejects an archived, missing or foreign target', async () => {
    const projectPath = makeProject();
    const { runtime } = createRuntime({
      projectPath,
      readSessionDirectory: async () => '/other',
      isSessionArchived: async (sessionId) => sessionId === 'ses_archived',
    });
    await expect(runtime.validateTarget('project-1', 'bad id')).rejects.toMatchObject({ statusCode: 400 });
    await expect(runtime.validateTarget('project-1', 'ses_archived')).rejects.toMatchObject({ statusCode: 409 });
    await expect(runtime.validateTarget('project-1', 'ses_foreign')).rejects.toMatchObject({ statusCode: 409 });
  });

  it('filters eligible targets to the task project', async () => {
    const projectPath = makeProject();
    const { runtime } = createRuntime({ projectPath });
    await expect(runtime.listEligibleTargets('project-1', [
      { sessionId: 'ses_keep', directory: projectPath },
      { sessionId: 'ses_drop', directory: '/other' },
      { sessionId: '', directory: projectPath },
    ])).resolves.toEqual([{ sessionId: 'ses_keep', directory: projectPath }]);
  });
});
