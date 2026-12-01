import fs from 'node:fs';
import path from 'node:path';
import { isRecord, isString } from './object-guards.js';

const MAX_SYMLINK_HOPS = 64;
const WINDOWS_RENAME_ATTEMPTS = 5;
const WINDOWS_RENAME_CODES = new Set(['EPERM', 'EACCES', 'EBUSY', 'ENOTEMPTY']);

let temporarySequence = 0;

export interface AtomicWriteOptions {
  mode?: number;
}

function expandSymlinkTarget(target: string): string {
  const seen = new Set<string>();
  let current = target;
  for (let hop = 0; hop < MAX_SYMLINK_HOPS; hop += 1) {
    if (seen.has(current)) {
      throw new Error(`Atomic write refused a symlink loop at ${target}`);
    }
    seen.add(current);
    let info: fs.Stats;
    try {
      info = fs.lstatSync(current);
    } catch {
      return current;
    }
    if (!info.isSymbolicLink()) return current;
    const link = fs.readlinkSync(current);
    current = path.resolve(path.dirname(current), link);
  }
  throw new Error(`Atomic write refused a symlink chain longer than ${MAX_SYMLINK_HOPS} at ${target}`);
}

function retryableRename(cause: unknown, attempt: number): boolean {
  return process.platform === 'win32'
    && attempt < WINDOWS_RENAME_ATTEMPTS
    && isRecord(cause)
    && isString(cause.code)
    && WINDOWS_RENAME_CODES.has(cause.code);
}

function pauseSynchronously(milliseconds: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
}

function replaceFile(temporary: string, target: string): void {
  for (let attempt = 0; ; attempt += 1) {
    try {
      fs.renameSync(temporary, target);
      return;
    } catch (error) {
      if (!retryableRename(error, attempt)) throw error;
      pauseSynchronously(25 * (attempt + 1));
    }
  }
}

function syncDirectory(directory: string): void {
  if (process.platform === 'win32') return;
  let handle: number | null = null;
  try {
    handle = fs.openSync(directory, 'r');
    fs.fsyncSync(handle);
  } catch {
    void 0;
  } finally {
    if (handle !== null) {
      try {
        fs.closeSync(handle);
      } catch {
        void 0;
      }
    }
  }
}

function existingMode(target: string): number | null {
  try {
    const info = fs.statSync(target);
    if (info.isDirectory()) throw new Error(`Atomic write target is a directory: ${target}`);
    return info.mode & 0o777;
  } catch (error) {
    if (isRecord(error) && error.code === 'ENOENT') return null;
    throw error;
  }
}

export function writeFileAtomicSync(
  targetPath: string,
  content: string,
  options: AtomicWriteOptions = {},
): void {
  const target = expandSymlinkTarget(path.resolve(targetPath));
  const directory = path.dirname(target);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const mode = existingMode(target) ?? options.mode ?? 0o600;
  temporarySequence += 1;
  const temporary = path.join(
    directory,
    `.${path.basename(target)}.${process.pid}.${temporarySequence}.tmp`,
  );
  let handle: number | null = null;
  try {
    handle = fs.openSync(temporary, 'wx', mode);
    fs.writeFileSync(handle, content, 'utf8');
    fs.fsyncSync(handle);
    fs.closeSync(handle);
    handle = null;
    replaceFile(temporary, target);
    syncDirectory(directory);
  } catch (error) {
    if (handle !== null) {
      try {
        fs.closeSync(handle);
      } catch {
        void 0;
      }
    }
    try {
      fs.rmSync(temporary, { force: true });
    } catch {
      void 0;
    }
    throw error;
  }
}
