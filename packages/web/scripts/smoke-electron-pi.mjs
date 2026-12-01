#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

import { WebSocket } from 'ws';

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const electronDir = path.resolve(webRoot, '..', 'electron');
const electronExecutable = createRequire(path.join(electronDir, 'package.json'))('electron');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-electron-pi-'));
const dataDir = path.join(root, 'data');
const userDataDir = path.join(root, 'user-data');
const projectDir = path.join(root, 'project');
const failures = [];
const children = new Set();
let stubServer = null;
let electronChild = null;

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (message) => console.log(`[electron-e2e] ${message}`);
function check(condition, label) {
  if (condition) {
    log(`PASS ${label}`);
    return;
  }
  failures.push(label);
  console.error(`[electron-e2e] FAIL ${label}`);
}

const freePort = () => new Promise((resolve, reject) => {
  const probe = net.createServer();
  probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const address = probe.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    probe.close(() => resolve(port));
  });
});

const httpRequest = (port, pathname, options = {}) => new Promise((resolve, reject) => {
  const request = httpRequestModule.request({
    host: '127.0.0.1', port, path: pathname, method: options.method ?? 'GET', headers: options.headers ?? {},
  }, (response) => {
    const chunks = [];
    response.on('data', (chunk) => chunks.push(chunk));
    response.on('end', () => resolve({ status: response.statusCode, body: Buffer.concat(chunks) }));
  });
  request.once('error', reject);
  request.end(options.body);
});
import httpRequestModule from 'node:http';

function startStub() {
  const requests = [];
  const server = httpRequestModule.createServer((request, response) => {
    if (request.url === '/v1/models') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ data: [{ id: 'stub-model' }] }));
      return;
    }
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      requests.push(body);
      response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      const send = (delta, finish = null) => response.write(`data: ${JSON.stringify({
        id: 'chatcmpl-stub', object: 'chat.completion.chunk', model: 'stub-model',
        choices: [{ index: 0, delta, finish_reason: finish }],
      })}\n\n`);
      send({ role: 'assistant' });
      send({ content: 'electron stub reply' });
      send({}, 'stop');
      response.end('data: [DONE]\n\n');
    });
  });
  return {
    server,
    requests,
    listen: () => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port))),
  };
}

function socketMessages(socket) {
  const queue = [];
  const waiters = [];
  const fail = (error) => {
    for (const waiter of waiters.splice(0)) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
  };
  socket.on('message', (data) => {
    const frame = JSON.parse(String(data));
    const waiter = waiters.shift();
    if (waiter) {
      clearTimeout(waiter.timer);
      waiter.resolve(frame);
    } else queue.push(frame);
  });
  socket.on('error', fail);
  socket.on('close', (code) => { if (waiters.length) fail(new Error(`socket closed (${code})`)); });
  return {
    next: (timeoutMs = 20_000) => {
      if (queue.length) return Promise.resolve(queue.shift());
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('websocket frame timed out')), timeoutMs);
        waiters.push({ resolve, reject, timer });
      });
    },
  };
}

async function connectPi(port) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/api/pi/ws?client=electron-e2e&protocol=1`, {
    headers: { origin: `http://127.0.0.1:${port}` },
  });
  children.add(socket);
  socket.once('close', () => children.delete(socket));
  const messages = socketMessages(socket);
  const welcome = await messages.next();
  return { socket, messages, welcome };
}

let rpcId = 0;
async function rpc(socket, messages, method, params) {
  const id = `electron-${++rpcId}`;
  socket.send(JSON.stringify({ id, method, params }));
  for (;;) {
    const frame = await messages.next();
    if (frame.channel || frame.id !== id) continue;
    if (!frame.ok) throw new Error(`${method} failed: ${frame.error ?? ''}`);
    return frame.result;
  }
}

