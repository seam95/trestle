import fs from 'node:fs';
import path from 'node:path';
import { isRecord, isString } from '../shared/object-guards.js';

const STORE_VERSION = 1;
const PASSPHRASE_ID_PATTERN = /^cred_[A-Za-z0-9_-]+$/;
const MAX_PASSPHRASE_LENGTH = 4096;
const STORE_MODE = 0o600;

interface StoredPassphrases {
  version: typeof STORE_VERSION;
  entries: Record<string, string>;
}

export interface SshPassphraseStoreOptions {
  filePath: string;
  fsImpl?: typeof fs;
  platform?: NodeJS.Platform;
  getuid?: (() => number) | null;
}

export interface SshPassphraseStore {
  create: (id: string, passphrase: string) => Promise<void>;
  read: (id: string) => Promise<string | null>;
  remove: (id: string) => Promise<void>;
}

const assertPassphraseId = (id: string): string => {
  if (!PASSPHRASE_ID_PATTERN.test(id)) {
    throw new Error('SSH passphrase id is invalid');
  }
  return id;
};

const parseStored = (raw: string): StoredPassphrases => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('SSH passphrase storage is not valid JSON');
  }
  if (!isRecord(parsed) || parsed.version !== STORE_VERSION || !isRecord(parsed.entries)) {
    throw new Error('SSH passphrase storage has an unsupported shape');
  }
  const entries: Record<string, string> = {};
  for (const [id, passphrase] of Object.entries(parsed.entries)) {
    if (!PASSPHRASE_ID_PATTERN.test(id) || !isString(passphrase) || passphrase.length === 0) continue;
    entries[id] = passphrase;
  }
  return { version: STORE_VERSION, entries };
};

export function createSshPassphraseStore(options: SshPassphraseStoreOptions): SshPassphraseStore {
  const fsImpl = options.fsImpl ?? fs;
  const platform = options.platform ?? process.platform;
  const getuid = options.getuid === undefined
    ? (process.getuid ? () => process.getuid?.() ?? -1 : null)
    : options.getuid;
  const filePath = options.filePath;
  let writeChain: Promise<void> = Promise.resolve();

  const assertSecureFile = (): fs.Stats | null => {
    let info: fs.Stats;
    try {
      info = fsImpl.lstatSync(filePath);
    } catch (error) {
      if (isRecord(error) && error.code === 'ENOENT') return null;
      throw error;
    }
    if (info.isSymbolicLink()) {
      throw new Error('SSH passphrase storage must not be a symbolic link');
    }
    if (!info.isFile()) {
      throw new Error('SSH passphrase storage is not a regular file');
    }
    if ((info.mode & 0o777) !== STORE_MODE) {
      throw new Error('SSH passphrase storage must have mode 0600');
    }
    if (platform !== 'win32' && getuid !== null && info.uid !== getuid()) {
      throw new Error('SSH passphrase storage is owned by another user');
    }
    return info;
  };

  const readRaw = (): string | null => {
    assertSecureFile();
    try {
      return fsImpl.readFileSync(filePath, 'utf8');
    } catch (error) {
      if (isRecord(error) && error.code === 'ENOENT') return null;
      throw error;
    }
  };

  const readState = (raw: string | null): StoredPassphrases => (
    raw === null ? { version: STORE_VERSION, entries: {} } : parseStored(raw)
  );

  const writeRaw = (raw: string) => {
    fsImpl.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
    const temporary = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
    try {
      const handle = fsImpl.openSync(temporary, 'wx', STORE_MODE);
      try {
        fsImpl.writeFileSync(handle, raw, 'utf8');
        fsImpl.fsyncSync(handle);
      } finally {
        fsImpl.closeSync(handle);
      }
      if (platform !== 'win32') fsImpl.chmodSync(temporary, STORE_MODE);
      fsImpl.renameSync(temporary, filePath);
    } catch (error) {
      try {
        fsImpl.rmSync(temporary, { force: true });
      } catch {
        void 0;
      }
      throw error;
    }
  };

  const update = (mutate: (state: StoredPassphrases) => boolean): Promise<void> => {
    const work = async () => {
      const previousRaw = readRaw();
      const state = readState(previousRaw);
      if (!mutate(state)) return;
      try {
        writeRaw(`${JSON.stringify(state, null, 2)}\n`);
      } catch (error) {
        if (previousRaw !== null) {
          try {
            writeRaw(previousRaw);
          } catch {
            void 0;
          }
        }
        throw error;
      }
    };
    const next = writeChain.then(work, work);
    writeChain = next.then(() => undefined, () => undefined);
    return next;
  };

  return {
    create: async (id, passphrase) => {
      const key = assertPassphraseId(id);
      const value = String(passphrase ?? '');
      if (value.length === 0 || value.length > MAX_PASSPHRASE_LENGTH) {
        throw new Error('SSH passphrase is invalid');
      }
      await update((state) => {
        state.entries[key] = value;
        return true;
      });
    },
    read: async (id) => {
      const key = assertPassphraseId(id);
      const state = readState(readRaw());
      return state.entries[key] ?? null;
    },
    remove: async (id) => {
      const key = assertPassphraseId(id);
      await update((state) => {
        if (!(key in state.entries)) return false;
        delete state.entries[key];
        return true;
      });
    },
  };
}
