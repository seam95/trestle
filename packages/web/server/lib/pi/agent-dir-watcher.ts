import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { parse, type ParseError } from 'jsonc-parser';

import { isRecord } from '../shared/object-guards.js';

const DEBOUNCE_MS = 150;

export function createAgentDirWatcher({ agentDir, onModelsChanged, onSettingsChanged, onSettingsUnreadable, log }: {
  agentDir: string;
  onModelsChanged: () => Promise<void>;
  onSettingsChanged: () => void | Promise<void>;
  onSettingsUnreadable?: () => void;
  log: { warn: (message: string) => void };
}) {
  const files = [
    { name: 'models.json', apply: onModelsChanged },
    { name: 'settings.json', apply: onSettingsChanged },
  ];
  const observed = new Map<string, string | null>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let watcher: fs.FSWatcher | undefined;
  let pending = false;
  let running = false;
  let closed = false;

  function readFingerprint(name: string): string | null {
    try {
      const content = fs.readFileSync(path.join(agentDir, name), 'utf8');
      const source = content.replace(/^\uFEFF/, '');
      const errors: ParseError[] = [];
      const value: unknown = name === 'models.json'
        ? parse(source, errors, { allowTrailingComma: true })
        : JSON.parse(source);
      if (errors.length || !isRecord(value)) throw new Error('Invalid configuration object');
      return createHash('sha256').update(content).digest('hex');
    } catch (cause) {
      if (isRecord(cause) && cause.code === 'ENOENT') return null;
      throw cause;
    }
  }

  async function scan(): Promise<void> {
    if (closed || running) return;
    running = true;
    try {
      while (pending && !closed) {
        pending = false;
        for (const { name, apply } of files) {
          if (closed) return;
          try {
            const fingerprint = readFingerprint(name);
            if (fingerprint === observed.get(name)) continue;
            await apply();
            observed.set(name, fingerprint);
          } catch {
            observed.delete(name);
            if (name === 'settings.json') onSettingsUnreadable?.();
            log.warn(`Could not apply a change to Pi's ${name}`);
          }
        }
      }
    } finally {
      running = false;
    }
  }

  for (const { name } of files) {
    try {
      observed.set(name, readFingerprint(name));
    } catch {
      log.warn(`Could not read Pi's ${name} when starting the watcher`);
    }
  }

  try {
    fs.mkdirSync(agentDir, { recursive: true, mode: 0o700 });
    watcher = fs.watch(agentDir, { persistent: false }, (_event, filename) => {
      if (filename && !files.some(({ name }) => name === filename)) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        pending = true;
        void scan();
      }, DEBOUNCE_MS);
      timer.unref();
    });
    watcher.on('error', () => log.warn('Pi configuration watcher stopped'));
  } catch {
    log.warn('Could not start the Pi configuration watcher');
  }

  return {
    close: () => {
      closed = true;
      clearTimeout(timer);
      watcher?.close();
    },
  };
}