async function waitForEvent(messages, sessionId, type, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const frame = await messages.next(Math.max(1, deadline - Date.now()));
    if (frame.channel !== 'pi.event') continue;
    if (frame.data?.sessionId !== sessionId) continue;
    if (frame.data.event?.type === type) return;
  }
  throw new Error(`${type} timed out`);
}

async function launch() {
  const debugPort = await freePort();
  const child = spawn(electronExecutable, ['./entry.mjs', `--remote-debugging-port=${debugPort}`], {
    cwd: electronDir,
    env: {
      ...process.env,
      PIALO_ELECTRON_DEV: '1',
      PIALO_ELECTRON_USE_BUNDLED_UI: '1',
      PIALO_DISABLE_PWA_DEV: '1',
      PIALO_DATA_DIR: dataDir,
      PIALO_DESKTOP_USER_DATA_DIR: userDataDir,
      PI_CODING_AGENT_DIR: path.join(root, 'agent'),
      PIALO_RELAY_HOST: 'off',
      NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --conditions=pialo-source --import=${pathToFileURL(path.join(webRoot, 'scripts', 'register-server-sources.mjs')).href}`.trim(),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
  });
  children.add(child);
  const output = [];
  let serverPort = 0;
  const capture = (chunk) => {
    const text = String(chunk);
    output.push(text);
    const match = /Pialo server listening on 127\.0\.0\.1:(\d+)/.exec(text);
    if (match) serverPort = Number(match[1]);
  };
  child.stdout.on('data', capture);
  child.stderr.on('data', capture);
  child.once('exit', () => children.delete(child));
  return { child, debugPort, getServerPort: () => serverPort, output };
}

async function connectDevtools(debugPort) {
  let page = null;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      const response = await httpRequest(debugPort, '/json');
      const targets = JSON.parse(response.body.toString('utf8'));
      page = targets.find((target) => target.type === 'page' && target.url.startsWith('pialo-ui://'));
      if (page) break;
    } catch { /* wait */ }
    await delay(200);
  }
  if (!page) throw new Error('the Electron window target did not appear');
  const cdp = new WebSocket(page.webSocketDebuggerUrl);
  children.add(cdp);
  cdp.once('close', () => children.delete(cdp));
  await new Promise((resolve, reject) => {
    cdp.once('open', resolve);
    cdp.once('error', reject);
  });
  const frames = socketMessages(cdp);
  let id = 0;
  const send = async (method, params = {}) => {
    const current = ++id;
    cdp.send(JSON.stringify({ id: current, method, params }));
    for (;;) {
      const frame = await frames.next();
      if (frame.id === current) {
        if (frame.error) throw new Error(`${method}: ${frame.error.message}`);
        return frame.result;
      }
    }
  };
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    return result?.result?.value;
  };
  await send('Runtime.enable');
  return { evaluate, close: () => cdp.close() };
}

async function main() {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.mkdirSync(projectDir, { recursive: true });
  spawnSync('git', ['init', '-q'], { cwd: projectDir });

  const stub = startStub();
  const stubPort = await stub.listen();
  stubServer = stub.server;
  children.add(stub.server);

  const app = await launch();
  electronChild = app.child;
  const serverPort = await (async () => {
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      if (app.getServerPort()) return app.getServerPort();
      await delay(250);
    }
    throw new Error(`the Electron server did not start\n${app.output.join('')}`);
  })();
  await httpRequest(serverPort, '/health');
  check(true, 'the Electron app starts its bundled Pialo server');

  const { socket, messages, welcome } = await connectPi(serverPort);
  check(welcome.channel === 'server.welcome', 'the Electron app answers on the Pi WebSocket');

  const saved = await rpc(socket, messages, 'customEndpoints.save', {
    name: 'Electron Stub',
    baseUrl: `http://127.0.0.1:${stubPort}/v1`,
    api: 'openai-completions',
    apiKey: ['test', 'placeholder', 'key'].join('-'),
    models: [{ id: 'stub-model', name: 'Stub Model' }],
  });
  const endpointId = saved.endpoint.id;
  const created = await rpc(socket, messages, 'session.create', {
    directory: projectDir,
    model: { provider: endpointId, id: 'stub-model' },
  });
  const sessionId = created.session.sessionId;
  await rpc(socket, messages, 'session.prompt', { sessionId, text: 'seed the Electron session' });
  await waitForEvent(messages, sessionId, 'agent_settled');

  const tree = await rpc(socket, messages, 'session.getTree', { sessionId, directory: projectDir });
  check(tree.tree.length > 0 && tree.leafId !== null, 'the Electron host serves the Pi session tree');
  const commands = await rpc(socket, messages, 'session.getCommands', { directory: projectDir, sessionId });
  check(Array.isArray(commands.commands), 'the Electron host serves the Pi slash command directory');
  const trust = await rpc(socket, messages, 'project.trustSummary', { directory: projectDir });
  check(Boolean(trust.directory), 'the Electron host serves the project trust summary');
  const packages = await rpc(socket, messages, 'packages.list', { directory: projectDir });
  check(Array.isArray(packages.packages) && Array.isArray(packages.skills), 'the Electron host serves the package catalog');
  const mcp = await rpc(socket, messages, 'mcp.status', { directory: projectDir });
  check(Array.isArray(mcp.servers), 'the Electron host serves the MCP status snapshot');

  const devtools = await connectDevtools(app.debugPort);
  await devtools.evaluate(`location.href = ${JSON.stringify(`?session=${sessionId}`)}`);
  let composer = false;
  for (let attempt = 0; attempt < 150; attempt += 1) {
    composer = await devtools.evaluate(`Boolean(document.querySelector('[data-chat-input="true"] .cm-content'))`).catch(() => false);
    if (composer) break;
    await delay(200);
  }
  check(composer, 'the Electron window shows the chat composer');

  await devtools.evaluate(`document.querySelector('[data-chat-input="true"] .cm-content')?.focus()`);
  await devtools.evaluate(`document.execCommand('insertText', false, 'hello from the Electron window')`);
  await devtools.evaluate(`document.querySelector('[data-chat-input="true"] .cm-content')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
  let replied = false;
  for (let attempt = 0; attempt < 150; attempt += 1) {
    replied = await devtools.evaluate(`document.body.innerText.includes('electron stub reply')`).catch(() => false);
    if (replied) break;
    await delay(200);
  }
  check(replied, 'the Electron window sends a Pi turn and renders the reply');

  app.child.kill('SIGTERM');
  const exitDeadline = Date.now() + 30_000;
  while (Date.now() < exitDeadline && app.child.exitCode === null) await delay(250);
  check(app.child.exitCode !== null, 'the Electron app exits');
  check(app.child.exitCode === 0, `the Electron app exits cleanly (code ${app.child.exitCode})`);
  check(app.output.join('').includes('Graceful shutdown complete'), 'the Electron app shuts its server down gracefully');
  devtools.close();
  socket.close();

  if (failures.length) {
    console.error(`[electron-e2e] ${failures.length} check(s) failed`);
    process.exitCode = 1;
  } else {
    log('all Electron Pi checks passed');
  }
}

main().catch((error) => {
  console.error('[electron-e2e] fatal:', error);
  process.exitCode = 1;
}).finally(async () => {
  for (const child of children) {
    try { child.close?.(); } catch { /* ignore */ }
    if (child === electronChild) {
      try {
        if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, 'SIGTERM');
        else child.kill?.('SIGTERM');
      } catch { /* ignore */ }
      continue;
    }
    try { child.kill?.('SIGTERM'); } catch { /* ignore */ }
  }
  try { stubServer?.closeAllConnections?.(); } catch { /* ignore */ }
  await delay(300);
  fs.rmSync(root, { recursive: true, force: true });
  process.exit(process.exitCode ?? 0);
});
