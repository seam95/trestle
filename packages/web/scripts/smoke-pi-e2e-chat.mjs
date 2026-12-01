#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { WebSocket } from 'ws';

import { launchChrome } from './pi-e2e/chrome.mjs';

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverEntry = path.join(webRoot, 'build', 'server', 'index.js');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-pi-e2e-'));
const dataDir = path.join(root, 'data');
const agentDir = path.join(root, 'agent');
const projectDir = path.join(root, 'project');
const chromeProfile = path.join(root, 'chrome');
const failures = [];
let stubServerForCleanup = null;
const children = new Set();

const authPassword = ['e2e', 'ui', 'password'].join('-');
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

function log(message) {
  console.log(`[e2e] ${message}`);
}

function check(condition, label) {
  if (condition) {
    log(`PASS ${label}`);
    return;
  }
  failures.push(label);
  console.error(`[e2e] FAIL ${label}`);
}

const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function waitFor(task, label, timeoutMs = 30_000) {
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
    const port = typeof address === 'object' && address ? address.port : 0;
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

function startOpenAIStub() {
  const requests = [];
  let slow = false;
  let long = false;
  let nextTool = null;
  const server = http.createServer((request, response) => {
    if (request.url === '/v1/models') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ data: [{ id: 'stub-model' }] }));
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
      const isStream = body.stream !== false;
      const lastMessage = Array.isArray(body.messages) ? body.messages.at(-1) : null;
      const hasToolResult = lastMessage?.role === 'tool' || lastMessage?.role === 'toolResult';
      const tool = hasToolResult ? null : nextTool;
      if (tool) nextTool = null;
      const reply = tool ? '' : 'stub reply';
      if (!isStream) {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({
          id: 'chatcmpl-stub',
          object: 'chat.completion',
          model: 'stub-model',
          choices: [{ index: 0, message: { role: 'assistant', content: reply }, finish_reason: 'stop' }],
        }));
        return;
      }
      response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      const send = (delta, finish = null) => response.write(`data: ${JSON.stringify({
        id: 'chatcmpl-stub',
        object: 'chat.completion.chunk',
        model: 'stub-model',
        choices: [{ index: 0, delta, finish_reason: finish }],
      })}\n\n`);
      send({ role: 'assistant' });
      if (tool) {
        send({
          tool_calls: [{
            index: 0,
            id: `call_${tool.name}`,
            type: 'function',
            function: { name: tool.name, arguments: JSON.stringify(tool.arguments) },
          }],
        });
        send({}, 'tool_calls');
        response.end('data: [DONE]\n\n');
        return;
      }
      const pieces = long ? ['lorem ipsum '.repeat(6000)] : slow ? ['stub ', 'reply ', 'after ', 'pause'] : ['stub ', 'reply'];
      let index = 0;
      const timer = setInterval(() => {
        send({ content: pieces[index] });
        index += 1;
        if (index >= pieces.length) {
          clearInterval(timer);
          send({}, 'stop');
          response.end('data: [DONE]\n\n');
        }
      }, slow ? 400 : 20);
    });
  });
  return {
    server,
    requests,
    setSlow: (value) => { slow = value; },
    setLong: (value) => { long = value; },
    setTool: (tool) => { nextTool = tool; },
    listen: () => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port))),
  };
}

async function startServer() {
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
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.add(child);
  const output = [];
  child.stdout.on('data', (chunk) => output.push(String(chunk)));
  child.stderr.on('data', (chunk) => output.push(String(chunk)));
  child.once('exit', () => children.delete(child));
  await waitFor(async () => (await httpRequest(port, '/health')).status === 200, 'server health', 40_000)
    .catch((error) => { throw new Error(`${error.message}\n${output.join('')}`); });
  return { port, child, output };
}

