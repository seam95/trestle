import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { WebSocket } from 'ws';
import { killStage7FixtureGroups, writeStage7DictationFixture } from './stage7-fixtures.mjs';

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverEntry = path.join(webRoot, 'build', 'server', 'index.js');
const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'pialo-stage7-'));
const dataDir = path.join(root, 'data');
const agentDir = path.join(root, 'agent');
const projectDir = path.join(root, 'project');
const chatsDir = path.join(root, 'chats');
const fixtureHome = path.join(root, 'profile');
const fixturePreload = path.join(root, 'preload.mjs');
const fixtureServer = path.join(root, 'server.mjs');

const password = ['stage7', 'ui', 'password'].join('-');
const WS_FRAME_LIMIT = 16 * 1024 * 1024;
const failures = [];
const children = new Set();
let server = null;
let stub = null;
let endpointId = '';

const log = (message) => console.log(`[stage7] ${message}`);
const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const utf8Bytes = (value) => Buffer.byteLength(value, 'utf8');

const check = (condition, label) => {
  log(`${condition ? 'PASS' : 'FAIL'} ${label}`);
  if (!condition) failures.push(label);
};

async function waitFor(task, label, timeoutMs = 60_000) {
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

const freePort = () => new Promise((resolve, reject) => {
  const probe = net.createServer();
  probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const address = probe.address();
    const port = address && address.port ? address.port : 0;
    probe.close(() => resolve(port));
  });
});

const httpRequest = (port, pathname, options = {}) => new Promise((resolve, reject) => {
  const request = http.request(
    { host: '127.0.0.1', port, path: pathname, method: options.method ?? 'GET', headers: options.headers ?? {} },
    (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) }));
    },
  );
  request.once('error', reject);
  request.end(options.body);
});

const jsonBody = (response) => JSON.parse(response.body.toString('utf8') || '{}');
const cookieHeaderFor = (response) => {
  const raw = response.headers['set-cookie'];
  const first = Array.isArray(raw) ? raw[0] : raw;
  return first ? String(first).split(';')[0] : '';
};

function runPs(args) {
  return new Promise((resolve, reject) => {
    const child = spawn('ps', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const output = [];
    const errors = [];
    child.stdout.on('data', (chunk) => output.push(String(chunk)));
    child.stderr.on('data', (chunk) => errors.push(String(chunk)));
    child.once('error', reject);
    child.once('exit', (code) => (code === 0 ? resolve(output.join('')) : reject(new Error(`ps failed: ${errors.join('')}`))));
  });
}

function startModelStub() {
  const requests = [];
  const scripts = [];
  const state = { subagentHang: false, subagentText: 'stage7 subagent reply', subagentTool: false, hung: 0, cancelled: 0 };
  const send = (response, delta, finish = null) => response.write(`data: ${JSON.stringify({
    id: 'chatcmpl-stage7',
    object: 'chat.completion.chunk',
    model: 'stage7-model',
    choices: [{ index: 0, delta, finish_reason: finish }],
  })}\n\n`);

  const httpServer = http.createServer((request, response) => {
    if (request.url === '/v1/models') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ data: [{ id: 'stage7-model' }] }));
      return;
    }
    if (request.url !== '/v1/chat/completions') {
      response.writeHead(404).end();
      return;
    }
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      requests.push(body);
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const last = messages.at(-1) ?? {};
      const allText = messages.map((message) => (
        message.content && message.content.length !== undefined && !Array.isArray(message.content)
          ? String(message.content)
          : JSON.stringify(message.content ?? '')
      )).join('\n');
      const afterTool = last.role === 'tool' || last.role === 'toolResult';
      let turn;
      if (allText.includes('You are a worker')) {
        if (state.subagentHang) {
          state.hung += 1;
          response.once('close', () => { state.cancelled += 1; });
          return;
        }
        turn = state.subagentTool && !afterTool
          ? { toolCalls: [{ name: 'read', arguments: { path: 'README.md' } }] }
          : { text: state.subagentText };
      } else if (afterTool) {
        turn = { text: 'stage7 follow-up reply' };
      } else {
        turn = scripts.shift() ?? { text: 'stage7 reply' };
      }
      response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      send(response, { role: 'assistant' });
      if (Array.isArray(turn.toolCalls) && turn.toolCalls.length > 0) {
        turn.toolCalls.forEach((tool, index) => {
          send(response, {
            tool_calls: [{
              index,
              id: tool.id ?? `call_${tool.name}_${index}`,
              type: 'function',
              function: { name: tool.name, arguments: JSON.stringify(tool.arguments ?? {}) },
            }],
          });
        });
        send(response, {}, 'tool_calls');
        response.end('data: [DONE]\n\n');
        return;
      }
      send(response, { content: turn.text ?? 'stage7 reply' });
      send(response, {}, 'stop');
      response.end('data: [DONE]\n\n');
    });
  });
  return {
    requests,
    server: httpServer,
    script: (turn) => scripts.push(turn),
    setSubagentHang: (value) => { state.subagentHang = value; },
    setSubagentText: (value) => { state.subagentText = value; },
    setSubagentTool: (value) => { state.subagentTool = value; },
    state,
    listen: () => new Promise((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve(httpServer.address().port))),
  };
}

