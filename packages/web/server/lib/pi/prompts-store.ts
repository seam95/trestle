import fs from 'node:fs';
import path from 'node:path';

import type {
  ManagedPromptView,
  PromptDocument,
  PromptRemoveInput,
  PromptSaveInput,
  PromptSettingsSnapshot,
} from '@pialo/contracts';

import { writeFileAtomicSync } from '../shared/atomic-write.js';
import { isRecord } from '../shared/object-guards.js';
import { PiHostError } from './errors.js';
import type { ProjectTrustRuntime } from './project-trust.js';

const MAX_DOCUMENT_BYTES = 128 * 1024;
const SLUG_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export interface PromptCandidate {
  id: string;
  name: string;
  description: string;
  path: string;
  scope: 'user' | 'project';
  readOnly: boolean;
  argumentHint?: string;
  packageSource?: string;
}

export interface PromptsStoreOptions {
  agentDir: string;
  trust: ProjectTrustRuntime;
  candidatesFor: (directory?: string) => Promise<PromptCandidate[]> | PromptCandidate[];
}

export interface PromptsStore {
  list: (directory?: string) => Promise<PromptSettingsSnapshot>;
  read: (input: { id: string; directory?: string | undefined }) => Promise<PromptDocument>;
  save: (input: PromptSaveInput) => Promise<{ document: PromptDocument; snapshot: PromptSettingsSnapshot }>;
  remove: (input: PromptRemoveInput) => Promise<{ removed: true; snapshot: PromptSettingsSnapshot }>;
}

export interface PromptTemplateLike {
  name: string;
  description: string;
  filePath: string;
  argumentHint?: string;
  sourceInfo?: {
    source: string;
    scope: string;
    origin: string;
    baseDir?: string;
  };
}

function toPosixPath(value: string): string {
  return value.split(path.sep).join('/');
}

export function promptCandidatesFrom(
  templates: readonly PromptTemplateLike[],
  cwd: string,
  agentDir: string,
): PromptCandidate[] {
  return templates.map((template) => {
    const filePath = path.resolve(template.filePath);
    const sourceInfo = template.sourceInfo;
    if (sourceInfo?.origin === 'package') {
      const root = sourceInfo.baseDir ?? path.dirname(filePath);
      const candidate: PromptCandidate = {
        id: `package:${sourceInfo.source}:${toPosixPath(path.relative(root, filePath))}`,
        name: template.name,
        description: template.description,
        path: filePath,
        scope: sourceInfo.scope === 'project' ? 'project' : 'user',
        readOnly: true,
        packageSource: sourceInfo.source,
      };
      if (template.argumentHint !== undefined) candidate.argumentHint = template.argumentHint;
      return candidate;
    }
    const scope = sourceInfo?.scope === 'project' ? 'project' : 'user';
    const root = scope === 'project' ? cwd : agentDir;
    const candidate: PromptCandidate = {
      id: `${scope}:${toPosixPath(path.relative(root, filePath))}`,
      name: template.name,
      description: template.description,
      path: filePath,
      scope,
      readOnly: false,
    };
    if (template.argumentHint !== undefined) candidate.argumentHint = template.argumentHint;
    return candidate;
  });
}

function normalizeDirectory(directory: string): string {
  try {
    return fs.realpathSync(directory);
  } catch {
    return path.resolve(directory);
  }
}

function managedRoot(scope: 'user' | 'project', directory: string | undefined, agentDir: string): string {
  if (scope === 'user') return path.join(agentDir, 'prompts');
  if (directory === undefined) throw new PiHostError('INVALID_PARAMS', 'A project directory is required');
  return path.join(normalizeDirectory(directory), '.pi', 'prompts');
}

function assertInside(root: string, target: string): void {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new PiHostError('INVALID_PARAMS', `Path is outside the managed root: ${target}`);
  }
}

