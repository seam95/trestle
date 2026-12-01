import fs from 'node:fs';
import path from 'node:path';

import type { PiResourceTrust, ProjectTrustSummary } from '@pialo/contracts';
import { SUBAGENTS_PLUGIN_ID, SUBSESSIONS_PLUGIN_ID, TOOL_SEARCH_PLUGIN_ID } from '@pialo/contracts';

import { isBoolean, isRecord, isString, stringArrayOf } from '../shared/object-guards.js';
import { writeFileAtomicSync } from '../shared/atomic-write.js';
import { PiHostError } from './errors.js';
import { samePackage } from './packages-identity.js';
import { normalizeDirectory, resolveProjectStorageDirectory } from './project-directory.js';

export const PI_TRUST_FILE = 'pi-trust.json';

interface DeferredTrustReview {
  piResources: string[];
  aliasSkills: string[];
}

interface ProjectTrustRecord {
  piResourceTrust: PiResourceTrust;
  trusted: boolean;
  acknowledgedSkills: string[];
  deferred: DeferredTrustReview;
  skillOverrides: Record<string, boolean>;
  resourceOverrides: Record<string, boolean>;
}

interface PiTrustData {
  version: 1;
  projects: Record<string, ProjectTrustRecord>;
  disabledPackages: string[];
  globalDisabledSkills: string[];
  disabledResources: string[];
  subsessionsSplitMigrated?: boolean;
}

function emptyProject(): ProjectTrustRecord {
  return {
    piResourceTrust: 'untrusted',
    trusted: false,
    acknowledgedSkills: [],
    deferred: { piResources: [], aliasSkills: [] },
    skillOverrides: {},
    resourceOverrides: {},
  };
}

const PI_RESOURCE_CATEGORIES: ReadonlyArray<{ category: string; relative: string }> = [
  { category: 'settings', relative: '.pi/settings.json' },
  { category: 'extensions', relative: '.pi/extensions' },
  { category: 'skills', relative: '.pi/skills' },
  { category: 'prompts', relative: '.pi/prompts' },
  { category: 'mcp', relative: '.pi/mcp.json' },
  { category: 'system-prompt', relative: '.pi/SYSTEM.md' },
  { category: 'append-system-prompt', relative: '.pi/APPEND_SYSTEM.md' },
  { category: 'agents', relative: '.pi/agents' },
  { category: 'agents-directory', relative: '.agents' },
];

const ALIAS_SKILL_DIRS = ['.claude/skills', '.github/skills', '.gemini/skills'];

function emptyData(): PiTrustData {
  return { version: 1, projects: {}, disabledPackages: [], globalDisabledSkills: [], disabledResources: [] };
}

