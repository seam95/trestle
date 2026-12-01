import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll } from 'vitest';

// Every test file starts with its own empty Pialo data directory. The
// server modules resolve `PIALO_DATA_DIR` when they load and fall back
// to ~/.config/pialo, so a file that imports one before choosing a
// directory read the developer's real settings and wrote their auth store
// (it rewrote a real source-control-auth.json once). Suites that need a
// specific directory still set their own.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-test-data-'));
process.env.HOME = path.join(dataDir, 'home');
fs.mkdirSync(process.env.HOME, { recursive: true });
process.env.PIALO_DATA_DIR = dataDir;
process.env.PI_CODING_AGENT_DIR = path.join(dataDir, 'pi-agent');
fs.mkdirSync(process.env.PI_CODING_AGENT_DIR, { recursive: true });

afterAll(() => {
  fs.rmSync(dataDir, { recursive: true, force: true });
});
