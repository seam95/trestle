import fs from 'node:fs';
import path from 'node:path';

import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type {
  CatalogRefreshResult,
  McpImportRunResult,
  McpScanCandidate,
  McpScanResult,
  SkillImportCandidate,
  SkillImportRunResult,
  SkillScanResult,
  WireJson,
  WsMethodName,
} from '@pialo/contracts';
import { skillImportSlug } from '@pialo/contracts';

import { PiHostError } from './errors.js';
import {
  scanExternalMcpSources,
  type McpScanCandidateInternal,
} from './external-mcp-scan.js';
import {
  scanExternalSkillSources,
  type SkillScanCandidateInternal,
} from './external-skill-scan.js';
import type { McpConfigRuntime } from './mcp-config.js';
import type { ProjectTrustRuntime } from './project-trust.js';
import type { SkillsStore } from './skills-store.js';

const SCAN_TTL_MS = 10 * 60 * 1000;
const MAX_DOCUMENT_BYTES = 128 * 1024;
const MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_BYTES = 16 * 1024 * 1024;
const MAX_FILES = 256;

export const IMPORT_METHODS: ReadonlySet<WsMethodName> = new Set<WsMethodName>([
  'import.scanSkills',
  'import.runSkills',
  'import.scanMcp',
  'import.runMcp',
]);

interface StoredScan {
  kind: 'skills' | 'mcp';
  clientKey: string;
  directory: string | null;
  createdAt: number;
  skillCandidates: Map<string, SkillScanCandidateInternal>;
  mcpCandidates: Map<string, McpScanCandidateInternal>;
}

export interface ImportRoutesDependencies {
  agentDir: string;
  home?: string;
  env?: NodeJS.ProcessEnv;
  trust: ProjectTrustRuntime;
  skills: SkillsStore;
  mcp: McpConfigRuntime;
  refreshCatalog: (scope: 'global' | 'project', directory: string | null) => Promise<CatalogRefreshResult>;
  publishCatalogChanged: (scope: 'global' | 'project', directory: string | null) => void;
}

export interface ImportRoutes {
  handles: (method: WsMethodName) => boolean;
  handleRequest: (method: WsMethodName, params: WireJson, clientKey?: string) => Promise<WireJson>;
}

const scanSchema = z.object({ directory: z.string().min(1).optional() });
const runSchema = z.object({
  scanId: z.string().min(1),
  candidateIds: z.array(z.string().min(1)).max(256),
  scope: z.enum(['user', 'project']),
  directory: z.string().min(1).optional(),
});

function parse<Schema extends z.ZodType>(schema: Schema, params: WireJson): z.infer<Schema> {
  const parsed = schema.safeParse(params);
  if (!parsed.success) {
    throw new PiHostError('INVALID_PARAMS', parsed.error.issues.map((issue) => issue.message).join('; '));
  }
  return parsed.data;
}

function wire<Value>(value: Value): WireJson {
  // SAFETY: both results contain only JSON primitives and contract records.
  return value as WireJson;
}

function normalizeDirectory(directory: string): string {
  try {
    return fs.realpathSync(directory);
  } catch {
    return path.resolve(directory);
  }
}

function managedRoot(scope: 'user' | 'project', directory: string | undefined, agentDir: string): string {
  if (scope === 'user') return path.join(agentDir, 'skills');
  if (directory === undefined) throw new PiHostError('INVALID_PARAMS', 'A project directory is required');
  return path.join(normalizeDirectory(directory), '.pi', 'skills');
}

function slugOf(name: string): string {
  const slug = skillImportSlug(name);
  if (slug.length === 0) throw new PiHostError('INVALID_PARAMS', `Cannot derive a slug from ${name}`);
  return slug;
}

function versionOf(filePath: string): string {
  const stat = fs.statSync(filePath);
  return `${stat.mtimeMs}:${stat.size}`;
}

