import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { loadSkills } from '@earendil-works/pi-coding-agent';
import type { SkillImportTool } from '@pialo/contracts';

import type { SkillImportSource } from '@pialo/contracts';

export interface SkillScanCandidateInternal {
  name: string;
  description: string;
  tool: SkillImportTool;
  source: string;
  path: string;
  entryPath: string;
  baseDir: string;
  version: string;
}

export interface ExternalSkillScanResult {
  sources: SkillImportSource[];
  candidates: SkillScanCandidateInternal[];
}

export interface ScanExternalSkillsOptions {
  home?: string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
}

const MAX_CANDIDATES_PER_SOURCE = 128;

interface SourceRoot {
  tool: SkillImportTool;
  label: string;
  root: string;
}

function isRegularFile(filePath: string): boolean {
  try {
    return fs.lstatSync(filePath).isFile();
  } catch {
    return false;
  }
}

function entryTarget(
  entry: fs.Dirent,
  full: string,
): Pick<fs.Stats, 'isDirectory' | 'isFile'> | null {
  if (!entry.isSymbolicLink()) return entry;
  try {
    return fs.statSync(full);
  } catch {
    return null;
  }
}

function redactPath(filePath: string, home: string): string {
  if (filePath === home) return '~';
  if (filePath.startsWith(`${home}${path.sep}`)) return `~${filePath.slice(home.length)}`;
  return filePath;
}

function pluginRoots(claudeHome: string): string[] {
  const plugins = path.join(claudeHome, 'plugins');
  try {
    return fs.readdirSync(plugins, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(plugins, entry.name, 'skills'))
      .filter((candidate) => fs.existsSync(candidate));
  } catch {
    return [];
  }
}

function sourceRoots(options: ScanExternalSkillsOptions): SourceRoot[] {
  const home = options.home ?? os.homedir();
  const env = options.env ?? process.env;
  const claudeHome = env.CLAUDE_CONFIG_DIR ?? path.join(home, '.claude');
  const codexHome = env.CODEX_HOME ?? path.join(home, '.codex');
  const copilotHome = env.COPILOT_CONFIG_DIR ?? path.join(home, '.copilot');
  const geminiHome = env.GEMINI_CONFIG_DIR ?? path.join(home, '.gemini');
  const cwd = options.cwd;

  const roots: SourceRoot[] = [
    { tool: 'claude-code', label: 'Claude Code', root: path.join(claudeHome, 'skills') },
    ...pluginRoots(claudeHome).map((root): SourceRoot => ({ tool: 'claude-plugin', label: 'Claude plugins', root })),
    { tool: 'codex', label: 'Codex', root: path.join(codexHome, 'skills') },
    { tool: 'copilot', label: 'Copilot', root: path.join(copilotHome, 'skills') },
    { tool: 'gemini', label: 'Gemini', root: path.join(geminiHome, 'skills') },
    { tool: 'agents', label: '.agents', root: path.join(home, '.agents', 'skills') },
  ];
  if (cwd !== undefined) {
    roots.push(
      { tool: 'project-claude', label: 'Project .claude', root: path.join(cwd, '.claude', 'skills') },
      { tool: 'project-copilot', label: 'Project .github', root: path.join(cwd, '.github', 'skills') },
      { tool: 'project-gemini', label: 'Project .gemini', root: path.join(cwd, '.gemini', 'skills') },
    );
  }
  return roots.filter((entry) => fs.existsSync(entry.root));
}

export function scanExternalSkillSources(options: ScanExternalSkillsOptions = {}): ExternalSkillScanResult {
  const home = options.home ?? os.homedir();
  const seen = new Set<string>();
  const candidates: SkillScanCandidateInternal[] = [];
  const sources: SkillImportSource[] = [];
  const merged = new Map<SkillImportTool, { label: string; path: string; count: number; error?: string }>();

  for (const source of sourceRoots(options)) {
    const current = merged.get(source.tool) ?? { label: source.label, path: redactPath(source.root, home), count: 0 };
    let error: string | undefined;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(source.root, { withFileTypes: true });
    } catch {
      error = `Cannot read ${redactPath(source.root, home)}`;
      merged.set(source.tool, { ...current, error: current.error ?? error });
      continue;
    }
    const add = (entryPath: string, baseDir: string, linkedEntry = false): void => {
      if (current.count >= MAX_CANDIDATES_PER_SOURCE) return;
      if (!isRegularFile(entryPath)) {
        if (!linkedEntry) return;
        try {
          if (!fs.statSync(entryPath).isFile()) return;
        } catch {
          return;
        }
      }
      let realPath: string;
      try {
        realPath = fs.realpathSync(entryPath);
      } catch {
        return;
      }
      if (seen.has(realPath)) return;
      const loaded = loadSkills({
        cwd: source.root,
        agentDir: source.root,
        skillPaths: [entryPath],
        includeDefaults: false,
      }).skills[0];
      if (!loaded) return;
      let version: string;
      try {
        const stat = fs.statSync(entryPath);
        version = `${stat.mtimeMs}:${stat.size}`;
      } catch {
        return;
      }
      seen.add(realPath);
      current.count += 1;
      candidates.push({
        name: loaded.name,
        description: loaded.description,
        tool: source.tool,
        source: source.label,
        path: redactPath(entryPath, home),
        entryPath,
        baseDir,
        version,
      });
    };

    const rootEntry = path.join(source.root, 'SKILL.md');
    if (isRegularFile(rootEntry)) add(rootEntry, source.root);
    for (const entry of entries) {
      if (current.count >= MAX_CANDIDATES_PER_SOURCE) break;
      if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'SKILL.md') continue;
      const full = path.join(source.root, entry.name);
      const target = entryTarget(entry, full);
      if (target === null) continue;
      if (target.isDirectory()) {
        const skillFile = path.join(full, 'SKILL.md');
        if (isRegularFile(skillFile)) add(skillFile, full);
      } else if (target.isFile() && entry.name.endsWith('.md')) {
        add(full, source.root, entry.isSymbolicLink());
      }
    }
    merged.set(source.tool, current);
  }

  for (const [tool, entry] of merged) {
    const source: SkillImportSource = {
      tool,
      label: entry.label,
      path: entry.path,
      count: entry.count,
    };
    if (entry.error !== undefined) source.error = entry.error;
    sources.push(source);
  }
  return { sources, candidates };
}