const fixtureEnv = () => ({
  PATH: process.env.PATH,
  SystemRoot: process.env.SystemRoot,
  HOME: fixtureHome,
  USERPROFILE: fixtureHome,
  TMPDIR: process.env.TMPDIR,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: path.join(root, 'gitconfig'),
  PIALO_DATA_DIR: dataDir,
  PI_CODING_AGENT_DIR: agentDir,
  PIALO_CHATS_DIR: chatsDir,
  PIALO_RELAY_HOST: 'off',
  PIALO_UI_PASSWORD: password,
  PIALO_PI_WS_HEARTBEAT_MS: '1000',
});

async function startServer() {
  const port = await freePort();
  fs.writeFileSync(fixtureServer, `
    import { rename } from 'node:fs/promises';
    const [entry, shellEnv, port, trash] = process.argv.slice(2);
    const { injectChildTranscriptFixture } = await import(${JSON.stringify(new URL('./stage7-fixtures.mjs', import.meta.url).href)});
    injectChildTranscriptFixture();
    const { provideLoginShellEnvSnapshot } = await import(shellEnv);
    provideLoginShellEnvSnapshot(null);
    const { startWebUiServer } = await import(entry);
    await startWebUiServer({
      port: Number(port), host: '127.0.0.1', attachSignals: true, exitOnShutdown: true,
      uiPassword: process.env.PIALO_UI_PASSWORD,
      trashFile: (file) => rename(file, trash),
    });
  `);
  const shellEnv = pathToFileURL(path.join(path.dirname(serverEntry), 'lib/environment/login-shell-env.js')).href;
  const child = spawn(process.execPath, [
    '--import', fixturePreload, fixtureServer, pathToFileURL(serverEntry).href, shellEnv,
    String(port), path.join(root, 'trashed-transcript.jsonl'),
  ], { cwd: webRoot, env: fixtureEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
  children.add(child);
  const output = [];
  child.stdout.on('data', (chunk) => output.push(String(chunk)));
  child.stderr.on('data', (chunk) => output.push(String(chunk)));
  child.once('exit', () => children.delete(child));
  const startupExit = new Promise((_, reject) => child.once('exit', () => reject(new Error(output.join('')))));
  await Promise.race([waitFor(async () => (await httpRequest(port, '/health')).status === 200, 'server health'), startupExit]);
  server = { child, port, output };
  return server;
}

async function killServer(signal = 'SIGKILL') {
  if (!server) return null;
  const { child } = server;
  const exited = new Promise((resolve) => child.once('exit', (code, received) => resolve({ code, signal: received })));
  try { child.kill(signal); } catch { void 0; }
  const outcome = await Promise.race([exited, delay(30_000).then(() => null)]);
  if (outcome) server = null;
  return outcome;
}

async function login(port) {
  const response = await httpRequest(port, '/auth/session', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  const cookie = cookieHeaderFor(response);
  if (response.status !== 200 || !cookie) throw new Error(`UI login failed (${response.status})`);
  return { cookie, headers: { cookie, 'content-type': 'application/json' } };
}

function eventQueue(label) {
  const queue = [];
  const waiters = [];
  return {
    push(event) {
      const index = waiters.findIndex(({ predicate }) => predicate(event));
      if (index === -1) queue.push(event);
      else waiters.splice(index, 1)[0].resolve(event);
    },
    next(predicate, timeoutMs = 60_000) {
      const index = queue.findIndex(predicate);
      if (index !== -1) return Promise.resolve(queue.splice(index, 1)[0]);
      return new Promise((resolve, reject) => {
        const waiter = { predicate, resolve: (event) => { clearTimeout(timer); resolve(event); } };
        const timer = setTimeout(() => {
          waiters.splice(waiters.indexOf(waiter), 1);
          reject(new Error(`${label} timed out`));
        }, timeoutMs);
        waiters.push(waiter);
      });
    },
  };
}

function socketMessages(socket, { keepLarge = true } = {}) {
  const messages = eventQueue('WebSocket frame');
  messages.maxFrameBytes = 0;
  socket.on('message', (data) => {
    const raw = String(data);
    const bytes = utf8Bytes(raw);
    messages.maxFrameBytes = Math.max(messages.maxFrameBytes, bytes);
    const frame = JSON.parse(raw);
    if (!keepLarge && bytes > 1024 * 1024 && frame.channel === 'pi.event') {
      messages.push({
        channel: frame.channel,
        data: { sessionId: frame.data?.sessionId, event: { type: frame.data?.event?.type } },
        __bytes: bytes,
        __compact: true,
      });
      return;
    }
    frame.__bytes = bytes;
    messages.push(frame);
  });
  socket.on('error', () => {});
  return messages;
}

async function connectSocket(port, cookie, clientKey, options = {}) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/api/pi/ws?client=${clientKey}&protocol=1`, {
    headers: { cookie, origin: `http://127.0.0.1:${port}` },
  });
  children.add(socket);
  socket.once('close', () => children.delete(socket));
  const messages = socketMessages(socket, options);
  await messages.next((frame) => frame.channel === 'server.welcome');
  return { socket, messages };
}

