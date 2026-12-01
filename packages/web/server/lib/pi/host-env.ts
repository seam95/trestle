import fs from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import { z } from 'zod';

import type {
  HostEnvironment,
  HostEnvironmentIssue,
  HostEnvironmentStatus,
  HostEnvironmentUpdate,
  HostEnvironmentUpdateResult,
} from '@pialo/contracts';

import { injectedEnvKeys } from '../injected-env.js';
import { isString } from '../shared/object-guards.js';
import { writeFileAtomicSync } from '../shared/atomic-write.js';

const AGENT_DIR_VAR = 'PI_CODING_AGENT_DIR';
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const RESERVED_NAMES = new Set(['PATH', 'HOME', 'USERPROFILE', 'NODE_OPTIONS', AGENT_DIR_VAR]);
const RESERVED_PREFIX = 'PIALO_';
const ENVIRONMENT_FILE = 'pi-environment.json';

const environmentSchema = z.object({
  agentDir: z.string().optional(),
  vars: z.array(z.object({ name: z.string(), value: z.string() })),
});

export interface HostEnvironmentRuntimeOptions {
  dataDir: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  injectedKeys?: ReadonlySet<string>;
  home?: () => string;
  statDirectory?: (target: string) => boolean;
}

export interface HostEnvironmentRuntime {
  filePath: string;
  apply: () => void;
  read: () => HostEnvironment;
  status: () => HostEnvironmentStatus;
  update: (updates: HostEnvironmentUpdate) => HostEnvironmentUpdateResult;
}

const emptyEnvironment = (): HostEnvironment => ({ vars: [] });

function normalizeName(name: string, platform: NodeJS.Platform): string {
  return platform === 'win32' ? name.toUpperCase() : name;
}

function isReserved(name: string): boolean {
  const upper = name.toUpperCase();
  return RESERVED_NAMES.has(upper) || upper.startsWith(RESERVED_PREFIX);
}

function expandAgentDir(value: string, home: () => string): string {
  if (value === '~') return home();
  if (value.startsWith('~/') || value.startsWith('~\\')) return path.join(home(), value.slice(2));
  return value;
}

function parseEnvironment(source: string): HostEnvironment | null {
  let raw: string;
  try {
    raw = fs.readFileSync(source, 'utf8');
  } catch {
    return null;
  }
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = environmentSchema.safeParse(parsedJson);
  if (!parsed.success) return null;
  const vars: HostEnvironment['vars'] = [];
  for (const entry of parsed.data.vars) {
    const name = entry.name.trim();
    if (name.length === 0 && entry.value.length === 0) continue;
    vars.push({ name, value: entry.value });
  }
  const agentDir = parsed.data.agentDir?.trim();
  return agentDir ? { agentDir, vars } : { vars };
}

