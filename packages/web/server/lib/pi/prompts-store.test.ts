import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { createProjectTrustRuntime } from './project-trust.js';
import { createPromptsStore, type PromptCandidate } from './prompts-store.js';

let root = '';
let project = '';
let agent = '';
let data = '';

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-prompts-store-'));
  project = path.join(root, 'project');
  agent = path.join(root, 'agent');
  data = path.join(root, 'data');
  const write = (directory: string, file: string, description: string): void => {
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(
      path.join(directory, file),
      `---\ndescription: ${description}\nargument-hint: "<file>"\n---\n\nReview $1 with $@.\n`,
    );
  };
  write(path.join(agent, 'prompts'), 'review.md', 'Review changes');
  write(path.join(project, '.pi', 'prompts'), 'deploy.md', 'Deploy the app');
  fs.mkdirSync(data, { recursive: true });
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const candidatesFor = (directory?: string): PromptCandidate[] => {
  const candidates: PromptCandidate[] = [];
  const normalized = directory === undefined ? undefined : fs.realpathSync(directory);
  const add = (filePath: string, scope: 'user' | 'project', readOnly: boolean): void => {
    if (!fs.existsSync(filePath)) return;
    const name = path.basename(filePath, '.md');
    candidates.push({
      id: scope === 'user'
        ? `user:${path.relative(agent, filePath).split(path.sep).join('/')}`
        : `project:${path.relative(normalized ?? '', filePath).split(path.sep).join('/')}`,
      name,
      description: '',
      path: filePath,
      scope,
      readOnly,
    });
  };
  const userDirectory = path.join(agent, 'prompts');
  if (fs.existsSync(userDirectory)) {
    for (const file of fs.readdirSync(userDirectory).filter((entry) => entry.endsWith('.md'))) {
      add(path.join(userDirectory, file), 'user', false);
    }
  }
  if (normalized !== undefined) {
    const projectDirectory = path.join(normalized, '.pi', 'prompts');
    if (fs.existsSync(projectDirectory)) {
      for (const file of fs.readdirSync(projectDirectory).filter((entry) => entry.endsWith('.md'))) {
        add(path.join(projectDirectory, file), 'project', false);
      }
    }
  }
  return candidates;
};

const store = () => {
  const trust = createProjectTrustRuntime({ dataDir: data });
  return { trust, prompts: createPromptsStore({ agentDir: agent, trust, candidatesFor }) };
};

describe('prompts store', () => {
  test('lists user and project templates with read versions', async () => {
    const { prompts } = store();
    const snapshot = await prompts.list(project);
    expect(snapshot.directory).toBe(fs.realpathSync(project));
    expect(snapshot.prompts.map((prompt) => prompt.name).sort()).toEqual(['deploy', 'review']);
    expect(snapshot.prompts.find((prompt) => prompt.name === 'review')?.readOnly).toBe(false);

    const document = await prompts.read({ id: 'user:prompts/review.md', directory: project });
    expect(document.content).toContain('Review $1 with $@.');
    expect(document.metadata.mtimeMs).toBeGreaterThan(0);
  });

  test('creates a template and refuses a duplicate name', async () => {
    const { prompts } = store();
    const created = await prompts.save({
      mode: 'create',
      scope: 'user',
      name: 'explain',
      content: '---\ndescription: Explain code\n---\n\nExplain $1.\n',
    });
    expect(created.document.id).toBe('user:prompts/explain.md');
    expect(fs.readFileSync(path.join(agent, 'prompts', 'explain.md'), 'utf8')).toContain('Explain $1.');

    await expect(prompts.save({
      mode: 'create',
      scope: 'user',
      name: 'explain',
      content: '---\ndescription: Duplicate\n---\n\nOther.\n',
    })).rejects.toThrow(/already exists/);
  });

  test('rejects a stale edit and leaves the file intact', async () => {
    const { prompts } = store();
    const original = await prompts.read({ id: 'user:prompts/review.md', directory: project });
    await expect(prompts.save({
      mode: 'edit',
      id: original.id,
      directory: project,
      content: 'changed',
      expectedMtimeMs: original.metadata.mtimeMs - 1,
    })).rejects.toMatchObject({ code: 'SESSION_CONFLICT' });
    expect(fs.readFileSync(original.metadata.path, 'utf8')).toBe(original.content);
  });

  test('keeps package templates read-only and rejects unknown ids', async () => {
    const packageRoot = path.join(root, 'pkg');
    const packagePrompt = path.join(packageRoot, 'prompts', 'lint.md');
    fs.mkdirSync(path.dirname(packagePrompt), { recursive: true });
    fs.writeFileSync(packagePrompt, '---\ndescription: Package lint\n---\n\nLint.\n');
    const trust = createProjectTrustRuntime({ dataDir: data });
    const prompts = createPromptsStore({
      agentDir: agent,
      trust,
      candidatesFor: () => [{
        id: 'package:npm:toolkit:prompts/lint.md',
        name: 'lint',
        description: 'Package lint',
        path: packagePrompt,
        scope: 'user',
        readOnly: true,
        packageSource: 'npm:toolkit',
      }],
    });

    const snapshot = await prompts.list(project);
    expect(snapshot.prompts[0]?.readOnly).toBe(true);
    expect((await prompts.read({ id: 'package:npm:toolkit:prompts/lint.md', directory: project })).content).toContain('Lint.');
    await expect(prompts.save({
      mode: 'edit',
      id: 'package:npm:toolkit:prompts/lint.md',
      directory: project,
      content: 'changed',
      expectedMtimeMs: 1,
    })).rejects.toThrow(/read-only/);
    await expect(prompts.remove({ id: 'user:prompts/missing.md', directory: project, expectedMtimeMs: 1 }))
      .rejects.toThrow(/Unknown prompt/);
  });

  test('enforces the 128 KiB bound and project trust', async () => {
    const { trust, prompts } = store();
    const limit = 128 * 1024;
    const prefix = '---\ndescription: Big\n---\n\n';
    const exact = prefix + 'x'.repeat(limit - Buffer.byteLength(prefix));
    await expect(prompts.save({ mode: 'create', scope: 'user', name: 'big', content: exact })).resolves.toBeDefined();
    await expect(prompts.save({
      mode: 'create',
      scope: 'user',
      name: 'too-big',
      content: `${prefix}${'x'.repeat(limit)}`,
    })).rejects.toThrow(/128 KiB/);

    const projectDocument = await prompts.read({ id: 'project:.pi/prompts/deploy.md', directory: project });
    trust.setPiResourceTrust(project, 'untrusted');
    await expect(prompts.save({
      mode: 'edit',
      id: 'project:.pi/prompts/deploy.md',
      directory: project,
      content: 'changed',
      expectedMtimeMs: projectDocument.metadata.mtimeMs,
    })).rejects.toThrow(/trusted/);
  });
});