function copyTree(sourceDirectory: string, staging: string): void {
  let files = 0;
  let total = 0;
  const walk = (source: string, relative: string): void => {
    for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const sourcePath = path.join(source, entry.name);
      const nextRelative = relative === '' ? entry.name : path.join(relative, entry.name);
      if (entry.isDirectory()) {
        fs.mkdirSync(path.join(staging, nextRelative), { recursive: true, mode: 0o700 });
        walk(sourcePath, nextRelative);
        continue;
      }
      if (!entry.isFile()) continue;
      files += 1;
      if (files > MAX_FILES) throw new PiHostError('INVALID_PARAMS', 'The skill has more than 256 files');
      const stat = fs.statSync(sourcePath);
      if (stat.size > MAX_ATTACHMENT_BYTES) {
        throw new PiHostError('INVALID_PARAMS', `The file ${entry.name} exceeds 2 MiB`);
      }
      if (nextRelative === 'SKILL.md' && stat.size > MAX_DOCUMENT_BYTES) {
        throw new PiHostError('INVALID_PARAMS', 'SKILL.md exceeds 128 KiB');
      }
      total += stat.size;
      if (total > MAX_TOTAL_BYTES) throw new PiHostError('INVALID_PARAMS', 'The skill exceeds 16 MiB');
      fs.copyFileSync(sourcePath, path.join(staging, nextRelative));
    }
  };
  walk(sourceDirectory, '');
}

type CopyCandidateResult =
  | { status: 'imported'; path: string }
  | { status: 'skipped' | 'failed'; reason: string };

function copyCandidate(
  candidate: SkillScanCandidateInternal,
  targetRoot: string,
): CopyCandidateResult {
  const slug = slugOf(candidate.name);
  const target = path.join(targetRoot, slug);
  if (fs.existsSync(target)) return { status: 'skipped', reason: 'A skill with the same name already exists' };

  fs.mkdirSync(targetRoot, { recursive: true, mode: 0o700 });
  const staging = path.join(targetRoot, `.import-${randomUUID()}`);
  fs.mkdirSync(staging, { recursive: true, mode: 0o700 });
  try {
    if (path.basename(candidate.entryPath) === 'SKILL.md') {
      copyTree(candidate.baseDir, staging);
    } else {
      const content = fs.readFileSync(candidate.entryPath, 'utf8');
      if (Buffer.byteLength(content, 'utf8') > MAX_DOCUMENT_BYTES) {
        throw new PiHostError('INVALID_PARAMS', 'SKILL.md exceeds 128 KiB');
      }
      fs.writeFileSync(path.join(staging, 'SKILL.md'), content);
    }
    if (fs.existsSync(target)) {
      fs.rmSync(staging, { recursive: true, force: true });
      return { status: 'skipped', reason: 'A skill with the same name already exists' };
    }
    fs.renameSync(staging, target);
    return { status: 'imported', path: path.join(target, 'SKILL.md') };
  } catch (error) {
    fs.rmSync(staging, { recursive: true, force: true });
    if (error instanceof PiHostError) return { status: 'failed', reason: error.message };
    return { status: 'failed', reason: error instanceof Error ? error.message : String(error) };
  }
}

function publicCandidate(id: string, candidate: SkillScanCandidateInternal): SkillImportCandidate {
  return {
    id,
    name: candidate.name,
    description: candidate.description,
    tool: candidate.tool,
    source: candidate.source,
    path: candidate.path,
  };
}

