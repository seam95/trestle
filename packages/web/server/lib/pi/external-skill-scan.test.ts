import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { scanExternalSkillSources } from './external-skill-scan.js';

let root = '';
let home = '';
let project = '';

const writeSkill = (base: string, relative: string, name: string, body = 'Body.'): void => {
  const directory = path.join(base, relative);
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(
    path.join(directory, 'SKILL.md'),
    `---\nname: ${name}\ndescription: ${name} description\n---\n\n${body}\n`,
  );
};

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-skill-scan-'));
  home = path.join(root, 'home');
  project = path.join(root, 'project');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(project, { recursive: true });
  writeSkill(home, '.claude/skills/claude-skill', 'claude-skill');
  writeSkill(home, '.claude/plugins/plugin-a/skills/plugin-skill', 'plugin-skill');
  writeSkill(home, '.copilot/skills/copilot-skill', 'copilot-skill');
  writeSkill(home, '.gemini/skills/gemini-skill', 'gemini-skill');
  writeSkill(home, '.agents/skills/agents-skill', 'agents-skill');
  fs.mkdirSync(path.join(home, '.codex/skills'), { recursive: true });
  fs.writeFileSync(
    path.join(home, '.codex/skills/codex-skill.md'),
    '---\nname: codex-skill\ndescription: codex-skill description\n---\n\nBody.\n',
  );
  writeSkill(project, '.claude/skills/project-claude', 'project-claude');
  writeSkill(project, '.github/skills/project-copilot', 'project-copilot');
  writeSkill(project, '.gemini/skills/project-gemini', 'project-gemini');
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('external skill scan', () => {
  test('discovers supported tools, bare files and project directories', () => {
    const result = scanExternalSkillSources({ home, cwd: project });
    const names = result.candidates.map((candidate) => candidate.name).sort();
    expect(names).toEqual([
      'agents-skill',
      'claude-skill',
      'codex-skill',
      'copilot-skill',
      'gemini-skill',
      'plugin-skill',
      'project-claude',
      'project-copilot',
      'project-gemini',
    ]);
    const codex = result.candidates.find((candidate) => candidate.name === 'codex-skill');
    expect(codex?.entryPath.endsWith('codex-skill.md')).toBe(true);
    expect(result.sources.map((source) => source.tool)).toContain('claude-plugin');
    expect(result.sources.every((source) => source.error === undefined)).toBe(true);
  });

  test('respects tool config directory variables and deduplicates real paths', () => {
    const customClaude = path.join(root, 'custom-claude');
    writeSkill(customClaude, 'skills/custom-skill', 'custom-skill');
    fs.symlinkSync(path.join(home, '.agents/skills'), path.join(project, 'linked-skills'));

    const result = scanExternalSkillSources({
      home,
      cwd: project,
      env: { ...process.env, CLAUDE_CONFIG_DIR: customClaude },
    });
    const names = result.candidates.map((candidate) => candidate.name);
    expect(names).toContain('custom-skill');
    expect(names.filter((name) => name === 'agents-skill')).toHaveLength(1);
    expect(result.candidates.every((candidate) => !('content' in candidate))).toBe(true);
  });

  test('caps each source at 128 entries and isolates a broken source', () => {
    const many = path.join(root, 'many');
    for (let index = 0; index < 130; index += 1) {
      writeSkill(many, `skill-${index}`, `skill-${index}`);
    }
    fs.mkdirSync(path.join(home, '.claude/plugins/big'), { recursive: true });
    fs.symlinkSync(many, path.join(home, '.claude/plugins/big/skills'));
    const broken = path.join(home, '.copilot/skills-broken');
    fs.mkdirSync(broken, { recursive: true });
    fs.writeFileSync(path.join(broken, 'bad.md'), 'not frontmatter');

    const result = scanExternalSkillSources({ home, cwd: project });
    const pluginSource = result.sources.find((source) => source.tool === 'claude-plugin');
    expect(pluginSource?.count).toBeLessThanOrEqual(128);
    expect(result.sources.find((source) => source.tool === 'claude-code')?.count).toBe(1);
  });

  test('follows a top-level symlinked skill directory and keeps the rest', () => {
    writeSkill(root, 'linked-skill', 'linked-skill');
    fs.symlinkSync(path.join(root, 'linked-skill'), path.join(home, '.claude/skills/linked-skill'));

    const result = scanExternalSkillSources({ home, cwd: project });
    const names = result.candidates.map((candidate) => candidate.name);
    expect(names).toContain('linked-skill');
    expect(names).toContain('claude-skill');
  });

  test('follows a top-level linked markdown file', () => {
    fs.writeFileSync(
      path.join(root, 'linked-skill.md'),
      '---\nname: linked-file\ndescription: linked-file description\n---\n\nBody.\n',
    );
    fs.symlinkSync(path.join(root, 'linked-skill.md'), path.join(home, '.codex/skills/linked-file.md'));

    const result = scanExternalSkillSources({ home, cwd: project });
    expect(result.candidates.map((candidate) => candidate.name)).toContain('linked-file');
  });

  test('ignores a dangling link and a linked SKILL.md', () => {
    fs.symlinkSync(path.join(root, 'missing'), path.join(home, '.claude/skills/dangling'));
    writeSkill(root, 'entry-target', 'entry-target');
    const linkedEntry = path.join(home, '.claude/skills/linked-entry');
    fs.mkdirSync(linkedEntry, { recursive: true });
    fs.symlinkSync(path.join(root, 'entry-target/SKILL.md'), path.join(linkedEntry, 'SKILL.md'));
    fs.writeFileSync(
      path.join(root, 'loose.md'),
      '---\nname: loose\ndescription: loose description\n---\n\nBody.\n',
    );
    fs.symlinkSync(path.join(root, 'loose.md'), path.join(home, '.claude/skills/SKILL.md'));

    const result = scanExternalSkillSources({ home, cwd: project });
    const names = result.candidates.map((candidate) => candidate.name);
    expect(names).not.toContain('entry-target');
    expect(names).not.toContain('loose');
    expect(names).toContain('claude-skill');
  });
});
