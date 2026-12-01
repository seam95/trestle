import crypto from 'node:crypto';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import path from 'node:path';

import { z } from 'zod';

import { withFileLock } from '../shared/file-lock.js';
import { hasErrorCode } from '../shared/guards.js';

const FILE_NAME = 'session-pins.json';
const METADATA_FILE_NAME = 'session-metadata.json';
const SESSION_ID = /^[A-Za-z0-9_-]{4,128}$/;
export const MAX_PINS_PER_KIND = 200;
const MAX_RESPONSE_STYLE = 4000;

const storedPinsSchema = z.object({
  notes: z.array(z.string()).optional(),
  plans: z.array(z.string()).optional(),
  responseStyleInstruction: z.string().optional(),
});
type StoredPinsInput = z.infer<typeof storedPinsSchema>;

const storedFileSchema = z.object({
  version: z.number().optional(),
  sessions: z.record(z.string(), z.unknown()),
});

const legacyEntrySchema = z.object({
  pialo: z.object({
    project_context_pins: storedPinsSchema.optional(),
  }).optional(),
});

export interface SessionPinsRecord {
  notes: string[];
  plans: string[];
  responseStyleInstruction?: string;
}

export type SessionPinsUpdater = (current: SessionPinsRecord | null) => SessionPinsRecord | null | Promise<SessionPinsRecord | null>;

export interface SessionPinsStore {
  get: (sessionId: string) => Promise<SessionPinsRecord | null>;
  update: (sessionId: string, update: SessionPinsUpdater) => Promise<SessionPinsRecord | null>;
  remove: (sessionId: string) => Promise<void>;
}

export const isValidSessionId = (value: string): boolean => SESSION_ID.test(value);

const pinList = (values: string[]): string[] => {
  const seen = new Set<string>();
  const pins: string[] = [];
  for (const entry of values) {
    const id = entry.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    pins.push(id);
    if (pins.length >= MAX_PINS_PER_KIND) break;
  }
  return pins;
};

const normalizeRecord = (value: StoredPinsInput): SessionPinsRecord | null => {
  const notes = pinList(value.notes ?? []);
  const plans = pinList(value.plans ?? []);
  const instruction = (value.responseStyleInstruction ?? '').trim().slice(0, MAX_RESPONSE_STYLE);
  if (notes.length === 0 && plans.length === 0 && !instruction) return null;
  return instruction ? { notes, plans, responseStyleInstruction: instruction } : { notes, plans };
};

const assertNotSymlink = (target: string): fs.Stats | null => {
  let stats: fs.Stats;
  try {
    stats = fs.lstatSync(target);
  } catch (error) {
    if (hasErrorCode(error, 'ENOENT')) return null;
    throw error;
  }
  if (stats.isSymbolicLink() || !stats.isFile()) {
    throw new Error(`session pins path is not a regular file: ${target}`);
  }
  return stats;
};

const assertDirectoryChain = (dataDir: string): void => {
  const parent = path.dirname(dataDir);
  if (parent !== dataDir) assertDirectoryChain(parent);
  const stats = fs.lstatSync(dataDir, { throwIfNoEntry: false });
  if (stats && !stats.isDirectory()) {
    throw new Error(`session pins directory is not a directory: ${dataDir}`);
  }
};