let rpcId = 0;
async function rpc(socket, messages, method, params = {}) {
  const id = `stage7-${++rpcId}`;
  socket.send(JSON.stringify({ id, method, params }));
  const frame = await messages.next((event) => event.id === id)
    .catch((error) => { throw new Error(`${method}: ${error.message}`); });
  if (!frame.ok) throw new Error(`${method} failed: ${frame.errorCode ?? ''} ${frame.error ?? ''}`);
  return frame.result;
}

const waitForEvent = (messages, sessionId, type, timeoutMs = 60_000) => messages.next((frame) => (
  frame.channel === 'pi.event' && frame.data?.sessionId === sessionId && frame.data.event?.type === type
), timeoutMs).catch((error) => { throw new Error(`${type}: ${error.message}`); });

function transcriptPathOf(sessionId) {
  const sessionsRoot = path.join(agentDir, 'sessions');
  if (!fs.existsSync(sessionsRoot)) return null;
  for (const entry of fs.readdirSync(sessionsRoot, { recursive: true })) {
    const relative = String(entry);
    if (!relative.endsWith('.jsonl')) continue;
    const full = path.join(sessionsRoot, relative);
    const firstLine = fs.readFileSync(full, 'utf8').split('\n')[0] ?? '';
    try {
      if (JSON.parse(firstLine).id === sessionId) return full;
    } catch {
      continue;
    }
  }
  return null;
}

function transcriptEntries(sessionId) {
  const file = transcriptPathOf(sessionId);
  if (!file) return { file: null, entries: [], text: '' };
  const text = fs.readFileSync(file, 'utf8');
  const entries = text.split('\n').filter((line) => line.trim()).flatMap((line) => {
    try { return [JSON.parse(line)]; } catch { return []; }
  });
  return { file, entries, text };
}

const toolResultsOf = (entries, toolCallId) => entries.filter((entry) => (
  entry.type === 'message' && entry.message?.role === 'toolResult' && entry.message.toolCallId === toolCallId
));

const toolCallsOf = (entries) => entries.flatMap((entry) => (
  entry.type === 'message' && entry.message?.role === 'assistant' && Array.isArray(entry.message.content)
    ? entry.message.content.filter((block) => block?.type === 'toolCall')
    : []
));

const activeModel = () => ({ provider: endpointId, id: 'stage7-model' });

async function createSession(socket, messages, prefix) {
  const sessionId = `ses_stage7_${prefix}_${Date.now().toString(36)}`;
  await rpc(socket, messages, 'session.create', { id: sessionId, directory: projectDir, model: activeModel() });
  return sessionId;
}

