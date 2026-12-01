import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { CatalogRefreshResult, WireJson } from '@pialo/contracts';

import { isRecord, isString } from '../shared/object-guards.js';
import { createImportRoutes } from './import-routes.js';
import { createMcpConfigRuntime } from './mcp-config.js';
import { createProjectTrustRuntime } from './project-trust.js';
import { discoverSkillCandidates, type SkillResourceInput } from './skills-governance.js';
import { createSkillsStore } from './skills-store.js';

let root = '';
let home = '';
let project = '';
let agent = '';
let data = '';

const writeSkill = (base: string, relative: string, name: string, body = 'Body.'): void => {
  const directory = path.join(base, relative);
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(
    path.join(directory, 'SKILL.md'),
    `---\nname: ${name}\ndescription: ${name} description\n---\n\n${body}\n`,
  );
};

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-import-routes-'));
  home = path.join(root, 'home');
  project = path.join(root, 'project');
  agent = path.join(root, 'agent');
  data = path.join(root, 'data');
  writeSkill(home, '.claude/skills/review', 'review');
  writeSkill(home, '.codex/skills/deploy', 'deploy');
  fs.mkdirSync(project, { recursive: true });
  fs.mkdirSync(agent, { recursive: true });
  fs.mkdirSync(data, { recursive: true });
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

interface TestScanView {
  scanId: string;
  candidates: Array<{ id: string; name: string }>;
}

const scanOf = (value: WireJson): TestScanView => {
  if (!isRecord(value) || !isString(value.scanId) || !Array.isArray(value.candidates)) {
    throw new Error('Unexpected scan result');
  }
  const candidates: Array<{ id: string; name: string }> = [];
  for (const candidate of value.candidates) {
    if (!isRecord(candidate)) continue;
    candidates.push({
      id: isString(candidate.id) ? candidate.id : '',
      name: isString(candidate.name) ? candidate.name : '',
    });
  }
  return { scanId: value.scanId, candidates };
};

