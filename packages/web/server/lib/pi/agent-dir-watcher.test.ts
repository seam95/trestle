import fs from 'node:fs/promises';
import { EventEmitter, once } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';

import { createAgentDirWatcher } from './agent-dir-watcher.js';

test('reloads both Pi files after another process replaces them', async () => {
  const agentDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tr-pi-watch-'));
  const modelsPath = path.join(agentDir, 'models.json');
  const settingsPath = path.join(agentDir, 'settings.json');
  const changes = new EventEmitter();
  const models = once(changes, 'models');
  const settings = once(changes, 'settings');
  const warnings: string[] = [];
  const watcher = createAgentDirWatcher({
    agentDir,
    onModelsChanged: async () => { changes.emit('models', await fs.readFile(modelsPath, 'utf8')); },
    onSettingsChanged: async () => { changes.emit('settings', await fs.readFile(settingsPath, 'utf8')); },
    log: { warn: (message) => { warnings.push(message); } },
  });
  try {
    await fs.writeFile(`${modelsPath}.tmp`, '{"providers":{"example":{"models":[{"id":"new-model"}]}}}');
    await fs.writeFile(`${settingsPath}.tmp`, '{"defaultProvider":"example","defaultModel":"new-model"}');
    await fs.rename(`${modelsPath}.tmp`, modelsPath);
    await fs.rename(`${settingsPath}.tmp`, settingsPath);
    expect(await models).toEqual(['{"providers":{"example":{"models":[{"id":"new-model"}]}}}']);
    expect(await settings).toEqual(['{"defaultProvider":"example","defaultModel":"new-model"}']);
    expect(warnings).toEqual([]);
  } finally {
    watcher.close();
    await fs.rm(agentDir, { recursive: true, force: true });
  }
});

test('observes a settings repair even when it restores the previous contents', async () => {
  const agentDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tr-pi-watch-'));
  const settingsPath = path.join(agentDir, 'settings.json');
  await fs.writeFile(settingsPath, '{"defaultProvider":"example","defaultModel":"model"}');
  const changes = new EventEmitter();
  const missing = once(changes, 'unreadable');
  const recovered = once(changes, 'recovered');
  const watcher = createAgentDirWatcher({
    agentDir,
    onModelsChanged: async () => {},
    onSettingsChanged: () => { changes.emit('recovered'); },
    onSettingsUnreadable: () => { changes.emit('unreadable'); },
    log: { warn: () => {} },
  });
  try {
    await fs.writeFile(settingsPath, '{');
    await missing;
    await fs.writeFile(settingsPath, '{"defaultProvider":"example","defaultModel":"model"}');
    await recovered;
  } finally {
    watcher.close();
    await fs.rm(agentDir, { recursive: true, force: true });
  }
});
