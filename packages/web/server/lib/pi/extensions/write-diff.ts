import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {
  generateUnifiedPatch,
  type ExtensionContext,
  type ToolCallEvent,
  type ToolExecutionEndEvent,
  type ToolResultEvent,
  type ToolResultEventResult,
} from '@earendil-works/pi-coding-agent';

export const WRITE_DIFF_EXTENSION_NAME = 'pialo-write-diff';

const MAX_DIFF_BYTES = 2 * 1024 * 1024;
const MAX_TRACKED_CALLS = 128;
const MAX_MYERS_CELLS = 2_000_000;
const UNICODE_SPACES = /[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g;

interface BeforeWriteSnapshot {
  existed: boolean;
  content: string;
}

export interface WriteDiffExtensionApi {
  on(event: 'tool_call', handler: (event: ToolCallEvent, ctx: ExtensionContext) => void | Promise<void>): void;
  on(event: 'tool_result', handler: (event: ToolResultEvent) => ToolResultEventResult | void): void;
  on(event: 'tool_execution_end', handler: (event: ToolExecutionEndEvent) => void): void;
  on(event: 'agent_end' | 'session_shutdown', handler: () => void): void;
}

const writeInputSchema = z.object({
  path: z.string().trim().min(1),
  content: z.string(),
});

const pathOnlySchema = z.object({
  path: z.string().trim().min(1).optional().catch(undefined),
  filePath: z.string().trim().min(1).optional().catch(undefined),
  file_path: z.string().trim().min(1).optional().catch(undefined),
});

const reportedDiffSchema = z
  .object({
    patch: z.string().regex(/\S/).optional().catch(undefined),
    files: z.array(z.json()).optional().catch(undefined),
    filediff: z.record(z.string(), z.json()).optional().catch(undefined),
  })
  .catch({});

const normalizeLineEndings = (text: string): string => {
  const withoutBom = text.startsWith('\uFEFF') ? text.slice(1) : text;
  return withoutBom.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
};

const stripAtPrefix = (rawPath: string): string => {
  const trimmed = rawPath.trim().replace(UNICODE_SPACES, ' ');
  return trimmed.startsWith('@') ? trimmed.slice(1) : trimmed;
};

const normalizeWindowsShellPath = (filePath: string): string => {
  if (!filePath.startsWith('/') || filePath.startsWith('//') || filePath.includes('\\')) {
    return filePath;
  }
  const match = filePath.match(/^\/(?:mnt\/|cygdrive\/)?([a-z])(?:\/(.*))?$/i);
  const drive = match?.[1];
  if (!drive) return filePath;
  const suffix = match[2]?.replaceAll('/', '\\');
  return `${drive.toUpperCase()}:\\${suffix ?? ''}`;
};

const resolveWritePath = (rawPath: string, cwd: string): string => {
  let normalized = stripAtPrefix(rawPath);
  if (process.platform === 'win32') {
    normalized = normalizeWindowsShellPath(normalized);
  }
  if (normalized === '~') {
    return os.homedir();
  }
  if (normalized.startsWith('~/') || (process.platform === 'win32' && normalized.startsWith('~\\'))) {
    return path.join(os.homedir(), normalized.slice(2));
  }
  if (normalized.startsWith('file://')) {
    try {
      return fileURLToPath(normalized);
    } catch {
      return path.resolve(cwd, normalized);
    }
  }
  return path.isAbsolute(normalized) ? path.resolve(normalized) : path.resolve(cwd, normalized);
};

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isRewriteDiffTooLarge = (oldContent: string, newContent: string): boolean => {
  if (oldContent.length === 0) return false;
  const oldLines = oldContent.split('\n');
  const newLines = newContent.split('\n');
  let start = 0;
  const minLength = Math.min(oldLines.length, newLines.length);
  while (start < minLength && oldLines[start] === newLines[start]) {
    start += 1;
  }
  let oldEnd = oldLines.length;
  let newEnd = newLines.length;
  while (oldEnd > start && newEnd > start && oldLines[oldEnd - 1] === newLines[newEnd - 1]) {
    oldEnd -= 1;
    newEnd -= 1;
  }
  return (oldEnd - start) * (newEnd - start) > MAX_MYERS_CELLS;
};

function isErrnoException(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && 'code' in error;
}

const readBeforeSnapshot = async (absolutePath: string): Promise<BeforeWriteSnapshot | null> => {
  try {
    const stats = await fs.stat(absolutePath);
    if (!stats.isFile() || stats.size > MAX_DIFF_BYTES) {
      return null;
    }
    const buffer = await fs.readFile(absolutePath);
    if (buffer.includes(0)) {
      return null;
    }
    return {
      existed: true,
      content: normalizeLineEndings(buffer.toString('utf-8')),
    };
  } catch (error) {
    return isErrnoException(error) && error.code === 'ENOENT' ? { existed: false, content: '' } : null;
  }
};

export function createWriteDiffExtension(): (pi: WriteDiffExtensionApi) => void {
  return (pi: WriteDiffExtensionApi) => {
    const snapshots = new Map<string, BeforeWriteSnapshot>();
    const callPaths = new Map<string, string>();
    const inFlightPaths = new Map<string, number>();

    const rememberSnapshot = (toolCallId: string, snapshot: BeforeWriteSnapshot): void => {
      if (snapshots.size >= MAX_TRACKED_CALLS) {
        const oldestKey = snapshots.keys().next().value;
        if (oldestKey !== undefined) {
          snapshots.delete(oldestKey);
        }
      }
      snapshots.set(toolCallId, snapshot);
    };

    const trackInFlightPath = (toolCallId: string, absolutePath: string): number => {
      const priorCount = inFlightPaths.get(absolutePath) ?? 0;
      inFlightPaths.set(absolutePath, priorCount + 1);
      callPaths.set(toolCallId, absolutePath);
      return priorCount;
    };

    const releaseInFlightPath = (toolCallId: string): void => {
      const absolutePath = callPaths.get(toolCallId);
      if (absolutePath === undefined) return;
      callPaths.delete(toolCallId);
      const count = inFlightPaths.get(absolutePath) ?? 0;
      if (count <= 1) {
        inFlightPaths.delete(absolutePath);
      } else {
        inFlightPaths.set(absolutePath, count - 1);
      }
    };

    pi.on('tool_call', async (event, ctx) => {
      if (event.toolName === 'edit' || event.toolName === 'patch') {
        const parsed = pathOnlySchema.safeParse(event.input);
        const candidate = parsed.success ? (parsed.data.path ?? parsed.data.filePath ?? parsed.data.file_path) : undefined;
        if (candidate && stripAtPrefix(candidate)) {
          trackInFlightPath(event.toolCallId, resolveWritePath(candidate, ctx.cwd));
        }
        return;
      }
      if (event.toolName !== 'write') return;
      const input = writeInputSchema.safeParse(event.input);
      if (!input.success || !stripAtPrefix(input.data.path)) return;
      const absolutePath = resolveWritePath(input.data.path, ctx.cwd);
      const priorInFlight = trackInFlightPath(event.toolCallId, absolutePath);
      if (priorInFlight > 0) return;
      const snapshot = await readBeforeSnapshot(absolutePath);
      if (snapshot !== null) {
        rememberSnapshot(event.toolCallId, snapshot);
      }
    });

    pi.on('tool_result', (event) => {
      releaseInFlightPath(event.toolCallId);
      const snapshot = snapshots.get(event.toolCallId);
      if (snapshot !== undefined) {
        snapshots.delete(event.toolCallId);
      }
      if (event.toolName !== 'write' || event.isError || snapshot === undefined) return;

      const reported = reportedDiffSchema.parse(event.details);
      const hasReportedFileDiff = reported.filediff !== undefined && Object.keys(reported.filediff).length > 0;
      if (reported.patch !== undefined || (reported.files?.length ?? 0) > 0 || hasReportedFileDiff) return;

      const input = writeInputSchema.safeParse(event.input);
      if (!input.success) return;
      const displayPath = stripAtPrefix(input.data.path);
      if (!displayPath) return;
      const { content } = input.data;
      if (Buffer.byteLength(content, 'utf-8') > MAX_DIFF_BYTES || content.includes('\0')) return;

      const newContent = normalizeLineEndings(content);
      const existingDetails = isPlainRecord(event.details) ? event.details : {};

      if (snapshot.content === newContent) {
        return {
          details: {
            ...existingDetails,
            files: [{
              file: displayPath,
              additions: 0,
              deletions: 0,
              status: snapshot.existed ? 'modified' : 'added',
            }],
          },
        };
      }

      if (isRewriteDiffTooLarge(snapshot.content, newContent)) return;

      const patch = generateUnifiedPatch(displayPath, snapshot.content, newContent);
      return {
        details: {
          ...existingDetails,
          patch,
        },
      };
    });

    pi.on('tool_execution_end', (event) => {
      releaseInFlightPath(event.toolCallId);
      snapshots.delete(event.toolCallId);
    });

    const clearSnapshots = (): void => {
      snapshots.clear();
      callPaths.clear();
      inFlightPaths.clear();
    };
    pi.on('agent_end', clearSnapshots);
    pi.on('session_shutdown', clearSnapshots);
  };
}
