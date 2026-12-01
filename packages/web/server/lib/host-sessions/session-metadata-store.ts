import { asNonEmptyString } from '../shared/guards.js';
import fsDefault from 'node:fs';
import pathDefault from 'node:path';
import { z } from 'zod';

import { hasCode, hasMessage } from './contracts.js';
import type { FileStoreOptions } from './contracts.js';

const FILE_NAME = 'session-metadata.json';
const LEGACY_FILE_NAME = 'sessions-metadata.json';

const metadataSchema = z.looseObject({});
export type SessionMetadata = z.infer<typeof metadataSchema>;

const isPlainObject = (value: unknown): value is SessionMetadata => value !== null && typeof value === 'object' && !Array.isArray(value);

export const mergeMetadataPatch = (current: SessionMetadata | unknown, patch: SessionMetadata | unknown): SessionMetadata => {
  const base: SessionMetadata = isPlainObject(current) ? { ...current } : {};
  if (!isPlainObject(patch)) return base;
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) {
      delete base[key];
      continue;
    }
    if (isPlainObject(value)) {
      const previous = base[key];
      base[key] = mergeMetadataPatch(isPlainObject(previous) ? previous : undefined, value);
    } else {
      base[key] = value;
    }
  }
  return base;
};

export interface MetadataReadOptions {
  directory?: string;
  signal?: AbortSignal | undefined;
}

export type MetadataDecider = (current: SessionMetadata | undefined) => SessionMetadata | null;

export const createSessionMetadataStore = ({
  dataDir,
  fsPromises = fsDefault.promises,
  path = pathDefault,
  now = Date.now,
}: FileStoreOptions) => {
  const filePath = path.join(dataDir, FILE_NAME);
  const legacyPath = path.join(dataDir, LEGACY_FILE_NAME);
  const records = new Map<string, SessionMetadata>();
  let loaded: Promise<void> | null = null;
  let writeChain: Promise<void> = Promise.resolve();
  let mutationChain: Promise<unknown> = Promise.resolve();

  const parseRecords = (raw: string): Map<string, SessionMetadata> => {
    const parsed: unknown = JSON.parse(raw);
    const result = new Map<string, SessionMetadata>();
    if (!isPlainObject(parsed)) throw new Error('session metadata file is not a JSON object');
    for (const [sessionID, value] of Object.entries(parsed)) {
      const id = asNonEmptyString(sessionID);
      if (id && isPlainObject(value)) result.set(id, value);
    }
    return result;
  };

  const readFile = async (target: string): Promise<Map<string, SessionMetadata> | null> => {
    let raw: string;
    try {
      raw = await fsPromises.readFile(target, 'utf8');
    } catch (error) {
      if (hasCode(error) && error.code === 'ENOENT') return null;
      throw new Error(`session metadata is unavailable: ${(hasMessage(error) ? error.message : undefined) ?? error}`);
    }
    try {
      return parseRecords(raw);
    } catch (error) {
      const backup = `${target}.corrupt-${now()}`;
      await fsPromises.rename(target, backup).catch(() => undefined);
      console.warn(`[host-sessions] session metadata was unreadable and was moved to ${backup}: ${(hasMessage(error) ? error.message : undefined) ?? error}`);
      return null;
    }
  };

  const persist = () => {
    const write = async () => {
      await fsPromises.mkdir(path.dirname(filePath), { recursive: true });
      const temporary = `${filePath}.${process.pid}.tmp`;
      const raw = JSON.stringify(Object.fromEntries(records), null, 2);
      await fsPromises.writeFile(temporary, raw, { encoding: 'utf8', mode: 0o600 });
      await fsPromises.rename(temporary, filePath);
    };
    const next = writeChain.then(write, write);
    writeChain = next.then(() => undefined, () => undefined);
    return next;
  };

  const load = () => {
    if (!loaded) {
      loaded = (async () => {
        const current = await readFile(filePath);
        if (current) {
          for (const [sessionID, metadata] of current) records.set(sessionID, metadata);
          return;
        }
        const legacy = await readFile(legacyPath);
        if (legacy) {
          for (const [sessionID, metadata] of legacy) records.set(sessionID, metadata);
          if (records.size > 0) await persist();
          await fsPromises.rename(legacyPath, `${legacyPath}.migrated`).catch((error) => {
            if (!hasCode(error) || error.code !== 'ENOENT') throw error;
          });
        }
      })().catch((error) => {
        loaded = null;
        throw error;
      });
    }
    return loaded;
  };

  const runMutation = <Result>(work: () => Promise<Result>): Promise<Result> => {
    const next = mutationChain.then(work, work);
    mutationChain = next.then(() => undefined, () => undefined);
    return next;
  };

  const get = async (sessionID: string | null, { signal }: MetadataReadOptions = {}) => {
    signal?.throwIfAborted();
    const id = asNonEmptyString(sessionID);
    if (!id) return {};
    await load();
    signal?.throwIfAborted();
    return records.get(id) ?? {};
  };

  const setSessionMetadata = async (sessionID: string, patch: SessionMetadata, { directory = '' }: MetadataReadOptions = {}) => {
    const id = asNonEmptyString(sessionID);
    if (!id) throw new Error('a session id is required to store session metadata');
    if (!isPlainObject(patch)) throw new Error('a session metadata patch must be an object');
    await load();
    void directory;

    return runMutation(async () => {
      const current = records.get(id);
      const merged = mergeMetadataPatch(current, patch);
      records.set(id, merged);
      try {
        await persist();
      } catch (error) {
        if (current === undefined) records.delete(id);
        else records.set(id, current);
        throw error;
      }
      return merged;
    });
  };

  const updateSessionMetadata = async (sessionID: string, decide: MetadataDecider, { directory = '' }: MetadataReadOptions = {}) => {
    const id = asNonEmptyString(sessionID);
    if (!id) throw new Error('a session id is required to store session metadata');
    await load();
    void directory;

    return runMutation(async () => {
      const current = records.get(id);
      const patch = decide(current);
      if (!isPlainObject(patch)) return { metadata: current ?? {}, changed: false };
      const merged = mergeMetadataPatch(current, patch);
      records.set(id, merged);
      try {
        await persist();
      } catch (error) {
        if (current === undefined) records.delete(id);
        else records.set(id, current);
        throw error;
      }
      return { metadata: merged, changed: true };
    });
  };

  const setSessionMetadataIfCurrent = async (
    sessionID: string,
    patch: SessionMetadata,
    expected: SessionMetadata,
    options?: MetadataReadOptions,
  ) => updateSessionMetadata(sessionID, (current) => (
    JSON.stringify(current ?? {}) === JSON.stringify(expected) ? patch : null
  ), options);

  const remove = async (sessionID: string) => {
    const id = asNonEmptyString(sessionID);
    if (!id) return false;
    await load();

    return runMutation(async () => {
      const current = records.get(id);
      if (current === undefined) return false;
      records.delete(id);
      try {
        await persist();
      } catch (error) {
        records.set(id, current);
        throw error;
      }
      return true;
    });
  };

  const migrateLegacy = async () => {
    await load();
    return records.size;
  };

  return {
    get,
    setSessionMetadata,
    updateSessionMetadata,
    setSessionMetadataIfCurrent,
    remove,
    migrateLegacy,
    legacyPath,
  };
};