async function startAuthServer() {
  const port = await freePort();
  const authDataDir = path.join(root, 'auth-data');
  fs.mkdirSync(authDataDir, { recursive: true });
  const child = spawn(process.execPath, [serverEntry, '--port', String(port)], {
    cwd: webRoot,
    env: {
      ...process.env,
      PIALO_DATA_DIR: authDataDir,
      PI_CODING_AGENT_DIR: path.join(root, 'auth-agent'),
      PIALO_RELAY_HOST: 'off',
      PIALO_HOST: '127.0.0.1',
      PIALO_UI_PASSWORD: authPassword,
      PIALO_ALLOW_DEV_ORIGINS: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.add(child);
  const output = [];
  child.stdout.on('data', (chunk) => output.push(String(chunk)));
  child.stderr.on('data', (chunk) => output.push(String(chunk)));
  child.once('exit', () => children.delete(child));
  await waitFor(async () => (await httpRequest(port, '/health')).status === 200, 'auth server health', 40_000)
    .catch((error) => { throw new Error(`${error.message}\n${output.join('')}`); });
  return { port, child, output };
}

const cookieHeaderFor = (response) => {
  const raw = response.headers['set-cookie'];
  const first = Array.isArray(raw) ? raw[0] : raw;
  return first ? String(first).split(';')[0] : '';
};

async function expectedWebSocketRejection(url, headers = {}) {
  return new Promise((resolve) => {
    const socket = new WebSocket(url, { headers });
    children.add(socket);
    const finish = (status) => {
      try { socket.close(); } catch { /* ignore */ }
      resolve(status);
    };
    socket.once('unexpected-response', (_request, response) => finish(response.statusCode));
    socket.once('open', () => finish(101));
    socket.once('error', () => finish(0));
    setTimeout(() => finish(-1), 8_000);
  });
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
  socket.on('error', (error) => fail(error instanceof Error ? error : new Error(String(error))));
  socket.on('unexpected-response', (_request, response) => {
    fail(new Error(`websocket upgrade rejected with HTTP ${response.statusCode}`));
  });
  socket.on('close', (code) => {
    if (waiters.length > 0) fail(new Error(`websocket closed before the next frame (code ${code})`));
  });
  return {
    next: (timeoutMs = 20_000) => {
      if (queue.length > 0) return Promise.resolve(queue.shift());
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          const index = waiters.findIndex((entry) => entry.timer === timer);
          if (index >= 0) waiters.splice(index, 1);
          reject(new Error('websocket frame timed out'));
        }, timeoutMs);
        waiters.push({ resolve, reject, timer });
      });
    },
  };
}