function assertNoSymlinks(root: string, target: string): void {
  assertInside(root, target);
  const base = path.resolve(root);
  const relative = path.relative(base, path.resolve(target));
  let current = base;
  for (const segment of relative.split(path.sep)) {
    current = path.join(current, segment);
    try {
      if (fs.lstatSync(current).isSymbolicLink()) {
        throw new PiHostError('INVALID_PARAMS', `Refusing a symbolic link: ${current}`);
      }
    } catch (error) {
      if (error instanceof PiHostError) throw error;
      if (isRecord(error) && error.code === 'ENOENT') return;
      throw error;
    }
  }
}

function assertDocumentSize(content: string): void {
  if (Buffer.byteLength(content, 'utf8') > MAX_DOCUMENT_BYTES) {
    throw new PiHostError('INVALID_PARAMS', 'The document exceeds the 128 KiB limit');
  }
}

function statMtime(filePath: string): number {
  try {
    return fs.statSync(filePath).mtimeMs;
  } catch {
    throw new PiHostError('INVALID_PARAMS', `The document no longer exists: ${filePath}`);
  }
}

function assertVersion(filePath: string, expectedMtimeMs: number): void {
  if (statMtime(filePath) !== expectedMtimeMs) {
    throw new PiHostError('SESSION_CONFLICT', 'The document changed since it was read');
  }
}