async function scenario1a() {
  log('scenario 1a: ask_user_question mailbox lost to SIGKILL');
  const current = await login(server.port);
  let connection = await connectSocket(server.port, current.cookie, 'stage7-a1');
  const sessionId = await createSession(connection.socket, connection.messages, 'question');
  stub.script({ toolCalls: [{ name: 'ask_user_question', arguments: { questions: [{ question: 'Which route?' }] } }] });
  await rpc(connection.socket, connection.messages, 'session.prompt', { sessionId, text: 'ask me' });
  await waitForEvent(connection.messages, sessionId, 'tool_execution_update');
  await waitFor(() => {
    const { entries } = transcriptEntries(sessionId);
    const calls = toolCallsOf(entries);
    return calls.length > 0 && toolResultsOf(entries, calls[0].id).length === 0;
  }, 'assistant toolCall without toolResult');
  const before = transcriptEntries(sessionId);
  const toolCallId = toolCallsOf(before.entries)[0].id;
  check(!before.text.includes('"role":"toolResult"'), '1a the raw JSONL has no toolResult before the crash');

  await killServer('SIGKILL');
  await startServer();
  const restarted = await login(server.port);
  connection = await connectSocket(server.port, restarted.cookie, 'stage7-a2');
  await rpc(connection.socket, connection.messages, 'session.getMessages', { directory: projectDir, sessionId });
  const after = transcriptEntries(sessionId);
  const results = toolResultsOf(after.entries, toolCallId);
  check(results.length === 1, '1a exactly one repaired toolResult is written');
  check(results[0]?.message?.details?.kind === 'ack', '1a the repaired result is the interactive ack');
  const records = await rpc(connection.socket, connection.messages, 'session.stateList');
  check(!records.records.some((record) => record.sessionId === sessionId && record.state?.needsInput), '1a the pending question is gone from state');
  await rpc(connection.socket, connection.messages, 'session.getMessages', { directory: projectDir, sessionId });
  check(toolResultsOf(transcriptEntries(sessionId).entries, toolCallId).length === 1, '1a a second read does not duplicate the repair');
  await rpc(connection.socket, connection.messages, 'session.prompt', { sessionId, text: 'continue' });
  await waitForEvent(connection.messages, sessionId, 'agent_settled');
  check(true, '1a the next turn completes');
  return connection;
}

async function scenario1b(connection) {
  log('scenario 1b: parallel fast and slow tool calls lost to SIGKILL');
  const sessionId = await createSession(connection.socket, connection.messages, 'parallel');
  stub.script({ toolCalls: [
    { id: 'call_stage7_fast', name: 'stage7_fast', arguments: {} },
    { id: 'call_stage7_slow', name: 'stage7_slow', arguments: {} },
  ] });
  await rpc(connection.socket, connection.messages, 'session.prompt', { sessionId, text: 'run both' });
  await waitForEvent(connection.messages, sessionId, 'tool_execution_end');
  await waitFor(() => toolResultsOf(transcriptEntries(sessionId).entries, 'call_stage7_fast').length === 0, 'fast result is still unwritten');
  const before = transcriptEntries(sessionId);
  check(toolResultsOf(before.entries, 'call_stage7_fast').length === 0, '1b the fast tool result is not on disk yet');
  check(toolResultsOf(before.entries, 'call_stage7_slow').length === 0, '1b the slow tool result is not on disk either');

  await killServer('SIGKILL');
  await startServer();
  const restarted = await login(server.port);
  const reconnected = await connectSocket(server.port, restarted.cookie, 'stage7-a3');
  await rpc(reconnected.socket, reconnected.messages, 'session.getMessages', { directory: projectDir, sessionId });
  const after = transcriptEntries(sessionId);
  for (const toolCallId of ['call_stage7_fast', 'call_stage7_slow']) {
    const results = toolResultsOf(after.entries, toolCallId);
    check(results.length === 1, `1b exactly one repaired result for ${toolCallId}`);
    check(results[0]?.message?.isError === true, `1b the repaired result for ${toolCallId} is an error`);
    check(results[0]?.message?.details?.kind === undefined, `1b the repaired result for ${toolCallId} is not an interactive ack`);
  }
  await rpc(reconnected.socket, reconnected.messages, 'session.getMessages', { directory: projectDir, sessionId });
  const secondPass = transcriptEntries(sessionId);
  check(['call_stage7_fast', 'call_stage7_slow'].every((id) => toolResultsOf(secondPass.entries, id).length === 1), '1b a second read does not duplicate the repairs');
  await rpc(reconnected.socket, reconnected.messages, 'session.prompt', { sessionId, text: 'continue' });
  await waitForEvent(reconnected.messages, sessionId, 'agent_settled');
  check(true, '1b the next turn completes');
  return reconnected;
}