async function connectSocket(port, clientKey = 'e2e-client') {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/api/pi/ws?client=${clientKey}&protocol=1`);
  children.add(socket);
  socket.once('close', () => children.delete(socket));
  const messages = socketMessages(socket);
  const welcome = await messages.next();
  return { socket, messages, welcome };
}

let rpcId = 0;
async function rpc(socket, messages, method, params) {
  const id = `e2e-${++rpcId}`;
  socket.send(JSON.stringify({ id, method, params }));
  for (;;) {
    const frame = await messages.next();
    if (frame.channel) continue;
    if (frame.id !== id) continue;
    if (!frame.ok) throw new Error(`${method} failed: ${frame.errorCode ?? ''} ${frame.error ?? ''}`);
    return frame.result;
  }
}

async function waitForPush(messages, channel, predicate, timeoutMs = 40_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const frame = await messages.next(Math.max(1, deadline - Date.now()));
    if (frame.channel !== channel) continue;
    if (predicate(frame.data)) return frame.data;
  }
  throw new Error(`${channel} push timed out`);
}

async function waitForEvent(messages, sessionId, type, timeoutMs = 40_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const frame = await messages.next(Math.max(1, deadline - Date.now()));
    if (frame.channel !== 'pi.event') continue;
    if (frame.data?.sessionId !== sessionId) continue;
    if (frame.data.event?.type === type) return frame.data.event;
  }
  throw new Error(`event ${type} timed out`);
}

const assistantText = (messages) => messages.flatMap((message) => {
  if (message.role !== 'assistant' || !Array.isArray(message.content)) return [];
  return message.content.filter((block) => block.type === 'text').map((block) => block.text);
}).join('');

const openChrome = (url) => launchChrome(url, {
  freePort, httpRequest, socketMessages, waitFor, delay, children, profilePath: chromeProfile,
});

async function main() {
  if (!fs.existsSync(serverEntry)) throw new Error(`Build the server first: missing ${serverEntry}`);
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(agentDir, { recursive: true });
  fs.mkdirSync(projectDir, { recursive: true });
  spawnSync('git', ['init', '-q'], { cwd: projectDir });
  spawnSync('git', ['config', 'user.email', 'e2e@example.test'], { cwd: projectDir });
  spawnSync('git', ['config', 'user.name', 'E2E'], { cwd: projectDir });
  fs.writeFileSync(path.join(projectDir, 'README.md'), '# e2e\n');
  spawnSync('git', ['add', '.'], { cwd: projectDir });
  spawnSync('git', ['commit', '-qm', 'init'], { cwd: projectDir });

  const stub = startOpenAIStub();
  const stubPort = await stub.listen();
  stubServerForCleanup = stub.server;
  children.add(stub.server);
  const { port, child } = await startServer();
  const { socket, messages, welcome } = await connectSocket(port);
  check(welcome.channel === 'server.welcome', 'Pi socket welcomes the client');

  const saved = await rpc(socket, messages, 'customEndpoints.save', {
    name: 'Loopback Stub',
    baseUrl: `http://127.0.0.1:${stubPort}/v1`,
    api: 'openai-completions',
    apiKey: ['test','placeholder','key'].join('-'),
    models: [{ id: 'stub-model', name: 'Stub Model', input: ['text', 'image'] }],
  });
  const endpointId = saved.endpoint.id;
  check(Boolean(endpointId), 'custom endpoint saves with its image capability');

  const models = await rpc(socket, messages, 'model.list', {});
  const model = models.models.find((entry) => entry.provider === endpointId && entry.id === 'stub-model');
  check(Boolean(model), 'model.list exposes the loopback model');
  check(model?.input?.includes('image'), 'the model advertises image input');

  const created = await rpc(socket, messages, 'session.create', {
    directory: projectDir,
    model: { provider: endpointId, id: 'stub-model' },
  });
  const sessionId = created.session.sessionId;
  check(Boolean(sessionId), 'session.create returns a live Pi session');

  await rpc(socket, messages, 'session.prompt', { sessionId, text: 'hello from the e2e smoke' });
  await waitForEvent(messages, sessionId, 'agent_settled');
  const afterText = await rpc(socket, messages, 'session.getMessages', { directory: projectDir, sessionId });
  check(assistantText(afterText.messages).includes('stub reply'), 'the streamed assistant reply is persisted');

  await rpc(socket, messages, 'session.prompt', {
    sessionId,
    text: 'describe this image',
    images: [{ type: 'image', mimeType: 'image/png', data: png.toString('base64') }],
  });
  await waitForEvent(messages, sessionId, 'agent_settled');
  const imageRequest = stub.requests.at(-1);
  check(JSON.stringify(imageRequest).includes('image_url'), 'the loopback model received an image_url block');
  check(JSON.stringify(imageRequest).includes('data:image/png;base64'), 'the image reached the model as data');

  stub.setSlow(true);
  await rpc(socket, messages, 'session.prompt', { sessionId, text: 'start a long turn' });
  await waitForEvent(messages, sessionId, 'message_start');
  const steer = await rpc(socket, messages, 'session.steer', { sessionId, text: 'steer me' });
  check(steer.accepted === true, 'steering is accepted while the turn streams');
  const followUp = await rpc(socket, messages, 'session.followUp', { sessionId, text: 'follow up later' });
  check(followUp.accepted === true, 'a follow-up is queued while the turn streams');
  const aborted = await rpc(socket, messages, 'session.abort', { sessionId, restoreQueue: true });
  check(aborted.restoredQueue !== undefined, 'abort restores the queue');
  check(JSON.stringify(aborted.restoredQueue).includes('follow up later'), 'the follow-up returns to the composer');
  stub.setSlow(false);

  const page = await rpc(socket, messages, 'session.getMessages', {
    directory: projectDir,
    sessionId,
    limit: 1,
  });
  check(page.hasMore === true, 'paged history reports hasMore');

  const uiCreated = await rpc(socket, messages, 'session.create', {
    directory: projectDir,
    model: { provider: endpointId, id: 'stub-model' },
  });
  const uiSessionId = uiCreated.session.sessionId;
  await rpc(socket, messages, 'session.prompt', { sessionId: uiSessionId, text: 'seed the UI session' });
  await waitForEvent(messages, uiSessionId, 'agent_settled');

  const chrome = await openChrome(`http://127.0.0.1:${port}/?session=${encodeURIComponent(uiSessionId)}`).catch((error) => {
    check(false, `Chrome desktop fixture: ${error.message}`);
    return undefined;
  });
  if (chrome) {
    check(chrome.body.length > 0, 'Chrome renders the Pialo UI');
    await chrome.waitForExpression(
      `Boolean(document.querySelector('[data-chat-input="true"] .cm-content'))`,
      'desktop composer',
    );
    const repliesBefore = (await chrome.bodyText()).split('stub reply').length;
    await chrome.typeText('hello from the Chrome UI');
    await chrome.pressEnter();
    await chrome.waitForExpression(
      `document.body.innerText.includes('hello from the Chrome UI')`,
      'desktop user message',
    );
    await chrome.waitForExpression(
      `document.body.innerText.split('stub reply').length > ${repliesBefore}`,
      'desktop streamed reply',
    );
    check(true, 'the desktop composer sends and renders a streamed reply');

    const requestsBeforeImage = stub.requests.length;
    await chrome.pasteImage(png.toString('base64'));
    await chrome.typeText('image from the Chrome UI');
    await chrome.pressEnter();
    await waitFor(async () => stub.requests.length > requestsBeforeImage, 'desktop image request');
    check(
      JSON.stringify(stub.requests.at(-1)).includes('image_url'),
      'a pasted image reaches the model from the desktop composer',
    );

    stub.setSlow(true);
    await chrome.typeText('slow turn from the desktop UI');
    await chrome.pressEnter();
    await delay(900);
    await chrome.pressKey('Escape', 'Escape');
    await waitForEvent(messages, uiSessionId, 'agent_settled', 20_000);
    const stoppedMessages = await rpc(socket, messages, 'session.getMessages', { directory: projectDir, sessionId: uiSessionId });
    check(
      !assistantText(stoppedMessages.messages).includes('after pause'),
      'the desktop Escape shortcut stops the streaming turn',
    );
    stub.setSlow(false);

    await chrome.typeText('draft that must survive');
    const providerRowsBefore = await chrome.evaluate(`(document.body.innerText.match(/Loopback Stub/g) ?? []).length`);
    await chrome.evaluate(`window.dispatchEvent(new CustomEvent('pialo:model-unavailable'))`);
    await chrome.waitForExpression(
      `(document.body.innerText.match(/Loopback Stub/g) ?? []).length > ${providerRowsBefore}`,
      'model picker after MODEL_UNAVAILABLE',
    );
    const draftText = await chrome.evaluate(`document.querySelector('[data-chat-input="true"] .cm-content')?.innerText ?? ''`);
    check(String(draftText).includes('draft that must survive'), 'MODEL_UNAVAILABLE keeps the composer draft');
    await chrome.pressKey('Escape', 'Escape');

    const promptWhenIdle = async (text) => {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        try {
          await rpc(socket, messages, 'session.prompt', { sessionId: uiSessionId, text });
          return;
        } catch (error) {
          if (!String(error.message).includes('already processing')) throw error;
          await delay(250);
        }
      }
      throw new Error('the session stayed busy before the compaction filler prompt');
    };
    stub.setLong(true);
    for (let turn = 0; turn < 4; turn += 1) {
      await promptWhenIdle(`compaction filler ${turn}`);
      await waitForEvent(messages, uiSessionId, 'agent_settled', 60_000);
    }
    stub.setLong(false);
    const compacted = await rpc(socket, messages, 'session.compact', {
      sessionId: uiSessionId,
      instructions: 'Summarize this conversation for the UI refresh check.',
    }).catch((error) => error);
    if (compacted instanceof Error) log(`compaction failed: ${compacted.message}`);
    check(!(compacted instanceof Error), 'compaction completes for the live session');
    await chrome.reload();
    await chrome.waitForExpression(
      `document.body.innerText.includes('lorem ipsum')`,
      'restored history after reload',
    );
    check(true, 'a reload after compaction restores the compacted conversation');
    check(chrome.errors.length === 0, `Chrome reported no uncaught exceptions (${chrome.errors.join('; ')})`);
    check(chrome.notFound.length === 0, `Chrome reported no 404 responses (${chrome.notFound.join('; ')})`);
    chrome.close();
  } else if (chrome === null) {
    log('SKIP Chrome desktop: no browser executable on this machine');
  }

  const mobile = await openChrome(`http://127.0.0.1:${port}/mobile.html?session=${encodeURIComponent(uiSessionId)}`).catch((error) => {
    check(false, `Chrome mobile fixture: ${error.message}`);
    return undefined;
  });
  if (mobile) {
    check(mobile.body.length > 0, 'Chrome renders the mobile surface');
    await mobile.waitForExpression(
      `Boolean(document.querySelector('[data-composer-morph-prompt]'))`,
      'mobile composer prompt',
    );
    await mobile.click('[data-composer-morph-prompt]');
    await mobile.waitForExpression(
      `Boolean(document.querySelector('[data-chat-input="true"] .cm-content'))`,
      'mobile composer',
    );
    const mobileMessagesBefore = (await rpc(socket, messages, 'session.getMessages', {
      directory: projectDir,
      sessionId: uiSessionId,
    })).messages.length;
    await mobile.typeText('hello from the mobile UI');
    check(await mobile.clickSend(), 'the mobile send control accepts the message');
    await mobile.waitForExpression(
      `document.body.innerText.includes('hello from the mobile UI')`,
      'mobile user message',
    );
    await waitForEvent(messages, uiSessionId, 'agent_settled', 30_000);
    const mobileMessagesAfter = await rpc(socket, messages, 'session.getMessages', { directory: projectDir, sessionId: uiSessionId });
    check(mobileMessagesAfter.messages.length > mobileMessagesBefore, 'the mobile turn persists its streamed reply');
    check((await mobile.bodyText()).includes('stub reply'), 'the mobile surface renders the streamed reply');
    check(mobile.errors.length === 0, `the mobile surface reported no uncaught exceptions (${mobile.errors.join('; ')})`);
    check(mobile.notFound.length === 0, `the mobile surface reported no 404 responses (${mobile.notFound.join('; ')})`);
    mobile.close();
  }

  log('stage5: create session');
  const stage5 = await rpc(socket, messages, 'session.create', {
    directory: projectDir,
    model: { provider: endpointId, id: 'stub-model' },
  });
  const stage5SessionId = stage5.session.sessionId;

  log('stage5: ask_user_question');
  stub.setTool({
    name: 'ask_user_question',
    arguments: {
      questions: [{
        question: 'Proceed with the stage 5 check?',
        header: 'Stage 5',
        options: [{ label: 'Yes' }, { label: 'No' }],
      }],
    },
  });
  log('stage5: prompt for question');
  await rpc(socket, messages, 'session.prompt', { sessionId: stage5SessionId, text: 'Ask the stage 5 question' });
  log('stage5: prompt accepted, waiting for tool');
  const askStart = await waitForEvent(messages, stage5SessionId, 'tool_execution_start');
  log('stage5: tool started');
  const waitingState = await waitForPush(messages, 'session.state', (data) => (
    data.sessionId === stage5SessionId && data.state?.needsInput?.kind === 'tool-response'
  ));
  check(waitingState.state.needsInput.toolCallId === askStart.toolCallId, 'ask_user_question exposes a pending tool response');
  const answered = await rpc(socket, messages, 'session.respondToTool', {
    sessionId: stage5SessionId,
    toolCallId: askStart.toolCallId,
    response: { answers: { 'Proceed with the stage 5 check?': 'Yes' } },
  });
  check(answered.handled === true, 'session.respondToTool accepts the interactive answer');
  await waitForEvent(messages, stage5SessionId, 'agent_settled');
  log('stage5: tree and commands');
  const askedMessages = await rpc(socket, messages, 'session.getMessages', { directory: projectDir, sessionId: stage5SessionId });
  check(JSON.stringify(askedMessages.messages).includes('The user answered'), 'the interactive answer reaches the model transcript');

  const tree = await rpc(socket, messages, 'session.getTree', { sessionId: stage5SessionId, directory: projectDir });
  check(tree.tree.length > 0 && tree.leafId !== null, 'session.getTree returns the session tree and leaf');
  const forked = await rpc(socket, messages, 'session.fork', { sessionId: stage5SessionId, entryId: tree.leafId });
  check(forked.session.sessionId !== stage5SessionId, 'session.fork creates a branched session');
  const commands = await rpc(socket, messages, 'session.getCommands', { directory: projectDir, sessionId: stage5SessionId });
  check(commands.commands.some((command) => command.name === 'ask_user_question') === false, 'session.getCommands does not expose tools as slash commands');
  check(commands.commands.some((command) => command.name === 'compact'), 'session.getCommands includes the Pi compact command');

  log('stage5: project trust and skills');
  const skillDir = path.join(projectDir, '.pi', 'skills', 'e2e-skill');
  fs.mkdirSync(skillDir, { recursive: true });
  fs.writeFileSync(path.join(skillDir, 'SKILL.md'), '---\nname: e2e-skill\ndescription: Stage 5 E2E skill\n---\n\nUse this skill in the stage 5 check.\n');
  const trustBefore = await rpc(socket, messages, 'project.trustSummary', { directory: projectDir });
  check(trustBefore.pendingPiResources.includes('skills'), 'project.trustSummary detects project skills before trust');
  const trusted = await rpc(socket, messages, 'project.setPiResourceTrust', { directory: projectDir, trust: 'granted' });
  check(trusted.piResourceTrust === 'granted', 'project.setPiResourceTrust grants project resource trust');
  const listedSkills = await rpc(socket, messages, 'skills.list', { directory: projectDir });
  check(listedSkills.skills.some((skill) => skill.name === 'e2e-skill'), 'skills.list admits the trusted project skill');
  const commandsAfterTrust = await rpc(socket, messages, 'session.getCommands', { directory: projectDir, sessionId: stage5SessionId });
  check(commandsAfterTrust.commands.some((command) => command.name === 'skill:e2e-skill'), 'session.getCommands exposes the admitted skill');

  log('stage5: mcp trust');
  fs.mkdirSync(path.join(projectDir, '.pi'), { recursive: true });
  fs.writeFileSync(path.join(projectDir, '.pi', 'mcp.json'), JSON.stringify({
    mcpServers: {
      e2e: { command: process.execPath, args: ['-e', 'process.exit(0)'], exposure: 'deferred' },
    },
  }, null, 2));
  const mcpAfterTrust = await rpc(socket, messages, 'mcp.status', { directory: projectDir });
  const mcpServer = mcpAfterTrust.servers.find((server) => server.name === 'e2e');
  check(Boolean(mcpServer) && mcpServer.enabled === true && mcpServer.state !== 'disabled', 'trusted project MCP servers activate without per-server approval');

  log('stage5: background command');
  stub.setTool({
    name: 'background_command',
    arguments: { action: 'start', command: `${process.execPath} -e "console.log('bg-e2e-output')"` },
  });
  await rpc(socket, messages, 'session.prompt', { sessionId: stage5SessionId, text: 'Start the background check' });
  await waitForEvent(messages, stage5SessionId, 'agent_settled');
  const resources = await rpc(socket, messages, 'session.resources', { sessionId: stage5SessionId });
  const background = resources.backgroundCommands[0];
  check(Boolean(background), 'session.resources lists the background command');
  if (background) {
    const output = await waitFor(async () => {
      const current = await rpc(socket, messages, 'backgroundCommand.output', {
        sessionId: stage5SessionId,
        commandId: background.id,
      });
      return current.output.includes('bg-e2e-output') ? current : null;
    }, 'background command output', 20_000);
    check(output.output.includes('bg-e2e-output'), 'backgroundCommand.output returns the buffered command output');
  }

  log('stage5: subagent');
  stub.setTool({ name: 'Agent', arguments: { role: 'worker', task: 'Reply with the stub result.', description: 'stage5 subagent' } });
  await rpc(socket, messages, 'session.prompt', { sessionId: stage5SessionId, text: 'Run the subagent check' });
  await waitForEvent(messages, stage5SessionId, 'agent_settled', 60_000);
  const subagents = await rpc(socket, messages, 'subagent.list', { sessionId: stage5SessionId });
  check(subagents.subagents.length > 0, 'subagent.list reports the delegated subagent');
  const childSubagent = subagents.subagents[0];
  if (childSubagent) {
    const transcript = await rpc(socket, messages, 'subagent.transcript', {
      sessionId: stage5SessionId,
      childSessionId: childSubagent.childSessionId,
    });
    check(transcript.messages.length > 0, 'subagent.transcript returns the isolated transcript');
    check(fs.existsSync(path.join(dataDir, 'subagents', stage5SessionId)), 'subagent transcripts stay in the Pialo data directory');
  }

  const directoryHeader = encodeURIComponent(projectDir);
  const files = await httpRequest(port, `/api/fs/list?path=${encodeURIComponent(projectDir)}`, {
    headers: { 'x-pialo-directory': directoryHeader },
  });
  check(files.status === 200, 'Files lists the project directory');
  const gitStatus = await httpRequest(port, `/api/git/status?directory=${directoryHeader}`, {
    headers: { 'x-pialo-directory': directoryHeader },
  });
  check(gitStatus.status === 200, 'Git status answers for the project');
  const shells = await httpRequest(port, '/api/terminal/shells', {
    headers: { 'x-pialo-directory': directoryHeader },
  });
  check(shells.status === 200, 'Terminal shells answer for the host');

  const missingModel = await rpc(socket, messages, 'session.setModel', {
    sessionId,
    provider: 'missing-provider',
    id: 'missing-model',
  }).catch((error) => error);
  check(missingModel instanceof Error, 'an unavailable model fails instead of silently switching');

  const auth = await startAuthServer();
  const imagePath = `/api/pi/images/session-e2e/${'a'.repeat(64)}`;
  const unauthImage = await httpRequest(auth.port, imagePath);
  check(unauthImage.status === 401, 'an unauthenticated image request is rejected');
  const badLogin = await httpRequest(auth.port, '/auth/session', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: 'wrong-password' }),
  });
  check(badLogin.status === 401, 'a wrong UI password is rejected');
  const login = await httpRequest(auth.port, '/auth/session', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: authPassword }),
  });
  const cookie = cookieHeaderFor(login);
  check(login.status === 200 && cookie.length > 0, 'the UI password login issues a session cookie');
  const authImage = await httpRequest(auth.port, imagePath, { headers: { cookie } });
  check(authImage.status === 404, 'an authenticated image request reaches the image route');
  const urlToken = await httpRequest(auth.port, '/auth/url-token', { method: 'POST', headers: { cookie } });
  const urlTokenBody = JSON.parse(urlToken.body.toString('utf8'));
  check(urlToken.status === 200 && typeof urlTokenBody.token === 'string', 'the authenticated session mints a URL token');
  const tokenImage = await httpRequest(auth.port, `${imagePath}?pl_url_token=${encodeURIComponent(urlTokenBody.token)}`);
  check(tokenImage.status === 404, 'a URL-token image request reaches the image route');
  const unauthSocketStatus = await expectedWebSocketRejection(`ws://127.0.0.1:${auth.port}/api/pi/ws`);
  check(unauthSocketStatus === 401, 'an unauthenticated Pi WebSocket is rejected');
  const noOriginStatus = await expectedWebSocketRejection(
    `ws://127.0.0.1:${auth.port}/api/pi/ws?client=e2e-auth&protocol=1`,
    { cookie },
  );
  check(noOriginStatus === 403, 'a cookie without an Origin header is rejected for a WebSocket');
  const authSocket = new WebSocket(`ws://127.0.0.1:${auth.port}/api/pi/ws?client=e2e-auth&protocol=1`, {
    headers: { cookie, origin: `http://127.0.0.1:${auth.port}` },
  });
  children.add(authSocket);
  authSocket.once('close', () => children.delete(authSocket));
  const authMessages = socketMessages(authSocket);
  const authWelcome = await authMessages.next();
  check(authWelcome.channel === 'server.welcome', 'an authenticated Pi WebSocket receives the server welcome');
  authSocket.close();

  const proxyPort = await freePort();
  process.env.PIALO_DATA_DIR = path.join(root, 'proxy-data');
  process.env.PI_CODING_AGENT_DIR = path.join(root, 'proxy-agent');
  process.env.PIALO_RELAY_HOST = 'off';
  const runtimeModule = await import(pathToFileURL(path.join(webRoot, 'build', 'server', 'runtime.js')).href);
  const proxyServer = await runtimeModule.startWebUiServer({
    port: proxyPort,
    apiOnly: true,
    uiPassword: '',
    getDesktopRuntimeConfig: () => ({
      apiBaseUrl: `http://127.0.0.1:${port}`,
      requestHeaders: { 'x-pialo-e2e': '1' },
    }),
  });
  try {
    const proxySocket = new WebSocket(
      `ws://127.0.0.1:${proxyPort}/api/pialo/realtime-proxy/ws?url=${encodeURIComponent(`ws://127.0.0.1:${port}/api/pi/ws`)}`,
      { headers: { origin: `http://127.0.0.1:${proxyPort}` } },
    );
    children.add(proxySocket);
    proxySocket.once('close', () => children.delete(proxySocket));
    const proxyMessages = socketMessages(proxySocket);
    const proxyWelcome = await proxyMessages.next();
    check(proxyWelcome.channel === 'server.welcome', 'the realtime proxy forwards the Pi WebSocket');
    proxySocket.close();
    const proxySseStatus = await new Promise((resolve, reject) => {
      const request = http.request({
        host: '127.0.0.1',
        port: proxyPort,
        path: `/api/pialo/realtime-proxy/sse?url=${encodeURIComponent(`http://127.0.0.1:${port}/api/pialo/events`)}`,
        method: 'GET',
        headers: { origin: `http://127.0.0.1:${proxyPort}` },
      }, (response) => {
        resolve(response.statusCode);
        response.destroy();
        request.destroy();
      });
      request.once('error', reject);
      request.end();
    });
    check(proxySseStatus === 200, 'the realtime proxy forwards the Pialo event stream');
  } finally {
    await proxyServer.stop({ exitProcess: false });
  }

  const authShutdown = await httpRequest(auth.port, '/api/system/shutdown', { method: 'POST', headers: { cookie } });
  check(authShutdown.status === 200, 'the authenticated server shuts down through its API');
  await waitFor(async () => auth.child.exitCode !== null, 'auth server exit', 20_000);
  check(auth.child.exitCode === 0, 'the authenticated server exits cleanly');

  const shutdown = await httpRequest(port, '/api/system/shutdown', { method: 'POST' });
  check(shutdown.status === 200, 'graceful shutdown endpoint accepts the request');
  await waitFor(async () => child.exitCode !== null, 'server exit', 20_000);
  check(child.exitCode === 0, 'server exits cleanly');
  socket.close();
  stub.server.close();

  if (failures.length > 0) {
    console.error(`[e2e] ${failures.length} check(s) failed`);
    process.exitCode = 1;
  } else {
    log('all Pi end-to-end chat checks passed');
  }
}

main().catch((error) => {
  console.error('[e2e] fatal:', error);
  process.exitCode = 1;
}).finally(async () => {
  for (const child of children) {
    try { child.close?.(); } catch { /* ignore */ }
    try { child.kill?.('SIGTERM'); } catch { /* ignore */ }
  }
  await delay(200);
  try { stubServerForCleanup?.closeAllConnections?.(); } catch { /* ignore */ }
  fs.rmSync(root, { recursive: true, force: true });
  process.exit(process.exitCode ?? 0);
});