function readData(filePath: string): PiTrustData {
  let info: fs.Stats;
  try {
    info = fs.lstatSync(filePath);
  } catch (error) {
    if (isRecord(error) && error.code === 'ENOENT') return emptyData();
    throw new PiHostError('INTERNAL_ERROR', `Cannot inspect ${filePath}`);
  }
  if (info.isSymbolicLink() || !info.isFile()) {
    throw new PiHostError('INTERNAL_ERROR', `${filePath} must be a regular file, not a symlink`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    throw new PiHostError('INTERNAL_ERROR', `${filePath} is not valid JSON`);
  }
  const data = emptyData();
  if (!isRecord(parsed)) return data;
  if (isRecord(parsed.projects)) {
    for (const [directory, entry] of Object.entries(parsed.projects)) {
      if (!isRecord(entry)) continue;
      const piResourceTrust = entry.piResourceTrust === 'granted' ? 'granted' : 'untrusted';
      const trusted = entry.trusted === true;
      const acknowledgedSkills = stringArrayOf(entry.acknowledgedSkills) ?? [];
      const deferredEntry = isRecord(entry.deferred) ? entry.deferred : null;
      const skillOverrides: Record<string, boolean> = {};
      const resourceOverrides: Record<string, boolean> = {};
      if (isRecord(entry.resourceOverrides)) {
        for (const [id, value] of Object.entries(entry.resourceOverrides)) {
          if (isBoolean(value)) resourceOverrides[id] = value;
        }
      }
      if (isRecord(entry.skillOverrides)) {
        for (const [id, value] of Object.entries(entry.skillOverrides)) {
          if (isBoolean(value)) skillOverrides[id] = value;
        }
      }
      data.projects[directory] = {
        piResourceTrust,
        trusted,
        acknowledgedSkills,
        deferred: {
          piResources: stringArrayOf(deferredEntry?.piResources) ?? [],
          aliasSkills: stringArrayOf(deferredEntry?.aliasSkills) ?? [],
        },
        skillOverrides,
        resourceOverrides,
      };
    }
  }
  if (Array.isArray(parsed.disabledPackages)) {
    data.disabledPackages = parsed.disabledPackages.filter(isString);
  }
  if (Array.isArray(parsed.globalDisabledSkills)) {
    data.globalDisabledSkills = parsed.globalDisabledSkills.filter(isString);
  }
  if (Array.isArray(parsed.disabledResources)) {
    data.disabledResources = parsed.disabledResources.filter(isString);
  }
  if (parsed.subsessionsSplitMigrated === true) data.subsessionsSplitMigrated = true;
  return data;
}

const subagentsEnabledOf = (data: PiTrustData): boolean => !data.disabledResources.includes(SUBAGENTS_PLUGIN_ID);

const subsessionsEnabledOf = (data: PiTrustData): boolean => {
  if (data.subsessionsSplitMigrated !== true && data.disabledResources.includes(SUBAGENTS_PLUGIN_ID)) return false;
  return !data.disabledResources.includes(SUBSESSIONS_PLUGIN_ID);
};

function skillNamesIn(directory: string): string[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true });
  } catch {
    return [];
  }
  const names: string[] = [];
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (fs.existsSync(path.join(directory, entry.name, 'SKILL.md'))) names.push(entry.name);
      continue;
    }
    if (entry.isFile() && entry.name.endsWith('.md')) names.push(entry.name.slice(0, -3));
  }
  return names.sort();
}

function existing(candidate: string): boolean {
  try {
    fs.lstatSync(candidate);
    return true;
  } catch {
    return false;
  }
}

export interface ProjectTrustRuntimeOptions {
  dataDir: string;
}

export interface ProjectTrustRuntime {
  summary: (directory: string) => ProjectTrustSummary;
  setPiResourceTrust: (directory: string, trust: PiResourceTrust) => ProjectTrustSummary;
  setAliasSkillTrust: (directory: string, trusted: boolean) => ProjectTrustSummary;
  acknowledgeAliasSkills: (directory: string, names: string[]) => ProjectTrustSummary;
  deferTrustReview: (directory: string) => ProjectTrustSummary;
  isPiResourceTrusted: (directory: string) => boolean;
  isAliasTrusted: (directory: string) => boolean;
  acknowledgedSkills: (directory: string) => string[];
  isPackageEnabled: (source: string) => boolean;
  setPackageEnabled: (source: string, enabled: boolean, aliases?: string[]) => void;
  disabledPackages: () => string[];
  skillSwitches: (directory?: string) => { globalDisabledSkills: string[]; skillOverrides: Record<string, boolean> };
  setGlobalSkillEnabled: (id: string, enabled: boolean) => void;
  setProjectSkillEnabled: (directory: string, id: string, enabled: boolean | null) => void;
  isResourceEnabled: (id: string, directory?: string) => boolean;
  setResourceEnabled: (id: string, scope: 'global' | 'project', directory: string | null, enabled: boolean) => void;
  disabledResources: () => string[];
  isSubagentsEnabled: () => boolean;
  isSubsessionsEnabled: () => boolean;
  isDelegationEnabled: (directory?: string) => boolean;
}