async function scenario2(connection) {
  log('scenario 2: >1 MiB payloads, double structuredContent and the 16 MiB frame ceiling');
  const leaks = [];
  connection.socket.on('message', (data) => {
    const raw = String(data);
    if (!raw.includes('"structuredContent":')) return;
    const frame = JSON.parse(raw);
    leaks.push(`${frame.channel}/${frame.data?.event?.type ?? frame.id}`);
  });
  const sessionId = await createSession(connection.socket, connection.messages, 'huge');
  stub.script({ toolCalls: [{ name: 'stage7_huge', arguments: { updateBytes: 1_200_000, resultBytes: 9_000_000 } }] });
  const endFrame = waitForEvent(connection.messages, sessionId, 'tool_execution_end');
  await rpc(connection.socket, connection.messages, 'session.prompt', { sessionId, text: 'send the payload' });
  await endFrame;
  await waitForEvent(connection.messages, sessionId, 'agent_settled');

  const rawDisk = transcriptEntries(sessionId);
  check(rawDisk.text.includes('STAGE7_DETAILS_MARKER'), '2 the raw JSONL keeps the verification details');
  check(rawDisk.text.includes('structuredContent'), '2 the raw JSONL keeps structuredContent for the record');

  const escapeSessionId = await createSession(connection.socket, connection.messages, 'escape');
  stub.script({ text: '\u0001'.repeat(3_000_000) });
  await rpc(connection.socket, connection.messages, 'session.prompt', { sessionId: escapeSessionId, text: 'escape boundary' });
  await waitForEvent(connection.messages, escapeSessionId, 'agent_settled');

  const page = await rpc(connection.socket, connection.messages, 'session.getMessages', { directory: projectDir, sessionId });
  check(!JSON.stringify(page).includes('structuredContent'), '2 session.getMessages carries no structuredContent');
  const packed = page.messages.find((message) => message.role === 'toolResult');
  check(Boolean(packed?.toolCallId), '2 the oversized tool result keeps its toolCallId');
  const packedText = Array.isArray(packed?.content) && packed.content[0]?.type === 'text' ? packed.content[0].text : '';
  check(packedText.includes('[truncated for wire transport]'), '2 the oversized tool result text is truncated for the wire');
  check(packedText.length < 9_000_000, '2 the truncated tool result is smaller than the disk copy');

  stub.setSubagentText('S'.repeat(1_500_000));
  stub.setSubagentTool(true);
  const subagentSessionId = await createSession(connection.socket, connection.messages, 'sub');
  stub.script({ toolCalls: [{ name: 'Agent', arguments: { task: 'Summarize the repository', description: 'smoke subagent' } }] });
  await rpc(connection.socket, connection.messages, 'session.prompt', { sessionId: subagentSessionId, text: 'delegate' });
  await waitForEvent(connection.messages, subagentSessionId, 'agent_settled', 180_000);
  const subagents = await rpc(connection.socket, connection.messages, 'subagent.list', { sessionId: subagentSessionId });
  check(Array.isArray(subagents.subagents) && subagents.subagents.length === 1, '2 the subagent is recorded');
  const transcript = await rpc(connection.socket, connection.messages, 'subagent.transcript', {
    sessionId: subagentSessionId,
    childSessionId: subagents.subagents[0].childSessionId,
  });
  check(!JSON.stringify(transcript).includes('structuredContent'), '2 subagent.transcript carries no structuredContent');
  check(transcript.messages.some((message) => message.role === 'toolResult' && message.details?.marker === 'stage7-child-fixture'),
    '2 the child transcript keeps the tool result beside both removed fields');
  stub.setSubagentTool(false);
  const transcriptBytes = JSON.stringify(transcript).length;
  check(transcriptBytes > 1_000_000, `2 the subagent transcript really exceeds 1 MiB (${transcriptBytes} bytes)`);

  check(leaks.length === 0, `2 no live event leaks structuredContent (${leaks.join(', ')})`);
  check(connection.messages.maxFrameBytes <= WS_FRAME_LIMIT, `2 every frame stays within 16 MiB (max ${connection.messages.maxFrameBytes})`);
  check(
    server.output.join('').includes('was truncated to fit the 16777216 byte frame budget'),
    '2 the JSON-escape inflation boundary exercised the frame truncation path',
  );
  return sessionId;
}

