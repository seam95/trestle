import { describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { classifyLogLine, classifySshLogLine, collectSshBufferDiagnostics, collectLocalFileDiagnostics } from './local-files.js';
import { createServerDiagnosticJournal } from './server-journal.js';

describe('local file diagnostics', () => {
  it('drops arbitrary log text and only exports fixed categories', () => {
    expect(classifyLogLine('2026-09-28T10:00:00Z [error] [Unknown] failed token=secret-123 /private/file', 'web')).toBeNull();
    expect(classifyLogLine('no timestamp token=secret-123', 'web')).toBeNull();
    expect(classifyLogLine('2026-09-28T10:00:00Z [info] session token=secret-123', 'desktop')).toBeNull();
    expect(classifyLogLine('2026-09-28T10:00:00Z [info] [electron] app starting {"token":"secret-123"}', 'desktop')).toEqual({
      at: Date.parse('2026-09-28T10:00:00Z'), source: 'electron', action: 'info: app starting',
    });
    expect(classifyLogLine('[2026-09-28 10:00:00.000] [warn] [relay-identity] Generating NEW relay signing keypair (serverId changes; secret-123)', 'desktop')).toEqual({
      at: Date.parse('2026-09-28T10:00:00'), source: 'relay-identity', action: 'warning: relay signing key generated',
    });
    expect(classifyLogLine('[2026-09-28 10:00:00.000] [warn] [relay-identity] Generating NEW relay encryption keypair (secret-456)', 'desktop')).toEqual({
      at: Date.parse('2026-09-28T10:00:00'), source: 'relay-identity', action: 'warning: relay encryption key generated',
    });
    expect(classifyLogLine('2026-09-28T10:00:00Z [warn] token="[relay-identity] Generating NEW relay signing keypair"', 'desktop')).toBeNull();
    expect(classifyLogLine('[2026-09-28 10:00:00.000] [error] [electron] autoUpdater error Error: Cannot find latest-mac.yml in the latest release artifacts (https://secret-123@example.test/private?token=secret-456): HttpError: 404 ', 'desktop')).toEqual({
      at: Date.parse('2026-09-28T10:00:00'), source: 'electron', action: 'error: updater error',
      detail: 'message="Cannot find latest-mac.yml in the latest release artifacts" http=404',
    });
    expect(classifyLogLine('[2026-09-28 10:00:00.000] [error] GET /private/secret-123?token=secret-456 - 404 with id 00000000:00000000:00000000:00000000 in 20ms', 'desktop')).toEqual({
      at: Date.parse('2026-09-28T10:00:00'), source: 'desktop', action: 'error: http request failed', detail: 'method=GET route=/other http=404',
    });
  });

  it('groups repeated failed HTTP access records while retaining other errors and distinct bursts', async () => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'tr-diagnostics-'));
    try {
      const folder = path.join(home, 'Library', 'Logs', 'Pialo');
      await fs.mkdir(folder, { recursive: true });
      const start = Date.parse('2026-09-28T10:00:00Z');
      const access = (at, status = 404) => `[${new Date(at).toISOString()}] [error] GET /private/secret-123?token=secret-456 - ${status} with id 00000000:00000000:00000000:00000000 in 20ms`;
      const lines = [access(start), access(start + 1_000),
        '[2026-09-28T10:00:02.000Z] [error] [electron] autoUpdater error Bearer secret-789',
        access(start + 3_000, 503), access(start + 4_000), access(start + 11 * 60_000)];
      await fs.writeFile(path.join(folder, 'main.log'), `${lines.join('\n')}\n`);
      const result = await collectLocalFileDiagnostics({
        electronLogPath: path.join(folder, 'main.log'), home,
        env: { PIALO_DATA_DIR: path.join(home, 'data') }, journal: createServerDiagnosticJournal(),
      });
      expect(result.events).toEqual([
        { at: start, source: 'desktop', action: 'error: http request failed', detail: 'method=GET route=/other http=404 count=3 spanMs=4000' },
        { at: start + 2_000, source: 'electron', action: 'error: updater error' },
        { at: start + 3_000, source: 'desktop', action: 'error: http request failed', detail: 'method=GET route=/other http=503' },
        { at: start + 11 * 60_000, source: 'desktop', action: 'error: http request failed', detail: 'method=GET route=/other http=404' },
      ]);
      expect(JSON.stringify(result)).not.toMatch(/secret|token|private|00000000/);
    } finally {
      await fs.rm(home, { recursive: true, force: true });
    }
  });

  it('merges the process-local journal with known files in timestamp order', async () => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'tr-diagnostics-'));
    try {
      const at = Date.parse('2026-09-28T10:00:00Z');
      const journal = createServerDiagnosticJournal({ now: () => at });
      journal.record('managed launch', { attempt: 1 });
      const folder = path.join(home, 'data', 'logs');
      await fs.mkdir(folder, { recursive: true });
      await fs.writeFile(path.join(folder, 'pialo-3000.log'), '2026-09-28T10:00:01Z [info] [electron] app starting\n');
      const result = await collectLocalFileDiagnostics({ home, env: { PIALO_DATA_DIR: path.join(home, 'data') }, webPort: 3000, journal });
      expect(result.events.map(({ source, action }) => [source, action])).toEqual([
        ['server journal', 'managed launch'],
        ['electron', 'info: app starting'],
      ]);
      expect(result.coverage.find(({ source }) => source === 'server journal')?.status).toBe('read');
    } finally {
      await fs.rm(home, { recursive: true, force: true });
    }
  });

  it('joins local SSH manager history without host names, stderr, passwords or paths', () => {
    const at = 1781000000000;
    const result = collectSshBufferDiagnostics({
      entries: [{
        lines: [
          `[${at}] [INFO] phase="ready" detail=secret-123 host=private.example retry=0 requires_user_action=false`,
          `[${at + 1}] [ERROR] Connection failed for password=secret-456 at /private/file`,
          `[${at + 1}] [INFO] Not reusing the server on remote port 3099: it does not take this instance's UI password (auth status 401)`,
        ],
        phase: 'error', updatedAtMs: at + 2, retryAttempt: 1, requiresUserAction: true,
      }], omittedSources: 0,
    });
    expect(result.events).toEqual([
      { at, source: 'SSH connection 1', action: 'info: phase ready' },
      { at: at + 1, source: 'SSH connection 1', action: 'info: remote server authentication mismatch' },
      { at: at + 2, source: 'SSH connection 1', action: 'current phase error', detail: 'retry=1 userAction=true' },
    ]);
    expect(JSON.stringify(result)).not.toMatch(/secret|password|private\.example|private\/file/);
    expect(result.coverage[0]).toMatchObject({ filtered: 1, errors: 1 });
    expect(classifySshLogLine(`[${at}] [INFO] phase="injected-secret"`, 'SSH connection 1')).toBeNull();
    expect(classifySshLogLine(`[${at}] [INFO] token=secret-789 connection`, 'SSH connection 1')).toBeNull();
  });

  it('keeps the latest SSH events when the local buffer exceeds the export cap', () => {
    const lines = Array.from({ length: 8_001 }, (_, index) => `[${1781000000000 + index}] [INFO] Starting SSH connection`);
    const result = collectSshBufferDiagnostics({ entries: [{ lines }], omittedSources: 0 });
    expect(result.events).toHaveLength(8_000);
    expect(result.events[0].at).toBe(1781000000001);
    expect(result.coverage).toEqual([{ source: 'local SSH manager', status: 'truncated', omitted: 1, filtered: 0 }]);
  });

  it('counts filtered SSH info lines rather than reporting them as a successful read', () => {
    const result = collectSshBufferDiagnostics({
      entries: [{ lines: ['[1781000000000] [INFO] private output'], phase: 'secret', updatedAtMs: 1781000000000 }],
      omittedSources: 0,
    });
    expect(result.events).toEqual([]);
    expect(result.coverage).toEqual([{ source: 'local SSH manager', status: 'filtered', omitted: 0, filtered: 1 }]);
  });
});