export function createProjectTrustRuntime(options: ProjectTrustRuntimeOptions): ProjectTrustRuntime {
  const filePath = path.join(options.dataDir, PI_TRUST_FILE);

  const read = (): PiTrustData => readData(filePath);

  const write = (data: PiTrustData): void => {
    writeFileAtomicSync(filePath, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  };

  const storageKeyOf = (directory: string): string => resolveProjectStorageDirectory(directory);

  const recordOf = (data: PiTrustData, directory: string): ProjectTrustRecord =>
    data.projects[storageKeyOf(directory)] ?? emptyProject();

  const pendingOf = (directory: string) => {
    const trust = recordOf(read(), directory);
    return {
      trust,
      piResources: trust.piResourceTrust === 'granted'
        ? []
        : PI_RESOURCE_CATEGORIES
          .filter((entry) => existing(path.join(directory, entry.relative)))
          .map((entry) => entry.category),
      aliasSkills: ALIAS_SKILL_DIRS.flatMap((relative) =>
        skillNamesIn(path.join(directory, relative)).filter((name) => !trust.acknowledgedSkills.includes(name)),
      ),
    };
  };

  const summary = (directoryInput: string): ProjectTrustSummary => {
    const directory = normalizeDirectory(directoryInput);
    const pending = pendingOf(directory);
    const trust = pending.trust;
    const deferred = trust.deferred;
    const hasPending = pending.piResources.length > 0 || pending.aliasSkills.length > 0;
    const allDeferred = hasPending
      && pending.piResources.every((name) => deferred.piResources.includes(name))
      && pending.aliasSkills.every((name) => deferred.aliasSkills.includes(name));
    return {
      directory,
      piResourceTrust: trust.piResourceTrust,
      trusted: trust.trusted,
      acknowledgedSkills: [...trust.acknowledgedSkills],
      pendingPiResources: pending.piResources,
      pendingAliasSkills: pending.aliasSkills,
      deferred: allDeferred,
    };
  };

  const update = (directoryInput: string, patch: Partial<ProjectTrustRecord>): ProjectTrustSummary => {
    const directory = normalizeDirectory(directoryInput);
    const key = storageKeyOf(directory);
    const data = read();
    const current = data.projects[key] ?? emptyProject();
    data.projects[key] = {
      piResourceTrust: patch.piResourceTrust ?? current.piResourceTrust,
      trusted: patch.trusted ?? current.trusted,
      acknowledgedSkills: patch.acknowledgedSkills ?? current.acknowledgedSkills,
      deferred: patch.deferred ?? current.deferred,
      skillOverrides: patch.skillOverrides ?? current.skillOverrides,
      resourceOverrides: patch.resourceOverrides ?? current.resourceOverrides,
    };
    write(data);
    return summary(directory);
  };

  return {
    summary,
    setPiResourceTrust: (directory, trust) => update(directory, { piResourceTrust: trust }),
    setAliasSkillTrust: (directory, trusted) => update(directory, { trusted }),
    acknowledgeAliasSkills: (directoryInput, names) => {
      const directory = normalizeDirectory(directoryInput);
      const current = recordOf(read(), directory);
      return update(directory, {
        acknowledgedSkills: [...new Set([...current.acknowledgedSkills, ...names])],
      });
    },
    deferTrustReview: (directoryInput) => {
      const directory = normalizeDirectory(directoryInput);
      const pending = pendingOf(directory);
      return update(directory, {
        deferred: {
          piResources: pending.piResources,
          aliasSkills: pending.aliasSkills,
        },
      });
    },
    isPiResourceTrusted: (directory) => recordOf(read(), directory).piResourceTrust === 'granted',
    isAliasTrusted: (directory) => recordOf(read(), directory).trusted,
    acknowledgedSkills: (directory) => [...recordOf(read(), directory).acknowledgedSkills],
    isPackageEnabled: (source) => !read().disabledPackages.some((existing) => samePackage(existing, source)),
    setPackageEnabled: (source, enabled, aliases = []) => {
      const data = read();
      const disabled = new Set(data.disabledPackages);
      for (const key of [source, ...aliases]) disabled.delete(key);
      if (!enabled) disabled.add(source);
      data.disabledPackages = [...disabled].sort();
      write(data);
    },
    disabledPackages: () => [...read().disabledPackages],
    skillSwitches: (directory) => {
      const data = read();
      const record = directory === undefined ? emptyProject() : recordOf(data, directory);
      return {
        globalDisabledSkills: [...data.globalDisabledSkills],
        skillOverrides: { ...record.skillOverrides },
      };
    },
    setGlobalSkillEnabled: (id, enabled) => {
      const data = read();
      const disabled = new Set(data.globalDisabledSkills);
      if (enabled) disabled.delete(id);
      else disabled.add(id);
      data.globalDisabledSkills = [...disabled].sort();
      write(data);
    },
    setProjectSkillEnabled: (directoryInput, id, enabled) => {
      const key = storageKeyOf(directoryInput);
      const data = read();
      const current = data.projects[key] ?? emptyProject();
      const overrides = { ...current.skillOverrides };
      if (enabled === null) delete overrides[id];
      else overrides[id] = enabled;
      data.projects[key] = { ...current, skillOverrides: overrides };
      write(data);
    },
    isResourceEnabled: (id, directory) => {
      const data = read();
      if (id === 'builtin:mcp') return true;
      if (id === SUBAGENTS_PLUGIN_ID) return subagentsEnabledOf(data);
      if (id === SUBSESSIONS_PLUGIN_ID) return subsessionsEnabledOf(data);
      if (id === TOOL_SEARCH_PLUGIN_ID) return !data.disabledResources.includes(TOOL_SEARCH_PLUGIN_ID);
      if (data.disabledResources.includes(id)) return false;
      if (directory === undefined) return true;
      return recordOf(data, directory).resourceOverrides[id] ?? true;
    },
    setResourceEnabled: (id, scope, directory, enabled) => {
      const data = read();
      if (scope === 'global') {
        const splitSwitch = id === SUBAGENTS_PLUGIN_ID || id === SUBSESSIONS_PLUGIN_ID;
        if (splitSwitch) {
          const disabled = new Set(data.disabledResources);
          disabled.delete(SUBAGENTS_PLUGIN_ID);
          disabled.delete(SUBSESSIONS_PLUGIN_ID);
          const subagents = id === SUBAGENTS_PLUGIN_ID ? enabled : subagentsEnabledOf(data);
          const subsessions = id === SUBSESSIONS_PLUGIN_ID ? enabled : subsessionsEnabledOf(data);
          if (!subagents) disabled.add(SUBAGENTS_PLUGIN_ID);
          if (!subsessions) disabled.add(SUBSESSIONS_PLUGIN_ID);
          data.disabledResources = [...disabled].sort();
          data.subsessionsSplitMigrated = true;
          write(data);
          return;
        }
        const disabled = new Set(data.disabledResources);
        if (enabled) disabled.delete(id);
        else disabled.add(id);
        data.disabledResources = [...disabled].sort();
        for (const record of Object.values(data.projects)) delete record.resourceOverrides[id];
      } else {
        if (directory === null) throw new PiHostError('INVALID_PARAMS', 'A project resource switch needs a directory');
        const key = storageKeyOf(directory);
        const current = data.projects[key] ?? emptyProject();
        data.projects[key] = {
          ...current,
          resourceOverrides: { ...current.resourceOverrides, [id]: enabled },
        };
      }
      write(data);
    },
    disabledResources: () => [...read().disabledResources],
    isSubagentsEnabled: () => subagentsEnabledOf(read()),
    isSubsessionsEnabled: () => subsessionsEnabledOf(read()),
    isDelegationEnabled: () => subagentsEnabledOf(read()),
  };
}