async function scenario3(port, cookie) {
  log('scenario 3: paused consumer backpressure versus a healthy peer');
  const healthy = await connectSocket(port, cookie, 'stage7-healthy', { keepLarge: false });
  const stuck = new WebSocket(`ws://127.0.0.1:${port}/api/pi/ws?client=stage7-slow-b&protocol=1`, {
    headers: { cookie, origin: `http://127.0.0.1:${port}` },
  });
  children.add(stuck);
  stuck.once('close', () => children.delete(stuck));
  stuck.on('error', () => {});
  const stuckMessages = eventQueue('slow frame');
  stuck.on('message', (data) => stuckMessages.push(JSON.parse(String(data))));
  await stuckMessages.next((frame) => frame.channel === 'server.welcome');
  const close = new Promise((resolve) => stuck.once('close', resolve));
  stuck.pause();
  const quarantine = setInterval(() => {
    if (server.output.join('').includes('SlowConsumerError')) stuck.resume();
  }, 100);
  stuck.once('close', () => clearInterval(quarantine));

  let pings = 0;
  let settled = 0;
  let bytes = 0;
  let maxFrame = 0;
  healthy.socket.on('ping', () => { pings += 1; });
  healthy.socket.on('message', (data) => {
    const size = utf8Bytes(String(data));
    bytes += size;
    maxFrame = Math.max(maxFrame, size);
    if (String(data).includes('"agent_settled"')) settled += 1;
  });

  const serverRss = async () => Number(String(await runPs(['-o', 'rss=', '-p', String(server.child.pid)])).trim());
  const rssBefore = await serverRss();
  let rssPeak = rssBefore;
  const sessionIds = [];
  for (let index = 0; index < 6; index += 1) {
    const sessionId = await createSession(healthy.socket, healthy.messages, `slow${index}`);
    sessionIds.push(sessionId);
    stub.script({ text: 'G'.repeat(15 * 1024 * 1024) });
    await rpc(healthy.socket, healthy.messages, 'session.prompt', { sessionId, text: `stream ${index}` });
    await waitFor(async () => settled > index, `session ${index} settled on the healthy peer`, 180_000);
    rssPeak = Math.max(rssPeak, await serverRss());
  }
  const isolated = await waitFor(async () => server.output.join('').includes('SlowConsumerError'), 'slow consumer isolation log', 60_000);
  check(Boolean(isolated), '3 the slow peer is isolated for slow consumption');
  check(!server.output.join('').includes('heartbeat timeout for stage7-slow-b'), '3 the isolation is not reported as a heartbeat timeout');
  check(settled >= 6, '3 the healthy peer receives every agent_settled');
  const closedByServer = await waitFor(
    async () => server.output.join('').includes('slow consumer stage7-slow-b was disconnected'),
    'slow peer disconnect log',
    60_000,
  );
  check(Boolean(closedByServer), '3 the stalled socket is closed instead of buffering forever');
  check(await Promise.race([close, delay(5_000)]) === 1013, '3 the resumed slow peer receives the overload close code 1013');
  await waitFor(async () => pings >= 3, 'healthy peer pings', 15_000);
  check(pings >= 3, '3 the healthy peer keeps receiving pings while the slow peer is stuck');
  log(`server RSS peaked about ${Math.max(0, Math.round((rssPeak - rssBefore) / 1024))} MiB above the baseline`);
  check(rssPeak - rssBefore < 1024 * 1024, '3 the server RSS growth stays bounded');
  check(bytes > 6 * 15 * 1024 * 1024, '3 the healthy peer received the full stream');
  check(maxFrame <= WS_FRAME_LIMIT, '3 every frame stays within the 16 MiB ceiling');
  const history = await rpc(healthy.socket, healthy.messages, 'session.getMessages', {
    directory: projectDir,
    sessionId: sessionIds[0],
  });
  check(history.messages.some((message) => message.role === 'assistant'), '3 the healthy peer can still load the full history');
  healthy.socket.close();
}

async function descendantsOf(pid) {
  const output = await runPs(['-axo', 'pid=,ppid=']);
  const parents = new Map();
  for (const line of output.trim().split('\n')) {
    const [child, parent] = line.trim().split(/\s+/).map(Number);
    if (!Number.isFinite(child) || !Number.isFinite(parent)) continue;
    parents.set(child, parent);
  }
  const found = new Set();
  let added = true;
  while (added) {
    added = false;
    for (const [child, parent] of parents) {
      if (child === pid || found.has(child)) continue;
      if (parent === pid || found.has(parent)) {
        found.add(child);
        added = true;
      }
    }
  }
  return [...found];
}

const pidAlive = (pid) => {
  try { process.kill(pid, 0); return true; } catch { return false; }
};