export const createSessionPinsStore = ({ dataDir }: { dataDir: string }): SessionPinsStore => {
  dataDir = path.resolve(dataDir);
  const filePath = path.join(dataDir, FILE_NAME);
  const metadataPaths = [METADATA_FILE_NAME, 'sessions-metadata.json'].map((name) => path.join(dataDir, name));

  const readRecordsLocked = async (): Promise<Map<string, SessionPinsRecord>> => {
    const pinsFile = assertNotSymlink(filePath);
    if (!pinsFile) {
      const metadata = metadataPaths.find((candidate) => assertNotSymlink(candidate));
      const records = metadata ? await migrateLocked(metadata) : new Map<string, SessionPinsRecord>();
      if (metadata) await writeRecordsLocked(records);
      return records;
    }

    let raw: string;
    try {
      raw = await fsPromises.readFile(filePath, 'utf8');
    } catch (error) {
      throw new Error(`session pins are unavailable: ${(error instanceof Error ? error.message : undefined) ?? String(error)}`);
    }
    try {
      const parsed = storedFileSchema.parse(JSON.parse(raw));
      const records = new Map<string, SessionPinsRecord>();
      for (const [sessionId, value] of Object.entries(parsed.sessions)) {
        if (!SESSION_ID.test(sessionId)) continue;
        const input = storedPinsSchema.safeParse(value);
        if (!input.success) continue;
        const record = normalizeRecord(input.data);
        if (record) records.set(sessionId, record);
      }
      return records;
    } catch (error) {
      const backup = `${filePath}.corrupt-${Date.now()}-${crypto.randomUUID()}`;
      await fsPromises.writeFile(backup, raw, { flag: 'wx', mode: 0o600 });
      const empty = new Map<string, SessionPinsRecord>();
      await writeRecordsLocked(empty);
      console.warn(`[session-pins] unreadable store backed up to ${backup}: ${error instanceof Error ? error.message : String(error)}`);
      return empty;
    }
  };

  const migrateLocked = async (metadataPath: string): Promise<Map<string, SessionPinsRecord>> => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(await fsPromises.readFile(metadataPath, 'utf8'));
    } catch (error) {
      if (hasErrorCode(error, 'ENOENT')) return new Map<string, SessionPinsRecord>();
      throw new Error(`session metadata is unavailable: ${(error instanceof Error ? error.message : undefined) ?? String(error)}`);
    }
    const entries = z.record(z.string(), z.unknown()).safeParse(parsed);
    if (!entries.success) return new Map<string, SessionPinsRecord>();
    const records = new Map<string, SessionPinsRecord>();
    for (const [sessionId, metadata] of Object.entries(entries.data)) {
      if (!SESSION_ID.test(sessionId)) continue;
      const entry = legacyEntrySchema.safeParse(metadata);
      if (!entry.success) continue;
      const pins = entry.data.pialo?.project_context_pins;
      if (!pins) continue;
      const record = normalizeRecord(pins);
      if (record) records.set(sessionId, record);
    }
    return records;
  };

  const writeRecordsLocked = async (records: Map<string, SessionPinsRecord>): Promise<void> => {
    assertDirectoryChain(dataDir);
    assertNotSymlink(filePath);
    const temporary = path.join(dataDir, `.${FILE_NAME}.${process.pid}.${crypto.randomUUID()}.tmp`);
    try {
      const handle = await fsPromises.open(temporary, 'wx', 0o600);
      try {
        await handle.writeFile(JSON.stringify({ version: 1, sessions: Object.fromEntries(records) }, null, 2));
        await handle.chmod(0o600);
        await handle.sync();
      } finally {
        await handle.close();
      }
      await fsPromises.rename(temporary, filePath);
    } catch (error) {
      await fsPromises.rm(temporary, { force: true }).catch(() => undefined);
      throw error;
    }
  };

  const withStoreLock = async <Result>(operation: () => Promise<Result>): Promise<Result> => {
    assertDirectoryChain(dataDir);
    await fsPromises.mkdir(dataDir, { recursive: true, mode: 0o700 });
    assertDirectoryChain(dataDir);
    return withFileLock(`${filePath}.lock`, async () => {
      assertDirectoryChain(dataDir);
      return operation();
    });
  };

  const get = async (sessionId: string): Promise<SessionPinsRecord | null> => {
    if (!SESSION_ID.test(sessionId)) return null;
    return withStoreLock(async () => (await readRecordsLocked()).get(sessionId) ?? null);
  };

  const update = async (sessionId: string, updater: SessionPinsUpdater): Promise<SessionPinsRecord | null> => {
    if (!SESSION_ID.test(sessionId)) throw new Error('invalid session id');
    return withStoreLock(async () => {
      const records = await readRecordsLocked();
      const proposed = await updater(records.get(sessionId) ?? null);
      const next = proposed ? normalizeRecord(proposed) : null;
      if (next) records.set(sessionId, next);
      else records.delete(sessionId);
      await writeRecordsLocked(records);
      return next;
    });
  };

  return {
    get,
    update,
    remove: async (sessionId) => {
      if (!SESSION_ID.test(sessionId)) return;
      await update(sessionId, () => null);
    },
  };
};