export function createPromptsStore(options: PromptsStoreOptions): PromptsStore {
  const snapshotFor = async (directory?: string): Promise<PromptSettingsSnapshot> => {
    const normalized = directory === undefined ? undefined : normalizeDirectory(directory);
    const candidates = await options.candidatesFor(normalized);
    return {
      directory: normalized ?? null,
      prompts: candidates.map((candidate): ManagedPromptView => {
        const view: ManagedPromptView = {
          id: candidate.id,
          name: candidate.name,
          description: candidate.description,
          path: candidate.path,
          scope: candidate.scope,
          readOnly: candidate.readOnly,
        };
        if (candidate.argumentHint !== undefined) view.argumentHint = candidate.argumentHint;
        if (candidate.packageSource !== undefined) view.packageSource = candidate.packageSource;
        return view;
      }),
    };
  };

  const readEntry = async (id: string, directory?: string | undefined): Promise<PromptCandidate> => {
    const snapshot = await snapshotFor(directory);
    const entry = snapshot.prompts.find((candidate) => candidate.id === id);
    if (!entry) throw new PiHostError('INVALID_PARAMS', `Unknown prompt: ${id}`);
    return entry;
  };

  const documentOf = (entry: ManagedPromptView, directory?: string): PromptDocument => {
    if (!entry.readOnly && (entry.scope === 'user' || entry.scope === 'project')) {
      assertNoSymlinks(managedRoot(entry.scope, directory, options.agentDir), entry.path);
    } else if (entry.readOnly) {
      try {
        if (fs.lstatSync(entry.path).isSymbolicLink()) {
          throw new PiHostError('INVALID_PARAMS', `Refusing a symbolic link: ${entry.path}`);
        }
      } catch (error) {
        if (error instanceof PiHostError) throw error;
      }
    }
    let content: string;
    try {
      content = fs.readFileSync(entry.path, 'utf8');
    } catch {
      throw new PiHostError('INVALID_PARAMS', `The prompt file cannot be read: ${entry.path}`);
    }
    const metadata: PromptDocument['metadata'] = {
      name: entry.name,
      description: entry.description,
      scope: entry.scope,
      path: entry.path,
      readOnly: entry.readOnly,
      mtimeMs: statMtime(entry.path),
    };
    if (entry.argumentHint !== undefined) metadata.argumentHint = entry.argumentHint;
    return { id: entry.id, content, metadata };
  };

  const read = async (input: { id: string; directory?: string | undefined }): Promise<PromptDocument> => {
    const entry = await readEntry(input.id, input.directory);
    return documentOf(entry, input.directory);
  };

  const save = async (input: PromptSaveInput) => {
    assertDocumentSize(input.content);
    if (input.mode === 'create') {
      if (!SLUG_PATTERN.test(input.name)) {
        throw new PiHostError('INVALID_PARAMS', `Invalid prompt slug: ${input.name}`);
      }
      if (input.scope === 'project') {
        const directory = input.directory;
        if (directory === undefined) throw new PiHostError('INVALID_PARAMS', 'A project directory is required');
        if (!options.trust.isPiResourceTrusted(directory)) {
          throw new PiHostError('INVALID_PARAMS', 'The project resources are not trusted');
        }
      }
      const root = managedRoot(input.scope, input.directory, options.agentDir);
      const target = path.join(root, `${input.name}.md`);
      assertNoSymlinks(root, target);
      if (fs.existsSync(target)) {
        throw new PiHostError('SESSION_CONFLICT', `The prompt already exists: ${target}`);
      }
      try {
        fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
        writeFileAtomicSync(target, input.content, { mode: 0o600 });
      } catch (error) {
        if (error instanceof PiHostError) throw error;
        throw new PiHostError('INTERNAL_ERROR', `Cannot write the prompt: ${target}`);
      }
      const cwd = input.directory === undefined ? options.agentDir : normalizeDirectory(input.directory);
      const id = input.scope === 'user'
        ? `user:${path.relative(options.agentDir, target).split(path.sep).join('/')}`
        : `project:${path.relative(cwd, target).split(path.sep).join('/')}`;
      return {
        document: {
          id,
          content: input.content,
          metadata: {
            name: input.name,
            description: '',
            scope: input.scope,
            path: target,
            readOnly: false,
            mtimeMs: statMtime(target),
          },
        },
        snapshot: await snapshotFor(input.directory),
      };
    }

    const entry = await readEntry(input.id, input.directory);
    if (entry.readOnly) throw new PiHostError('INVALID_PARAMS', `The ${entry.scope} prompt is read-only`);
    if (entry.scope === 'project') {
      const directory = input.directory;
      if (directory === undefined) throw new PiHostError('INVALID_PARAMS', 'A project directory is required');
      if (!options.trust.isPiResourceTrusted(directory)) {
        throw new PiHostError('INVALID_PARAMS', 'The project resources are not trusted');
      }
    }
    assertNoSymlinks(managedRoot(entry.scope, input.directory, options.agentDir), entry.path);
    assertVersion(entry.path, input.expectedMtimeMs);
    try {
      writeFileAtomicSync(entry.path, input.content, { mode: 0o600 });
    } catch (error) {
      if (error instanceof PiHostError) throw error;
      throw new PiHostError('INTERNAL_ERROR', `Cannot write the prompt: ${entry.path}`);
    }
    return { document: documentOf(entry, input.directory), snapshot: await snapshotFor(input.directory) };
  };

  const remove = async (input: PromptRemoveInput) => {
    const entry = await readEntry(input.id, input.directory);
    if (entry.readOnly) throw new PiHostError('INVALID_PARAMS', `The ${entry.scope} prompt is read-only`);
    if (entry.scope === 'project') {
      const directory = input.directory;
      if (directory === undefined) throw new PiHostError('INVALID_PARAMS', 'A project directory is required');
      if (!options.trust.isPiResourceTrusted(directory)) {
        throw new PiHostError('INVALID_PARAMS', 'The project resources are not trusted');
      }
    }
    assertNoSymlinks(managedRoot(entry.scope, input.directory, options.agentDir), entry.path);
    assertVersion(entry.path, input.expectedMtimeMs);
    try {
      fs.unlinkSync(entry.path);
    } catch (error) {
      if (error instanceof PiHostError) throw error;
      throw new PiHostError('INTERNAL_ERROR', `Cannot remove the prompt: ${entry.path}`);
    }
    return { removed: true as const, snapshot: await snapshotFor(input.directory) };
  };

  return {
    list: snapshotFor,
    read,
    save,
    remove,
  };
}
