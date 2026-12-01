import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const webRoot = fileURLToPath(new URL('../', import.meta.url));
const sourceCli = process.argv.includes('--source-cli');
const builtCli = process.argv.includes('--built-cli');
const installedIndex = process.argv.indexOf('--installed-cli');
const installedCli = installedIndex === -1 ? undefined : path.resolve(process.argv[installedIndex + 1]);
const expectedVersion = installedIndex === -1 ? undefined : process.argv[installedIndex + 2];
const label = installedCli ? 'Installed CLI' : sourceCli ? 'Node source CLI' : builtCli ? 'Node built CLI' : 'Node built entry';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-built-server-'));
const listener = net.createServer();
await new Promise((resolve, reject) => listener.once('error', reject).listen(0, 'localhost', resolve));
const port = listener.address().port;
await new Promise((resolve) => listener.close(resolve));
const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, PATHEXT: process.env.PATHEXT };
for (const folder of ['home', 'config', 'data', 'cache', 'state', 'pialo', 'pi']) fs.mkdirSync(path.join(root, folder));
Object.assign(env, {
  HOME: path.join(root, 'home'),
  XDG_CONFIG_HOME: path.join(root, 'config'),
  XDG_DATA_HOME: path.join(root, 'data'),
  XDG_CACHE_HOME: path.join(root, 'cache'),
  XDG_STATE_HOME: path.join(root, 'state'),
  PIALO_DATA_DIR: path.join(root, 'pialo'),
  PIALO_RELAY_HOST: 'off',
  PI_CODING_AGENT_DIR: path.join(root, 'pi'),
  PI_OFFLINE: '1',
});
if (sourceCli || builtCli || installedCli) Object.assign(env, { BUN_BINARY: path.join(root, 'bun-not-installed') });
const log = fs.openSync(path.join(root, 'server.log'), 'w');
const args = installedCli
  ? ['serve', '--foreground']
  : sourceCli
  ? [path.join(webRoot, 'bin/cli.js'), 'serve', '--foreground', '--api-only']
  : builtCli
    ? [path.join(webRoot, 'build/bin/cli.js'), 'serve', '--foreground']
    : [path.join(webRoot, 'build/server/index.js')];
const child = spawn(installedCli ?? process.execPath, [...args, '--host', 'localhost', '--port', String(port)], {
  cwd: installedCli ? path.dirname(path.dirname(path.dirname(installedCli))) : webRoot,
  env, detached: process.platform !== 'win32', windowsHide: true, stdio: ['ignore', log, log],
});
const exited = new Promise((resolve) => {
  child.once('error', (error) => resolve(error));
  child.once('exit', (code, signal) => resolve({ code, signal }));
});
try {
  const deadline = Date.now() + 60_000;
  let ready = false;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error(fs.readFileSync(path.join(root, 'server.log'), 'utf8'));
    try {
      const response = await fetch(`http://localhost:${port}/health`, { signal: AbortSignal.timeout(1_000) });
      const health = await response.json();
      if (response.ok && health.status === 'ok' && health.piHostReady === true && (!expectedVersion || health.pialoVersion === expectedVersion)) {
        ready = true;
        break;
      }
    } catch {}
    await delay(100);
  }
  if (!ready) throw new Error(`Built Node entry did not answer:\n${fs.readFileSync(path.join(root, 'server.log'), 'utf8')}`);
  for (const route of [...(sourceCli ? [] : ['/']), '/api/diagnostics/local-files', '/api/version']) {
    const response = await fetch(`http://localhost:${port}${route}`, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`${route}: HTTP ${response.status}`);
    if (route === '/') {
      const html = await response.text();
      if (!html.toLowerCase().includes('<!doctype html')) throw new Error('UI response is not HTML');
      const src = html.match(/<script\b(?=[^>]*\btype="module")[^>]*\bsrc="([^"<>]+)"/i)?.[1];
      const entry = src && new URL(src, response.url);
      if (!entry || entry.origin !== new URL(response.url).origin) throw new Error('UI response has no local module entry');
      const script = await fetch(entry, { signal: AbortSignal.timeout(10_000) });
      if (!script.ok || !/javascript/.test(script.headers.get('content-type') ?? '')) {
        throw new Error(`UI entry is not JavaScript (HTTP ${script.status})`);
      }
      await script.arrayBuffer();
      console.log(`${label} ${entry.pathname}: ${script.status}`);
    } else {
      const result = await response.json();
      if (route.endsWith('local-files') && (!Array.isArray(result.events) || !Array.isArray(result.coverage))) throw new Error('Invalid diagnostic snapshot');
      if (route === '/api/version' && (!Number.isInteger(result.piProtocolVersion) || result.pialoVersion === undefined || (expectedVersion && result.pialoVersion !== expectedVersion))) throw new Error('Version response does not report the expected Pialo and Pi versions');
    }
    console.log(`${label} ${route}: 200`);
  }
  console.log(`${label} /health: 200; port=${port}; pid=${child.pid}`);
} finally {
  const signalled = child.kill('SIGTERM');
  const abort = new AbortController();
  const stopped = await Promise.race([exited, delay(35_000, false, { signal: abort.signal })]);
  abort.abort();
  if (process.platform !== 'win32' && child.pid) {
    try {
      process.kill(-child.pid, stopped ? 'SIGTERM' : 'SIGKILL');
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
  } else if (!stopped) child.kill('SIGKILL');
  const exit = await exited;
  fs.closeSync(log);
  fs.rmSync(root, { recursive: true, force: true });
  const expectedExit = sourceCli || builtCli || installedCli ? 143 : 0;
  if (!signalled || !stopped || exit.code !== expectedExit) {
    throw new Error(`${label} did not exit with ${expectedExit} after SIGTERM (observed ${exit.code ?? exit.signal ?? exit.message})`);
  }
  console.log(`${label} SIGTERM exit: ${exit.code}`);
}
