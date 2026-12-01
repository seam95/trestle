#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { WebSocket } from 'ws';

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverEntry = path.join(webRoot, 'build', 'server', 'index.js');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-pi-smoke-'));
const dataDir = path.join(root, 'data');
const agentDir = path.join(root, 'agent');
const projectDir = path.join(root, 'project');
const extensionDir = fs.mkdtempSync(path.join(webRoot, '.smoke-pi-extension-'));
const failures = [];
const children = new Set();

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

function log(message) {
  console.log(`[smoke] ${message}`);
}

function check(condition, label) {
  if (condition) {
    log(`PASS ${label}`);
    return;
  }
  failures.push(label);
  console.error(`[smoke] FAIL ${label}`);
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function waitFor(task, label, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const value = await task();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await delay(100);
  }
  throw new Error(`${label} timed out${lastError ? `: ${lastError.message}` : ''}`);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });
}

function httpRequest(port, pathname, options = {}) {
  return new Promise((resolve, reject) => {
    const request = http.request(
      { host: '127.0.0.1', port, path: pathname, method: options.method ?? 'GET', headers: options.headers ?? {} },
      (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => {
          resolve({
            status: response.statusCode,
            headers: response.headers,
            body: Buffer.concat(chunks),
          });
        });
      },
    );
    request.once('error', reject);
    request.end();
  });
}

async function startServer(extraEnv = {}) {
  const port = await freePort();
  const child = spawn(process.execPath, [serverEntry, '--port', String(port)], {
    cwd: webRoot,
    env: {
      ...process.env,
      PIALO_DATA_DIR: dataDir,
      PI_CODING_AGENT_DIR: agentDir,
      PIALO_RELAY_HOST: 'off',
      PIALO_HOST: '127.0.0.1',
      PIALO_UI_PASSWORD: '',
      PIALO_ALLOW_DEV_ORIGINS: '0',
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.add(child);
  const output = [];
  child.stdout.on('data', (chunk) => output.push(String(chunk)));
  child.stderr.on('data', (chunk) => output.push(String(chunk)));
  child.once('exit', () => children.delete(child));
  await waitFor(async () => {
    const response = await httpRequest(port, '/health');
    return response.status === 200;
  }, 'server health').catch((error) => {
    throw new Error(`${error.message}\n${output.join('')}`);
  });
  return { port, child, output };
}

function socketMessages(socket) {
  const queue = [];
  const waiters = [];
  socket.on('message', (data) => {
    const frame = JSON.parse(String(data));
    const waiter = waiters.shift();
    if (waiter) waiter(frame);
    else queue.push(frame);
  });
  socket.on('error', () => {});
  return {
    next: (timeoutMs = 15_000) => {
      if (queue.length > 0) return Promise.resolve(queue.shift());
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('websocket frame timed out')), timeoutMs);
        waiters.push((frame) => {
          clearTimeout(timer);
          resolve(frame);
        });
      });
    },
    pending: () => queue.length,
  };
}

