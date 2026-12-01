import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

import { writeFileAtomicSync } from '../shared/atomic-write.js';
import { withFileLock } from '../shared/file-lock.js';
import { PiHostError } from './errors.js';

const absolutePath = z.string().refine((value) => path.isAbsolute(value));
const transcriptSchema = z.object({ pathname: absolutePath, identity: z.string(), parentIdentity: z.string() });
const recordSchema = z.object({ directory: absolutePath, transcript: transcriptSchema.nullable() });
type DeletionTranscript = z.infer<typeof transcriptSchema>;
export type SessionDeletionRecord = z.infer<typeof recordSchema>;

const identityOf = (stats: fs.Stats) => `${stats.dev}:${stats.ino}:${stats.birthtimeMs}`;
const fileIdentityOf = (stats: fs.Stats) => `${identityOf(stats)}:${stats.mtimeMs}:${stats.size}`;

export const captureDeletionTranscript = (pathname: string): DeletionTranscript => {
  const entry = fs.lstatSync(pathname);
  if (!entry.isFile()) throw new Error('Session transcript must be a regular file');
  const canonical = fs.realpathSync(pathname);
  return { pathname: canonical, identity: fileIdentityOf(entry), parentIdentity: identityOf(fs.lstatSync(path.dirname(canonical))) };
};

const checkDeletionTranscript = ({ pathname, identity, parentIdentity }: DeletionTranscript): boolean => {
  const parent = fs.lstatSync(path.dirname(pathname));
  if (!parent.isDirectory() || identityOf(parent) !== parentIdentity) throw new Error('Session transcript directory changed during deletion');
  const entry = fs.lstatSync(pathname, { throwIfNoEntry: false });
  if (!entry) return false;
  if (!entry.isFile() || fileIdentityOf(entry) !== identity) throw new Error('Session transcript changed during deletion');
  return true;
};

export const trashDeletionTranscript = async (transcript: DeletionTranscript | null, trash: (pathname: string) => Promise<void>, rollback?: () => void) => {
  if (!transcript || !checkDeletionTranscript(transcript)) return;
  try {
    await trash(transcript.pathname);
  } catch (error) {
    if (rollback && checkDeletionTranscript(transcript)) rollback();
    throw new PiHostError('TRASH_FAILED', error instanceof Error ? error.message : 'Could not move session transcript to the trash');
  }
};

export function createSessionDeletionJournal(dataDir: string) {
  const root = path.join(dataDir, 'session-deletions');
  const keyOf = (sessionId: string) => createHash('sha256').update(sessionId).digest('hex');
  const fileOf = (sessionId: string) => path.join(root, keyOf(sessionId));
  const verify = (file: string) => {
    const parent = fs.lstatSync(root, { throwIfNoEntry: false });
    if (parent && !parent.isDirectory()) throw new Error('Session deletion journal must be a directory');
    const entry = fs.lstatSync(file, { throwIfNoEntry: false });
    if (entry && !entry.isFile()) throw new Error('Session deletion record must be a regular file');
    return entry !== undefined;
  };
  return {
    withLock: async <Result>(sessionId: string, action: () => Promise<Result>) => {
      const file = fileOf(sessionId);
      verify(file);
      fs.mkdirSync(root, { recursive: true, mode: 0o700 });
      return withFileLock(`${file}.lock`, action);
    },
    get: (sessionId: string) => {
      const file = fileOf(sessionId);
      if (!verify(file)) return null;
      try {
        return recordSchema.parse(JSON.parse(fs.readFileSync(file, 'utf8')));
      } catch (error) {
        if (!fs.existsSync(file) && !verify(file)) return null;
        throw error;
      }
    },
    snapshot: () => {
      const parent = fs.lstatSync(root, { throwIfNoEntry: false });
      if (parent && !parent.isDirectory()) throw new Error('Session deletion journal must be a directory');
      const keys = new Set(parent ? fs.readdirSync(root).filter((name) => /^[0-9a-f]{64}$/.test(name)) : []);
      return (sessionId: string) => keys.size > 0 && keys.has(keyOf(sessionId));
    },
    write: (sessionId: string, record: SessionDeletionRecord) => {
      const file = fileOf(sessionId);
      verify(file);
      writeFileAtomicSync(file, JSON.stringify(record), { mode: 0o600 });
    },
    clear: (sessionId: string) => {
      const file = fileOf(sessionId);
      if (verify(file)) fs.rmSync(file);
    },
  };
}