async function scenario4(port) {
  log('scenario 4: graceful SIGTERM with background trees, PTY, dictation worker and a subagent');
  const current = await login(port);
  const connection = await connectSocket(port, current.cookie, 'stage7-a4');
  const sessionId = await createSession(connection.socket, connection.messages, 'grace');

  const backgroundPids = path.join(root, 'background-pids.txt');
  const terminalPid = path.join(root, 'terminal-pid.txt');
  const backgroundCommand = `trap '' TERM; echo $$ > '${backgroundPids}'; (trap - TERM; exec sleep 300) & echo $! >> '${backgroundPids}'; wait; while :; do :; done`;
  stub.script({ toolCalls: [{ name: 'background_command', arguments: { action: 'start', command: backgroundCommand } }] });
  await rpc(connection.socket, connection.messages, 'session.prompt', { sessionId, text: 'start a background tree' });
  await waitForEvent(connection.messages, sessionId, 'agent_settled');
  await waitFor(() => {
    try { return fs.readFileSync(backgroundPids, 'utf8').split('\n').filter(Boolean).length >= 2; } catch { return false; }
  }, 'background tree pids');
  const background = fs.readFileSync(backgroundPids, 'utf8').split('\n').map(Number).filter((pid) => pid > 0);
  check(background.length === 2, '4 the background command tree records shell and grandchild pids');

  const terminalResponse = await httpRequest(port, '/api/terminal/create', {
    method: 'POST',
    headers: current.headers,
    body: JSON.stringify({ cwd: projectDir, mode: 'command', command: `echo $$ > '${terminalPid}'; sleep 300` }),
  });
  check(terminalResponse.status === 200, '4 a PTY terminal starts');
  await waitFor(() => fs.existsSync(terminalPid), 'terminal pid file');
  const terminalShellPid = Number(fs.readFileSync(terminalPid, 'utf8').trim());

  const dictation = new WebSocket(`ws://127.0.0.1:${port}/api/dictation/ws`, {
    headers: { cookie: current.cookie, origin: `http://127.0.0.1:${port}` },
  });
  children.add(dictation);
  dictation.once('close', () => children.delete(dictation));
  const dictationEvents = eventQueue('dictation frame');
  dictation.on('message', (data) => dictationEvents.push(JSON.parse(String(data))));
  dictation.on('error', () => {});
  await dictationEvents.next((message) => message.type === 'ready');
  dictation.send(JSON.stringify({ type: 'start', dictationId: 'stage7', format: 'pcm16',
    options: { provider: 'local', localModel: 'parakeet-ultra-int8' } }));
  const workerPid = await waitFor(() => {
    const file = path.join(root, 'dictation-worker.txt');
    return fs.existsSync(file) && Number(fs.readFileSync(file, 'utf8'));
  }, 'server-owned worker creates the recognizer');

  const subagentSessionId = await createSession(connection.socket, connection.messages, 'pending');
  stub.setSubagentHang(true);
  stub.script({ toolCalls: [{ name: 'Agent', arguments: {
    task: 'Long running investigation',
    description: 'pending subagent',
    run_in_background: true,
  } }] });
  await rpc(connection.socket, connection.messages, 'session.prompt', { sessionId: subagentSessionId, text: 'start a subagent' });
  await waitFor(async () => {
    const listed = await rpc(connection.socket, connection.messages, 'subagent.list', { sessionId: subagentSessionId });
    return listed.subagents.some((entry) => entry.status === 'running' || entry.status === 'queued');
  }, 'subagent running before shutdown');
  await waitFor(() => stub.state.hung > 0, 'subagent provider request is blocked before shutdown');

  const descendants = await descendantsOf(server.child.pid);
  check(descendants.includes(terminalShellPid), '4 the PTY shell is a server descendant before shutdown');
  check(background.every((pid) => descendants.includes(pid)), '4 the background tree is a server descendant before shutdown');
  check(descendants.includes(workerPid) && pidAlive(workerPid), '4 the dictation worker is a live server descendant');
  const groups = (await runPs(['-o', 'pgid=', '-p', `${background[0]},${terminalShellPid}`])).trim().split(/\s+/).map(Number);
  check(groups.length === 2 && groups.every((group) => group > 1 && pidAlive(-group)), '4 both process groups are active before shutdown');

  const exit = await killServer('SIGTERM');
  check(exit?.code === 0, `4 SIGTERM exits the server with code 0 (got ${JSON.stringify(exit)})`);
  const survivors = descendants.filter((pid) => pidAlive(pid));
  check(survivors.length === 0, `4 no descendant process survives (survivors: ${survivors.join(',') || 'none'})`);
  check(!pidAlive(terminalShellPid), '4 the PTY shell is gone');
  check(background.every((pid) => !pidAlive(pid)), '4 the background tree including the SIGTERM-ignoring shell is gone');
  check(groups.every((group) => group > 1 && !pidAlive(-group)), '4 neither process group survives SIGTERM');
  check(!pidAlive(workerPid), '4 the dictation worker process is gone');
  check(stub.state.cancelled === stub.state.hung, '4 the server closes the pending subagent provider request');
}