async function connectSocket(port, clientKey = 'smoke-client') {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/api/pi/ws?client=${clientKey}&protocol=1`);
  children.add(socket);
  socket.once('close', () => children.delete(socket));
  const messages = socketMessages(socket);
  const welcome = await messages.next();
  return { socket, messages, welcome };
}

async function rpc(socket, messages, id, method, params) {
  socket.send(JSON.stringify({ id, method, params }));
  for (;;) {
    const frame = await messages.next();
    if (frame.channel) continue;
    if (frame.id !== id) continue;
    if (!frame.ok) throw new Error(`${method} failed: ${frame.errorCode ?? ''} ${frame.error ?? ''}`);
    return frame.result;
  }
}

async function createFixtureSession() {
  const { SessionManager } = await import('@earendil-works/pi-coding-agent');
  const manager = SessionManager.create(fs.realpathSync(projectDir));
  const now = Date.now();
  manager.appendMessage({
    role: 'user',
    content: [
      { type: 'text', text: 'look at this picture' },
      { type: 'image', mimeType: 'image/png', data: png.toString('base64') },
    ],
    timestamp: now,
  });
  manager.appendMessage({
    role: 'assistant',
    content: [
      { type: 'text', text: 'reading' },
      { type: 'toolCall', id: 'dangling-call', name: 'read', arguments: { path: 'README.md' } },
    ],
    api: 'openai-responses',
    provider: 'openai',
    model: 'smoke-model',
    usage: {
      input: 1,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: 'toolUse',
    timestamp: now + 1,
  });
  const sessionPath = manager.getSessionFile();
  if (!sessionPath) throw new Error('the fixture session was not persisted');
  return { sessionPath, id: manager.getSessionId() };
}

async function createExternalExtension() {
  const extensionPath = path.join(extensionDir, 'external-extension.ts');
  fs.writeFileSync(
    extensionPath,
    [
      "import { SettingsManager } from '@earendil-works/pi-coding-agent';",
      'export default function extension() {',
      '  void SettingsManager;',
      '}',
      '',
    ].join('\n'),
  );
  const pi = await import('@earendil-works/pi-coding-agent');
  const loader = new pi.DefaultResourceLoader({
    cwd: extensionDir,
    agentDir,
    settingsManager: pi.SettingsManager.inMemory({}),
    noExtensions: true,
    additionalExtensionPaths: [extensionPath],
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
  });
  await loader.reload();
  const errors = loader.getExtensions().errors;
  check(errors.length === 0, 'external TypeScript extension loads without ERR_MODULE_NOT_FOUND');
}

async function main() {
  if (!fs.existsSync(serverEntry)) throw new Error(`Build the server first: missing ${serverEntry}`);
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(agentDir, { recursive: true });
  fs.mkdirSync(projectDir, { recursive: true });
  process.env.PI_CODING_AGENT_DIR = agentDir;
  process.env.PIALO_DATA_DIR = dataDir;
  const fixture = await createFixtureSession();

  await createExternalExtension();

  const { port, child, output } = await startServer();
  const connected = await connectSocket(port);
  check(connected.welcome.channel === 'server.welcome', 'authenticated handshake receives server.welcome');
  check(connected.welcome.data.protocolVersion === 1, 'welcome carries protocol version 1');

  const anonymous = await httpRequest(port, '/api/pi/ws');
  check(anonymous.status !== 101, 'plain HTTP never upgrades the websocket route');

  const sessions = await rpc(connected.socket, connected.messages, 'list-1', 'session.list', {
    directory: projectDir,
  });
  check(sessions.sessions.some((session) => session.sessionId === fixture.id), 'session.list reads the fixture transcript');

  const external = await rpc(connected.socket, connected.messages, 'external-1', 'session.list', {
    directory: extensionDir,
  });
  check(Array.isArray(external.sessions), 'session.list accepts the external extension directory');

  const first = await rpc(connected.socket, connected.messages, 'create-1', 'session.create', {
    directory: projectDir,
  });
  const replay = await rpc(connected.socket, connected.messages, 'create-1', 'session.create', {
    directory: projectDir,
  });
  check(first.session.sessionId === replay.session.sessionId, 'a repeated request id replays the first result');
  check(first.session.live === true, 'session.create returns a live session');

  const models = await rpc(connected.socket, connected.messages, 'models-1', 'model.list', {});
  check(Array.isArray(models.models), 'model.list returns a model array');

  const fixtureMessages = await rpc(connected.socket, connected.messages, 'messages-1', 'session.getMessages', {
    directory: projectDir,
    sessionId: fixture.id,
  });
  check(fixtureMessages.messages.length >= 2, 'session.getMessages returns the transcript');
  const imageRef = JSON.stringify(fixtureMessages.messages).match(/"ref":"([^"]+)"/);
  check(Boolean(imageRef), 'inline image data is projected to a ref');
  if (imageRef) {
    const imagePath = imageRef[1].replace(/\\\//g, '/');
    const image = await httpRequest(port, imagePath);
    check(image.status === 200, 'image ref serves the image');
    check(image.headers['cache-control'] === 'private, no-store', 'image response is private and unstoreable');
    check(
      String(image.headers['content-security-policy'] ?? '').includes("default-src 'none'"),
      'image response locks its content security policy',
    );
    check(
      (await httpRequest(port, imagePath, { method: 'HEAD' })).status === 200,
      'HEAD serves the image headers',
    );
  }

  const types = fs.readFileSync(fixture.sessionPath, 'utf8');
  check(types.includes('dangling-call') && types.includes('toolResult'), 'a dangling tool call is repaired on open');

  await rpc(connected.socket, connected.messages, 'rename-1', 'session.rename', {
    directory: projectDir,
    sessionId: first.session.sessionId,
    title: 'Smoke title',
  });
  const renamed = await rpc(connected.socket, connected.messages, 'list-2', 'session.list', {
    directory: projectDir,
  });
  check(
    renamed.sessions.some((session) => session.title === 'Smoke title'),
    'session.rename updates the title',
  );

  connected.socket.send('{ not json');
  const malformed = await connected.messages.next();
  check(malformed.errorCode === 'FRAME_INVALID', 'a malformed frame returns a typed error');
  connected.socket.send(JSON.stringify({ ack: ['create-1'] }));
  connected.socket.send(JSON.stringify({ resume: ['list-1'] }));
  const afterAck = await rpc(connected.socket, connected.messages, 'models-2', 'model.list', {});
  check(Array.isArray(afterAck.models), 'the socket survives malformed, ack and resume frames');

  await rpc(connected.socket, connected.messages, 'delete-1', 'session.delete', {
    directory: projectDir,
    sessionId: fixture.id,
  });
  check(!fs.existsSync(fixture.sessionPath), 'session.delete moves the transcript to the trash');
  if (imageRef) {
    const imagePath = imageRef[1].replace(/\\\//g, '/');
    const gone = await httpRequest(port, imagePath);
    check(gone.status === 404, 'a deleted session stops serving its images');
  }

  await rpc(connected.socket, connected.messages, 'dispose-1', 'session.dispose', {
    sessionId: first.session.sessionId,
  });
  const afterDispose = await rpc(connected.socket, connected.messages, 'list-3', 'session.list', {
    directory: projectDir,
  });
  check(
    !afterDispose.sessions.some((session) => session.sessionId === first.session.sessionId && session.live),
    'session.dispose unloads the live session',
  );

  connected.socket.close();
  const exit = new Promise((resolve) => child.once('exit', (code, signal) => resolve({ code, signal })));
  child.kill('SIGTERM');
  const stopped = await Promise.race([exit, delay(15_000).then(() => ({ code: 'timeout', signal: null }))]);
  check(stopped.code === 0 || stopped.signal === 'SIGTERM', 'graceful shutdown exits cleanly');
  if (stopped.code === 'timeout') {
    console.error(output.join(''));
    child.kill('SIGKILL');
  }

  const securePort = await freePort();
  const secure = spawn(process.execPath, [serverEntry, '--port', String(securePort)], {
    cwd: webRoot,
    env: {
      ...process.env,
      PIALO_DATA_DIR: path.join(root, 'secure-data'),
      PI_CODING_AGENT_DIR: path.join(root, 'secure-agent'),
      PIALO_RELAY_HOST: 'off',
      PIALO_HOST: '127.0.0.1',
      PIALO_UI_PASSWORD: 'smoke-test-password',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.add(secure);
  secure.once('exit', () => children.delete(secure));
  await waitFor(async () => (await httpRequest(securePort, '/health')).status === 200, 'secure server health');
  const rejected = await new Promise((resolve) => {
    const socket = new WebSocket(`ws://127.0.0.1:${securePort}/api/pi/ws?client=secure&protocol=1`);
    socket.once('unexpected-response', (_request, response) => resolve(response.statusCode));
    socket.once('error', () => resolve(0));
  });
  check(rejected === 401, 'a password-protected host refuses an unauthenticated websocket');
  const protectedImages = await httpRequest(securePort, `/api/pi/images/anything/${'a'.repeat(64)}`);
  check(protectedImages.status === 401, 'a password-protected host refuses unauthenticated images');
  secure.kill('SIGTERM');
  await Promise.race([
    new Promise((resolve) => secure.once('exit', resolve)),
    delay(10_000),
  ]);
}

try {
  await main();
} catch (error) {
  failures.push(error instanceof Error ? error.message : String(error));
  console.error(error);
} finally {
  for (const child of children) {
    if (typeof child.kill === 'function') child.kill('SIGKILL');
  }
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(extensionDir, { recursive: true, force: true });
}

if (failures.length > 0) {
  console.error(`\n[smoke] ${failures.length} failure(s):`);
  for (const failure of failures) console.error(` - ${failure}`);
  process.exit(1);
}
console.log('\n[smoke] all Pi host smoke checks passed');