export function createHostEnvironmentRuntime(
  options: HostEnvironmentRuntimeOptions,
): HostEnvironmentRuntime {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const home = options.home ?? homedir;
  const filePath = path.join(options.dataDir, ENVIRONMENT_FILE);
  const statDirectory = options.statDirectory
    ?? ((target: string) => fs.statSync(target).isDirectory());
  let applied: HostEnvironment = emptyEnvironment();
  let launchKeys: ReadonlySet<string> = new Set();

  const launchKeySet = () => {
    const keys = new Set<string>();
    for (const name of options.injectedKeys ?? injectedEnvKeys(env)) keys.add(normalizeName(name, platform));
    return keys;
  };

  const agentDirIssue = (value: string): HostEnvironmentIssue | undefined => {
    const expanded = expandAgentDir(value, home);
    if (!path.isAbsolute(expanded)) return { field: 'agentDir', code: 'notAbsolute' };
    try {
      return statDirectory(expanded) ? undefined : { field: 'agentDir', code: 'notDirectory' };
    } catch {
      return { field: 'agentDir', code: 'notFound' };
    }
  };

  const validate = (environment: HostEnvironment): HostEnvironmentIssue[] => {
    const issues: HostEnvironmentIssue[] = [];
    if (environment.agentDir !== undefined) {
      const issue = agentDirIssue(environment.agentDir);
      if (issue) issues.push(issue);
    }
    const seen = new Set<string>();
    environment.vars.forEach(({ name }, index) => {
      if (!ENV_NAME.test(name)) issues.push({ field: 'var', index, code: 'invalidName' });
      else if (isReserved(name)) issues.push({ field: 'var', index, code: 'reserved' });
      else if (seen.has(normalizeName(name, platform))) {
        issues.push({ field: 'var', index, code: 'duplicate' });
      }
      seen.add(normalizeName(name, platform));
    });
    return issues;
  };

  const read = (): HostEnvironment => parseEnvironment(filePath) ?? emptyEnvironment();

  const launchOverridden = (environment: HostEnvironment): string[] => {
    const invalid = new Set(
      validate(environment).flatMap((issue) => (issue.field === 'var' ? [issue.index] : [])),
    );
    const names = [
      ...(environment.agentDir !== undefined ? [AGENT_DIR_VAR] : []),
      ...environment.vars.filter((_, index) => !invalid.has(index)).map(({ name }) => name),
    ];
    return names.filter((name) => launchKeys.has(normalizeName(name, platform)));
  };

  const status = (): HostEnvironmentStatus => {
    const stored = read();
    const storedAgentDir = stored.agentDir !== undefined && validate(stored).every((issue) => issue.field !== 'agentDir')
      ? expandAgentDir(stored.agentDir, home)
      : undefined;
    const effective = isString(env[AGENT_DIR_VAR]) && env[AGENT_DIR_VAR].length > 0
      ? env[AGENT_DIR_VAR]
      : (storedAgentDir ?? path.join(home(), '.pi', 'agent'));
    const view: HostEnvironmentStatus['stored'] = {
      varNames: stored.vars.map(({ name }) => name),
    };
    if (stored.agentDir !== undefined) view.agentDir = stored.agentDir;
    return {
      stored: view,
      restartRequired: !environmentEquals(stored, applied),
      launchOverridden: launchOverridden(stored),
      effectiveAgentDir: effective,
    };
  };

  const apply = (): void => {
    launchKeys = launchKeySet();
    const stored = read();
    applied = stored;
    const issues = validate(stored);
    const invalidVars = new Set(
      issues.flatMap((issue) => (issue.field === 'var' ? [issue.index] : [])),
    );
    stored.vars.forEach(({ name, value }, index) => {
      if (invalidVars.has(index) || launchKeys.has(normalizeName(name, platform))) return;
      env[name] = value;
    });
    const agentDirInvalid = issues.some((issue) => issue.field === 'agentDir');
    if (
      stored.agentDir !== undefined
      && !agentDirInvalid
      && !launchKeys.has(normalizeName(AGENT_DIR_VAR, platform))
    ) {
      env[AGENT_DIR_VAR] = expandAgentDir(stored.agentDir, home);
    }
  };

  const update = (updates: HostEnvironmentUpdate): HostEnvironmentUpdateResult => {
    const current = read();
    const next: HostEnvironment = { vars: [...current.vars] };
    if (updates.agentDir !== undefined) {
      if (updates.agentDir !== null) next.agentDir = updates.agentDir;
    } else if (current.agentDir !== undefined) {
      next.agentDir = current.agentDir;
    }
    const replaced = new Map<string, number>();
    next.vars.forEach((entry, index) => {
      replaced.set(normalizeName(entry.name, platform), index);
    });
    const appended: HostEnvironment['vars'] = [];
    for (const entry of updates.set ?? []) {
      const name = entry.name.trim();
      const key = normalizeName(name, platform);
      const index = replaced.get(key);
      if (index === undefined) {
        appended.push({ name, value: entry.value });
        continue;
      }
      next.vars[index] = { name, value: entry.value };
      replaced.delete(key);
    }
    next.vars.push(...appended);
    if (updates.unset !== undefined && updates.unset.length > 0) {
      const removed = new Set(updates.unset.map((name) => normalizeName(name, platform)));
      next.vars = next.vars.filter(
        (entry) => !removed.has(normalizeName(entry.name, platform)),
      );
    }
    const issues = validate(next);
    if (issues.length > 0) return { ok: false, issues };
    writeFileAtomicSync(filePath, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
    return { ok: true, status: status() };
  };

  return { filePath, apply, read, status, update };
}

function environmentEquals(left: HostEnvironment, right: HostEnvironment): boolean {
  if (left.agentDir !== right.agentDir) return false;
  if (left.vars.length !== right.vars.length) return false;
  return left.vars.every(
    (entry, index) => entry.name === right.vars[index]?.name && entry.value === right.vars[index]?.value,
  );
}

export const HOST_ENVIRONMENT_FILE = ENVIRONMENT_FILE;
