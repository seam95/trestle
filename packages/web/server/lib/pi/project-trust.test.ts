import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { createProjectTrustRuntime, PI_TRUST_FILE } from './project-trust.js';
import { TOOL_SEARCH_PLUGIN_ID } from '@pialo/contracts';

let root = '';
let project = '';
let data = '';

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-trust-'));
  project = path.join(root, 'project');
  data = path.join(root, 'data');
  fs.mkdirSync(path.join(project, '.pi', 'skills', 'local'), { recursive: true });
  fs.writeFileSync(path.join(project, '.pi', 'skills', 'local', 'SKILL.md'), '# local\n');
  fs.mkdirSync(path.join(project, '.claude', 'skills', 'alias'), { recursive: true });
  fs.writeFileSync(path.join(project, '.claude', 'skills', 'alias', 'SKILL.md'), '# alias\n');
  fs.mkdirSync(data, { recursive: true });
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('project trust runtime', () => {
  test('summaries report pending pi resources including .pi/mcp.json and alias skills', () => {
    fs.writeFileSync(path.join(project, '.pi', 'mcp.json'), '{"mcpServers":{}}\n');
    const runtime = createProjectTrustRuntime({ dataDir: data });
    const summary = runtime.summary(project);
    expect(summary.piResourceTrust).toBe('untrusted');
    expect(summary.pendingPiResources).toContain('skills');
    expect(summary.pendingPiResources).toContain('mcp');
    expect(summary.pendingAliasSkills).toEqual(['alias']);
  });

  test('trust, alias trust and acknowledgements persist with 0600', () => {
    const runtime = createProjectTrustRuntime({ dataDir: data });
    runtime.setPiResourceTrust(project, 'granted');
    runtime.setAliasSkillTrust(project, true);
    runtime.acknowledgeAliasSkills(project, ['alias']);
    const summary = runtime.summary(project);
    expect(summary.piResourceTrust).toBe('granted');
    expect(summary.trusted).toBe(true);
    expect(summary.acknowledgedSkills).toEqual(['alias']);
    expect(summary.pendingPiResources).toHaveLength(0);
    expect(summary.pendingAliasSkills).toHaveLength(0);
    expect(fs.statSync(path.join(data, PI_TRUST_FILE)).mode & 0o777).toBe(0o600);
  });

  test('disabled packages are global and reversible', () => {
    const runtime = createProjectTrustRuntime({ dataDir: data });
    runtime.setPackageEnabled('npm:one', false);
    expect(runtime.isPackageEnabled('npm:one')).toBe(false);
    runtime.setPackageEnabled('npm:one', true);
    expect(runtime.isPackageEnabled('npm:one')).toBe(true);
  });

  test('the MCP plugin always reads as enabled and tool search ignores project overrides', () => {
    const runtime = createProjectTrustRuntime({ dataDir: data });
    runtime.setResourceEnabled(TOOL_SEARCH_PLUGIN_ID, 'project', project, false);
    runtime.setResourceEnabled('builtin:mcp', 'project', project, false);
    expect(runtime.isResourceEnabled(TOOL_SEARCH_PLUGIN_ID, project)).toBe(true);
    expect(runtime.isResourceEnabled('builtin:mcp', project)).toBe(true);

    runtime.setResourceEnabled(TOOL_SEARCH_PLUGIN_ID, 'global', null, false);
    expect(runtime.isResourceEnabled(TOOL_SEARCH_PLUGIN_ID)).toBe(false);
    expect(runtime.isResourceEnabled(TOOL_SEARCH_PLUGIN_ID, project)).toBe(false);
    runtime.setResourceEnabled(TOOL_SEARCH_PLUGIN_ID, 'global', null, true);
    expect(runtime.isResourceEnabled(TOOL_SEARCH_PLUGIN_ID, project)).toBe(true);

    fs.writeFileSync(path.join(data, PI_TRUST_FILE), `${JSON.stringify({
      version: 1,
      projects: { [project]: { piResourceTrust: 'granted', trusted: true, acknowledgedSkills: [], deferred: { piResources: [], aliasSkills: [] }, skillOverrides: {}, resourceOverrides: {} } },
      disabledPackages: [],
      globalDisabledSkills: [],
      disabledResources: ['builtin:mcp'],
    }, null, 2)}\n`);
    expect(runtime.isResourceEnabled('builtin:mcp')).toBe(true);
    expect(runtime.isResourceEnabled('builtin:mcp', project)).toBe(true);
  });

  test('a global resource switch clears the stale project override of the same id', () => {
    const runtime = createProjectTrustRuntime({ dataDir: data });
    const id = 'extension:/Users/me/.pi/agent/extensions/local.ts';
    runtime.setResourceEnabled(id, 'project', project, false);
    runtime.setResourceEnabled('extension:/other.ts', 'project', project, false);
    expect(runtime.isResourceEnabled(id, project)).toBe(false);

    runtime.setResourceEnabled(id, 'global', null, true);
    expect(runtime.isResourceEnabled(id, project)).toBe(true);
    expect(runtime.isResourceEnabled('extension:/other.ts', project)).toBe(false);
    // SAFETY: the trust file is written by this runtime with one record per project key.
    const stored = JSON.parse(fs.readFileSync(path.join(data, PI_TRUST_FILE), 'utf8')) as {
      projects: Record<string, { resourceOverrides: Record<string, boolean> }>;
    };
    expect(Object.values(stored.projects).map((record) => record.resourceOverrides)).toEqual([{ 'extension:/other.ts': false }]);
  });

  test('deferring the review hides pending items until a new one appears', () => {
    const runtime = createProjectTrustRuntime({ dataDir: data });
    expect(runtime.summary(project).deferred).toBe(false);

    // 推迟后立即隐藏，且对新建的 runtime 依然有效
    expect(runtime.deferTrustReview(project).deferred).toBe(true);
    expect(createProjectTrustRuntime({ dataDir: data }).summary(project).deferred).toBe(true);

    // 已推迟的项消失或减少不会重新提示
    fs.rmSync(path.join(project, '.claude'), { recursive: true, force: true });
    expect(runtime.summary(project).deferred).toBe(true);

    // 新的 pending 项让横幅重新出现
    fs.mkdirSync(path.join(project, '.pi', 'prompts'), { recursive: true });
    expect(runtime.summary(project).deferred).toBe(false);
  });

  test('loads a legacy trust file containing deferred.mcpServers and shares trust across linked worktrees', () => {
    const repo = path.join(root, 'repo');
    const worktree = path.join(root, 'repo-wt');
    fs.mkdirSync(path.join(repo, '.pi', 'skills', 'shared'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.pi', 'skills', 'shared', 'SKILL.md'), '# shared\n');
    execFileSync('git', ['init'], { cwd: repo });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: repo });
    execFileSync('git', ['add', '.'], { cwd: repo });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repo });
    execFileSync('git', ['worktree', 'add', '-b', 'wt', worktree], { cwd: repo });

    const realRepo = fs.realpathSync(repo);
    const realWorktree = fs.realpathSync(worktree);
    fs.writeFileSync(path.join(data, PI_TRUST_FILE), `${JSON.stringify({
      version: 1,
      projects: {
        [realRepo]: {
          piResourceTrust: 'untrusted',
          trusted: false,
          acknowledgedSkills: [],
          deferred: { piResources: ['skills'], aliasSkills: [], mcpServers: ['docs'] },
        },
      },
      disabledPackages: [],
    })}\n`);

    const runtime = createProjectTrustRuntime({ dataDir: data });
    expect(runtime.summary(worktree)).toMatchObject({
      directory: realWorktree,
      piResourceTrust: 'untrusted',
      deferred: true,
    });

    runtime.setPiResourceTrust(repo, 'granted');
    runtime.setProjectSkillEnabled(repo, 'user:skills/review/SKILL.md', false);
    expect(runtime.isPiResourceTrusted(worktree)).toBe(true);
    expect(runtime.summary(worktree).pendingPiResources).toEqual([]);
    expect(runtime.skillSwitches(worktree).skillOverrides).toEqual({
      'user:skills/review/SKILL.md': false,
    });
  });

  test('a trust file written before deferral reads as not deferred', () => {
    fs.writeFileSync(path.join(data, PI_TRUST_FILE), `${JSON.stringify({
      version: 1,
      projects: {
        [fs.realpathSync(project)]: {
          piResourceTrust: 'granted',
          trusted: true,
          acknowledgedSkills: [],
        },
      },
      disabledPackages: [],
    })}\n`);
    const summary = createProjectTrustRuntime({ dataDir: data }).summary(project);
    expect(summary.piResourceTrust).toBe('granted');
    expect(summary.deferred).toBe(false);
  });

  test('skill switches default to inherited and persist global and project scopes', () => {
    const runtime = createProjectTrustRuntime({ dataDir: data });
    const skillId = 'user:skills/review/SKILL.md';
    expect(runtime.skillSwitches(project)).toEqual({
      globalDisabledSkills: [],
      skillOverrides: {},
    });

    runtime.setGlobalSkillEnabled(skillId, false);
    expect(runtime.skillSwitches(project).globalDisabledSkills).toEqual([skillId]);

    // 项目覆写优先于全局默认，删除覆写后恢复继承
    runtime.setProjectSkillEnabled(project, skillId, true);
    expect(runtime.skillSwitches(project).skillOverrides).toEqual({ [skillId]: true });
    runtime.setProjectSkillEnabled(project, skillId, null);
    expect(runtime.skillSwitches(project).skillOverrides).toEqual({});

    // 持久化跨 runtime，另一个项目不受影响
    runtime.setProjectSkillEnabled(project, skillId, false);
    const reopened = createProjectTrustRuntime({ dataDir: data });
    expect(reopened.skillSwitches(project).skillOverrides).toEqual({ [skillId]: false });
    expect(reopened.skillSwitches(path.join(root, 'other')).skillOverrides).toEqual({});
  });

  test('skill switches read as empty from a trust file written before them', () => {
    fs.writeFileSync(path.join(data, PI_TRUST_FILE), `${JSON.stringify({
      version: 1,
      projects: {
        [fs.realpathSync(project)]: { piResourceTrust: 'granted', trusted: true, acknowledgedSkills: [] },
      },
      disabledPackages: [],
    })}\n`);
    const runtime = createProjectTrustRuntime({ dataDir: data });
    expect(runtime.skillSwitches(project)).toEqual({ globalDisabledSkills: [], skillOverrides: {} });
  });

  test('a symlinked trust file is refused', () => {
    const outside = path.join(root, 'outside.json');
    fs.writeFileSync(outside, '{"version":1,"projects":{},"disabledPackages":[]}\n');
    fs.symlinkSync(outside, path.join(data, PI_TRUST_FILE));
    const runtime = createProjectTrustRuntime({ dataDir: data });
    expect(() => runtime.summary(project)).toThrow(/regular file, not a symlink/);
  });
});