export function createImportRoutes(dependencies: ImportRoutesDependencies): ImportRoutes {
  const scans = new Map<string, StoredScan>();

  const pruneScans = (): void => {
    const now = Date.now();
    for (const [id, scan] of scans) {
      if (now - scan.createdAt > SCAN_TTL_MS) scans.delete(id);
    }
  };

  const scanSkills = (input: z.infer<typeof scanSchema>, clientKey: string): SkillScanResult => {
    pruneScans();
    const directory = input.directory === undefined ? undefined : normalizeDirectory(input.directory);
    const scanOptions: Parameters<typeof scanExternalSkillSources>[0] = {};
    if (dependencies.home !== undefined) scanOptions.home = dependencies.home;
    if (dependencies.env !== undefined) scanOptions.env = dependencies.env;
    if (directory !== undefined) scanOptions.cwd = directory;
    const scan = scanExternalSkillSources(scanOptions);
    const scanId = randomUUID();
    const stored = new Map<string, SkillScanCandidateInternal>();
    const candidates: SkillImportCandidate[] = [];
    scan.candidates.forEach((candidate, index) => {
      const id = `${scanId}:${index}`;
      stored.set(id, candidate);
      candidates.push(publicCandidate(id, candidate));
    });
    scans.set(scanId, {
      kind: 'skills',
      clientKey,
      directory: directory ?? null,
      createdAt: Date.now(),
      skillCandidates: stored,
      mcpCandidates: new Map(),
    });
    return { scanId, sources: scan.sources, candidates };
  };

  const runSkills = async (
    input: z.infer<typeof runSchema>,
    clientKey: string,
  ): Promise<SkillImportRunResult> => {
    const scan = scans.get(input.scanId);
    const scope = input.scope;
    const directory = input.directory === undefined ? undefined : normalizeDirectory(input.directory);
    const candidateIds = [...new Set(input.candidateIds)];

    const imported: SkillImportRunResult['imported'] = [];
    const skipped: SkillImportRunResult['skipped'] = [];
    const failed: SkillImportRunResult['failed'] = [];
    const targetDirectory = scope === 'project' ? directory : undefined;

    const rejectAll = (reason: string): void => {
      for (const id of candidateIds) {
        const candidate = scan?.skillCandidates.get(id);
        failed.push({ id, name: candidate?.name ?? id, reason });
      }
    };

    if (!scan || scan.kind !== 'skills' || scan.clientKey !== clientKey) {
      rejectAll('The scan belongs to another client');
    } else if (scan.directory === null && scope === 'project') {
      rejectAll('A project scan is required');
    } else if (scan.directory !== null && directory !== scan.directory) {
      rejectAll('The scan was made for another directory');
    } else if (scope === 'project' && (directory === undefined || !dependencies.trust.isPiResourceTrusted(directory))) {
      rejectAll('The project resources are not trusted');
    } else {
      const root = scope === 'project' && directory === undefined
        ? null
        : managedRoot(scope, directory, dependencies.agentDir);
      if (root === null) {
        rejectAll('A project directory is required');
      } else {
        for (const id of candidateIds) {
          const candidate = scan.skillCandidates.get(id);
          if (!candidate) {
            failed.push({ id, name: id, reason: 'The candidate is no longer available' });
            continue;
          }
          try {
            if (versionOf(candidate.entryPath) !== candidate.version) {
              failed.push({ id, name: candidate.name, reason: 'The source changed since the scan' });
              continue;
            }
            const result = copyCandidate(candidate, root);
            if (result.status === 'imported') {
              imported.push({ id, name: candidate.name, scope, path: result.path });
            } else if (result.status === 'skipped') {
              skipped.push({ id, name: candidate.name, reason: result.reason });
            } else {
              failed.push({ id, name: candidate.name, reason: result.reason });
            }
          } catch (error) {
            failed.push({
              id,
              name: candidate.name,
              reason: error instanceof Error ? error.message : String(error),
            });
          }
        }
      }
    }

    const snapshot = await dependencies.skills.listManaged(targetDirectory);
    let refresh: CatalogRefreshResult = { completed: [], deferred: [], failed: [] };
    if (imported.length > 0) {
      const target = scope === 'user'
        ? { scope: 'global' as const, directory: null }
        : { scope: 'project' as const, directory: targetDirectory ?? null };
      refresh = await dependencies.refreshCatalog(target.scope, target.directory);
      dependencies.publishCatalogChanged(target.scope, target.directory);
    }
    return { imported, skipped, failed, skills: snapshot.skills, refresh };
  };

  const scanMcp = (input: z.infer<typeof scanSchema>, clientKey: string): McpScanResult => {
    pruneScans();
    const directory = input.directory === undefined ? undefined : normalizeDirectory(input.directory);
    const scanOptions: Parameters<typeof scanExternalMcpSources>[0] = {};
    if (dependencies.home !== undefined) scanOptions.home = dependencies.home;
    if (dependencies.env !== undefined) scanOptions.env = dependencies.env;
    if (directory !== undefined) scanOptions.cwd = directory;
    const scan = scanExternalMcpSources(scanOptions);
    const scanId = randomUUID();
    const stored = new Map<string, McpScanCandidateInternal>();
    const candidates: McpScanCandidate[] = [];
    scan.candidates.forEach((candidate, index) => {
      const id = `${scanId}:${index}`;
      stored.set(id, candidate);
      candidates.push({
        id,
        name: candidate.name,
        tool: candidate.tool,
        source: candidate.source,
        path: candidate.path,
        transport: candidate.transport,
        target: candidate.target,
        risk: [...candidate.risk],
        disabled: candidate.disabled,
      });
    });
    scans.set(scanId, {
      kind: 'mcp',
      clientKey,
      directory: directory ?? null,
      createdAt: Date.now(),
      skillCandidates: new Map(),
      mcpCandidates: stored,
    });
    return { scanId, sources: scan.sources, candidates };
  };

  const runMcp = async (
    input: z.infer<typeof runSchema>,
    clientKey: string,
  ): Promise<McpImportRunResult> => {
    const scan = scans.get(input.scanId);
    const scope = input.scope;
    const directory = input.directory === undefined ? undefined : normalizeDirectory(input.directory);
    const candidateIds = [...new Set(input.candidateIds)];
    const imported: McpImportRunResult['imported'] = [];
    const skipped: McpImportRunResult['skipped'] = [];
    const failed: McpImportRunResult['failed'] = [];

    const rejectAll = (reason: string): void => {
      for (const id of candidateIds) {
        const candidate = scan?.mcpCandidates.get(id);
        failed.push({ id, name: candidate?.name ?? id, reason });
      }
    };

    if (!scan || scan.kind !== 'mcp' || scan.clientKey !== clientKey) {
      rejectAll('The scan belongs to another client');
    } else if (scan.directory === null && scope === 'project') {
      rejectAll('A project scan is required');
    } else if (scan.directory !== null && directory !== scan.directory) {
      rejectAll('The scan was made for another directory');
    } else if (scope === 'project' && (directory === undefined || !dependencies.trust.isPiResourceTrusted(directory))) {
      rejectAll('The project resources are not trusted');
    } else {
      for (const id of candidateIds) {
        const candidate = scan.mcpCandidates.get(id);
        if (!candidate) {
          failed.push({ id, name: id, reason: 'The candidate is no longer available' });
          continue;
        }
        try {
          if (versionOf(candidate.filePath) !== candidate.version) {
            failed.push({ id, name: candidate.name, reason: 'The source changed since the scan' });
            continue;
          }
          if (scope === 'project' && (candidate.config.auth !== undefined || candidate.risk.includes('credentials'))) {
            failed.push({ id, name: candidate.name, reason: 'Project imports cannot contain credentials or auth' });
            continue;
          }
          dependencies.mcp.addServer(scope, directory, candidate.name, candidate.config);
          imported.push({ id, name: candidate.name, scope, target: candidate.target });
        } catch (error) {
          if (error instanceof PiHostError && error.code === 'SESSION_CONFLICT') {
            skipped.push({ id, name: candidate.name, reason: 'A server with the same name already exists' });
          } else {
            failed.push({
              id,
              name: candidate.name,
              reason: error instanceof Error ? error.message : String(error),
            });
          }
        }
      }
    }

    if (imported.length > 0) {
      await dependencies.refreshCatalog(
        scope === 'user' ? 'global' : 'project',
        scope === 'user' ? null : directory ?? null,
      );
    }
    return { imported, skipped, failed, status: dependencies.mcp.status(directory) };
  };

  return {
    handles: (method) => IMPORT_METHODS.has(method),
    handleRequest: async (method, params, clientKey = 'local') => {
      if (method === 'import.scanSkills') return wire(scanSkills(parse(scanSchema, params), clientKey));
      if (method === 'import.runSkills') return wire(await runSkills(parse(runSchema, params), clientKey));
      if (method === 'import.scanMcp') return wire(scanMcp(parse(scanSchema, params), clientKey));
      if (method === 'import.runMcp') return wire(await runMcp(parse(runSchema, params), clientKey));
      throw new PiHostError('UNKNOWN_METHOD', `Unknown import method: ${String(method)}`);
    },
  };
}