function writeStage7Extension() {
  fs.mkdirSync(path.join(agentDir, 'extensions'), { recursive: true });
  fs.writeFileSync(path.join(agentDir, 'extensions', 'stage7-tools.ts'), `
    const textDetails = (marker) => ({
      kind: 'payload',
      marker,
      structuredContent: { marker: 'B' },
    });
    export default function stage7Tools(pi) {
      pi.registerTool({
        name: 'stage7_fast',
        label: 'Stage 7 fast',
        description: 'Returns immediately.',
        parameters: { type: 'object', properties: {}, additionalProperties: false },
        async execute() {
          return { content: [{ type: 'text', text: 'fast done' }], details: textDetails('fast') };
        },
      });
      pi.registerTool({
        name: 'stage7_slow',
        label: 'Stage 7 slow',
        description: 'Never returns on its own.',
        parameters: { type: 'object', properties: {}, additionalProperties: false },
        async execute() {
          await new Promise(() => {});
          return { content: [{ type: 'text', text: 'slow done' }], details: textDetails('slow') };
        },
      });
      pi.registerTool({
        name: 'stage7_huge',
        label: 'Stage 7 huge',
        description: 'Writes a large payload with two structured payload markers.',
        parameters: {
          type: 'object',
          properties: { updateBytes: { type: 'number' }, resultBytes: { type: 'number' } },
          additionalProperties: false,
        },
        async execute(_id, args, _signal, onUpdate) {
          const updateBytes = Number(args?.updateBytes) || 1024;
          const resultBytes = Number(args?.resultBytes) || 1024;
          await onUpdate({
            content: [{ type: 'text', text: 'U'.repeat(updateBytes) }],
            structuredContent: { marker: 'A' },
            details: textDetails('update'),
          });
          return {
            content: [{ type: 'text', text: 'STAGE7_FINAL_TEXT ' + 'W'.repeat(resultBytes) }],
            structuredContent: { marker: 'A' },
            details: { ...textDetails('result'), marker: 'STAGE7_DETAILS_MARKER' },
          };
        },
      });
    }
  `);
}

async function bootstrap() {
  if (!fs.existsSync(serverEntry)) throw new Error(`Build the server first: missing ${serverEntry}`);
  if (process.platform === 'win32') throw new Error('stage7 robustness smoke runs on POSIX hosts only');
  for (const directory of [dataDir, agentDir, projectDir, chatsDir, fixtureHome]) fs.mkdirSync(directory, { recursive: true });
  writeStage7DictationFixture({ root, dataDir, fixturePreload });
  fs.writeFileSync(path.join(projectDir, 'README.md'), '# stage7\n');
  writeStage7Extension();

  stub = startModelStub();
  const stubPort = await stub.listen();
  children.add(stub.server);
  await startServer();
  const current = await login(server.port);
  const connection = await connectSocket(server.port, current.cookie, 'stage7-setup');
  const saved = await rpc(connection.socket, connection.messages, 'customEndpoints.save', {
    name: 'Stage 7 Stub',
    baseUrl: `http://127.0.0.1:${stubPort}/v1`,
    api: 'openai-completions',
    apiKey: 'stage6-placeholder-key',
    models: [{ id: 'stage7-model', name: 'Stage 7 Model', input: ['text'] }],
  });
  endpointId = saved.endpoint.id;
  await rpc(connection.socket, connection.messages, 'model.setContextWindow', {
    provider: endpointId,
    id: 'stage7-model',
    contextWindow: 50_000_000,
  }).catch(() => undefined);
  connection.socket.close();
}

async function main() {
  await bootstrap();
  let connection = await scenario1a();
  connection = await scenario1b(connection);
  await scenario2(connection);
  connection.socket.close();
  const scenario3Login = await login(server.port);
  await scenario3(server.port, scenario3Login.cookie);
  await scenario4(server.port);
}

main()
  .catch((error) => {
    failures.push(`unhandled: ${error instanceof Error ? error.message : String(error)}`);
    console.error(`[stage7] FAIL ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
    if (server) console.error(server.output.join(''));
  })
  .finally(async () => {
    if (server && !await killServer('SIGTERM')) await killServer('SIGKILL');
    if (failures.length > 0) killStage7FixtureGroups(root);
    if (stub) {
      stub.server.closeAllConnections?.();
      stub.server.close();
    }
    for (const child of [...children]) {
      try { child.terminate?.(); } catch { void 0; }
      try { child.close?.(); } catch { void 0; }
      try { child.kill?.('SIGKILL'); } catch { void 0; }
    }
    if (failures.length > 0) {
      console.error(`[stage7] ${failures.length} check(s) failed; artifacts kept at ${root}`);
      process.exit(1);
    }
    fs.rmSync(root, { recursive: true, force: true });
    log('all stage 7 robustness checks passed');
    process.exit(0);
  });