const setup = () => {
  const trust = createProjectTrustRuntime({ dataDir: data });
  const skills = createSkillsStore({
    agentDir: agent,
    trust,
    candidatesFor: (directory) => {
      const resources: SkillResourceInput[] = [];
      const skillsDirectory = path.join(agent, 'skills');
      if (fs.existsSync(skillsDirectory)) {
        for (const entry of fs.readdirSync(skillsDirectory, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue;
          const candidate = path.join(skillsDirectory, entry.name, 'SKILL.md');
          if (fs.existsSync(candidate)) {
            resources.push({
              path: candidate,
              enabled: true,
              metadata: { source: 'auto', scope: 'user', origin: 'top-level', baseDir: agent },
            });
          }
        }
      }
      return discoverSkillCandidates({ cwd: directory ?? agent, agentDir: agent, resources });
    },
  });
  const refresh = vi.fn(async (): Promise<CatalogRefreshResult> => ({ completed: [], deferred: [], failed: [] }));
  const published = vi.fn();
  const routes = createImportRoutes({
    agentDir: agent,
    home,
    trust,
    skills,
    mcp: createMcpConfigRuntime({ dataDir: data, agentDir: agent, isProjectTrusted: (directory) => trust.isPiResourceTrusted(directory) }),
    refreshCatalog: refresh,
    publishCatalogChanged: published,
  });
  return { routes, trust, refresh, published };
};

describe('import routes', () => {
  test('scans supported tools and imports a selected user skill', async () => {
    const { routes, refresh, published } = setup();
    const scan = await routes.handleRequest('import.scanSkills', {});
    const candidates = scanOf(scan).candidates;
    const review = candidates.find((candidate) => candidate.name === 'review');
    expect(review).toBeDefined();

    const result = await routes.handleRequest('import.runSkills', {
      scanId: scanOf(scan).scanId,
      candidateIds: [review?.id ?? ''],
      scope: 'user',
    });
    expect(result).toMatchObject({
      imported: [{ name: 'review', scope: 'user' }],
      skipped: [],
      failed: [],
    });
    expect(fs.readFileSync(path.join(agent, 'skills', 'review', 'SKILL.md'), 'utf8')).toContain('review description');
    expect(refresh).toHaveBeenCalledWith('global', null);
    expect(published).toHaveBeenCalledWith('global', null);
  });

  test('imports a skill that is a top-level symlink without following links inside it', async () => {
    const library = path.join(root, 'library');
    writeSkill(library, 'linked', 'linked');
    fs.writeFileSync(path.join(library, 'linked', 'notes.txt'), 'inside');
    fs.writeFileSync(path.join(root, 'outside.txt'), 'outside');
    fs.symlinkSync(path.join(root, 'outside.txt'), path.join(library, 'linked', 'escape.txt'));
    fs.symlinkSync(path.join(library, 'linked'), path.join(home, '.claude/skills/linked'));

    const { routes } = setup();
    const scan = await routes.handleRequest('import.scanSkills', {});
    const entry = scanOf(scan).candidates.find((candidate) => candidate.name === 'linked');
    const result = await routes.handleRequest('import.runSkills', {
      scanId: scanOf(scan).scanId,
      candidateIds: [entry?.id ?? ''],
      scope: 'user',
    });
    expect(result).toMatchObject({ imported: [{ name: 'linked' }], skipped: [], failed: [] });
    expect(fs.readFileSync(path.join(agent, 'skills', 'linked', 'SKILL.md'), 'utf8')).toContain('linked description');
    expect(fs.readFileSync(path.join(agent, 'skills', 'linked', 'notes.txt'), 'utf8')).toBe('inside');
    expect(fs.existsSync(path.join(agent, 'skills', 'linked', 'escape.txt'))).toBe(false);
  });

  test('skips an existing target and reports a changed source', async () => {
    const { routes } = setup();
    writeSkill(agent, 'skills/review', 'review');
    const scan = await routes.handleRequest('import.scanSkills', {});
    const candidates = scanOf(scan).candidates;
    const review = candidates.find((candidate) => candidate.name === 'review');
    const deploy = candidates.find((candidate) => candidate.name === 'deploy');

    const result = await routes.handleRequest('import.runSkills', {
      scanId: scanOf(scan).scanId,
      candidateIds: [review?.id ?? '', deploy?.id ?? ''],
      scope: 'user',
    });
    expect(result).toMatchObject({
      skipped: [{ name: 'review' }],
      imported: [{ name: 'deploy' }],
    });

    const second = await routes.handleRequest('import.scanSkills', {});
    const secondCandidates = scanOf(second).candidates;
    const changed = secondCandidates.find((candidate) => candidate.name === 'review');
    fs.writeFileSync(
      path.join(home, '.claude/skills/review/SKILL.md'),
      '---\nname: review\ndescription: changed\n---\n\nChanged.\n',
    );
    const stale = await routes.handleRequest('import.runSkills', {
      scanId: scanOf(second).scanId,
      candidateIds: [changed?.id ?? ''],
      scope: 'user',
    });
    expect(stale).toMatchObject({ failed: [{ name: 'review' }] });
  });

  test('rejects a project import without trust and a scan from another client', async () => {
    const { routes, trust } = setup();
    writeSkill(project, '.claude/skills/project-skill', 'project-skill');
    const scan = await routes.handleRequest('import.scanSkills', { directory: project });
    const candidates = scanOf(scan).candidates;
    const entry = candidates.find((candidate) => candidate.name === 'project-skill');

    const blocked = await routes.handleRequest('import.runSkills', {
      scanId: scanOf(scan).scanId,
      candidateIds: [entry?.id ?? ''],
      scope: 'project',
      directory: project,
    });
    expect(blocked).toMatchObject({ failed: [{ name: 'project-skill' }] });

    trust.setPiResourceTrust(project, 'granted');
    const otherClient = await routes.handleRequest(
      'import.runSkills',
      { scanId: scanOf(scan).scanId, candidateIds: [entry?.id ?? ''], scope: 'project', directory: project },
      'another-client',
    );
    expect(otherClient).toMatchObject({ failed: [{ name: 'project-skill' }] });
  });

  test('rejects an attachment above the 2 MiB limit', async () => {
    fs.writeFileSync(path.join(home, '.claude/skills/review/big.bin'), Buffer.alloc(2 * 1024 * 1024 + 1));
    const { routes } = setup();
    const scan = await routes.handleRequest('import.scanSkills', {});
    const entry = scanOf(scan).candidates.find((candidate) => candidate.name === 'review');
    const result = await routes.handleRequest('import.runSkills', {
      scanId: scanOf(scan).scanId,
      candidateIds: [entry?.id ?? ''],
      scope: 'user',
    });
    expect(result).toMatchObject({ failed: [{ name: 'review' }] });
    expect(fs.existsSync(path.join(agent, 'skills', 'review'))).toBe(false);
  });

  test('rejects a project import from a scan without a project', async () => {
    const { routes, trust } = setup();
    trust.setPiResourceTrust(project, 'granted');
    const scan = await routes.handleRequest('import.scanSkills', {});
    const entry = scanOf(scan).candidates.find((candidate) => candidate.name === 'review');
    const result = await routes.handleRequest('import.runSkills', {
      scanId: scanOf(scan).scanId,
      candidateIds: [entry?.id ?? ''],
      scope: 'project',
      directory: project,
    });
    expect(result).toMatchObject({ failed: [{ name: 'review' }] });
  });

  test('scans and imports an external MCP server', async () => {
    fs.writeFileSync(path.join(home, '.claude.json'), `${JSON.stringify({
      mcpServers: { ext: { command: 'node', args: ['server.mjs'] } },
    }, null, 2)}\n`);
    const { routes, refresh } = setup();
    const scan = await routes.handleRequest('import.scanMcp', {});
    const entry = scanOf(scan).candidates.find((candidate) => candidate.name === 'ext');
    const result = await routes.handleRequest('import.runMcp', {
      scanId: scanOf(scan).scanId,
      candidateIds: [entry?.id ?? ''],
      scope: 'user',
    });
    expect(result).toMatchObject({ imported: [{ name: 'ext', scope: 'user' }], skipped: [], failed: [] });
    expect(fs.readFileSync(path.join(agent, 'mcp.json'), 'utf8')).toContain('server.mjs');
    expect(refresh).toHaveBeenCalledWith('global', null);
  });

  test('skips an existing MCP name and rejects project credentials', async () => {
    fs.writeFileSync(path.join(home, '.claude.json'), `${JSON.stringify({
      mcpServers: {
        ext: { command: 'node', args: ['server.mjs'] },
        secret: { command: 'node', args: ['x'], env: { TOKEN: 'plain' } },
      },
    }, null, 2)}\n`);
    fs.mkdirSync(path.join(project, '.pi'), { recursive: true });
    fs.writeFileSync(path.join(project, '.pi', 'mcp.json'), `${JSON.stringify({ mcpServers: { ext: { command: 'node' } } }, null, 2)}\n`);
    const { routes, trust } = setup();
    trust.setPiResourceTrust(project, 'granted');
    const scan = await routes.handleRequest('import.scanMcp', { directory: project });
    const candidates = scanOf(scan).candidates;
    const ext = candidates.find((candidate) => candidate.name === 'ext');
    const secret = candidates.find((candidate) => candidate.name === 'secret');
    const result = await routes.handleRequest('import.runMcp', {
      scanId: scanOf(scan).scanId,
      candidateIds: [ext?.id ?? '', secret?.id ?? ''],
      scope: 'project',
      directory: project,
    });
    expect(result).toMatchObject({
      skipped: [{ name: 'ext' }],
      failed: [{ name: 'secret' }],
    });
    expect(fs.readFileSync(path.join(project, '.pi', 'mcp.json'), 'utf8')).not.toContain('secret');
  });

  test('refuses a target directory that differs from the scan directory', async () => {
    const { routes } = setup();
    writeSkill(project, '.claude/skills/project-skill', 'project-skill');
    const scan = await routes.handleRequest('import.scanSkills', { directory: project });
    const candidates = scanOf(scan).candidates;
    const entry = candidates.find((candidate) => candidate.name === 'project-skill');
    const result = await routes.handleRequest('import.runSkills', {
      scanId: scanOf(scan).scanId,
      candidateIds: [entry?.id ?? ''],
      scope: 'project',
      directory: path.join(root, 'other'),
    });
    expect(result).toMatchObject({ failed: [{ name: 'project-skill' }] });
  });
});
