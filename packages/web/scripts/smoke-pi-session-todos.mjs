import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { WebSocket } from 'ws';

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverEntry = path.join(webRoot, 'build', 'server', 'index.js');
const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'pialo-session-todos-'));
const dataDir = path.join(root, 'data');
const agentDir = path.join(root, 'agent');
const projectDir = path.join(root, 'project');
const chatsDir = path.join(root, 'chats');
const fixtureHome = path.join(root, 'profile');
const gitTemplateDir = path.join(root, 'git-template');
const fixtureEnv = {
  PATH: process.env.PATH,
  SystemRoot: process.env.SystemRoot,
  HOME: fixtureHome,
  USERPROFILE: fixtureHome,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: path.join(root, 'gitconfig'),
  GIT_TEMPLATE_DIR: gitTemplateDir,
};
const failures = [];
const children = new Set();
let serverProcess = null;
let stubServer = null;

const password = ['session-todos', 'ui', 'password'].join('-');
const log = (message) => console.log(`[session-todos] ${message}`);
const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

const check = (condition, label) => {
  if (condition) {
    log(`PASS ${label}`);
    return true;
  }
  failures.push(label);
  console.error(`[session-todos] FAIL ${label}`);
  return false;
};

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
    probe.close(() => resolve(address?.port ?? 0));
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

function startModelStub() {
  const requests = [];
  let script = [];
  const server = http.createServer((request, response) => {
    if (request.url === '/v1/models') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ data: [{ id: 'todos-model' }] }));
      return;
    }
    if (request.url === '/v1/chat/completions') {
      const chunks = [];
      request.on('data', (chunk) => chunks.push(chunk));
      request.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        requests.push(body);
        if (process.env.SMOKE_DUMP_REQUESTS) {
          fs.appendFileSync(process.env.SMOKE_DUMP_REQUESTS, `${JSON.stringify({ tools: body.tools?.map((tool) => tool.function?.name), messages: body.messages })}\n`);
        }
        const send = (delta, finish = null) => response.write(`data: ${JSON.stringify({
          id: 'chatcmpl-todos', object: 'chat.completion.chunk', model: 'todos-model',
          choices: [{ index: 0, delta, finish_reason: finish }],
        })}\n\n`);
        response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
        send({ role: 'assistant' });
        const tool = Array.isArray(body.tools) ? script[0] : undefined;
        if (tool) {
          script = script.slice(1);
          send({ tool_calls: [{ index: 0, id: `call_${tool.name}`, type: 'function', function: { name: tool.name, arguments: JSON.stringify(tool.arguments) } }] });
          send({}, 'tool_calls');
          response.end('data: [DONE]\n\n');
          return;
        }
        send({ content: 'done' });
        send({}, 'stop');
        response.end('data: [DONE]\n\n');
      });
      return;
    }
    response.writeHead(404).end();
  });
  return {
    requests,
    server,
    setScript: (next) => { script = next; },
    listen: () => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port))),
  };
}

async function startServer() {
  const port = await freePort();
  const start = `
    import { rename } from 'node:fs/promises';
    const [entry, shellEnv, port, trash] = process.argv.slice(1);
    const { provideLoginShellEnvSnapshot } = await import(shellEnv);
    provideLoginShellEnvSnapshot(null);
    const { startWebUiServer } = await import(entry);
    await startWebUiServer({
      port: Number(port), host: '127.0.0.1', attachSignals: true, exitOnShutdown: true,
      uiPassword: process.env.PIALO_UI_PASSWORD,
      trashFile: (file) => rename(file, trash),
    });
  `;
  const shellEnv = pathToFileURL(path.join(path.dirname(serverEntry), 'lib/environment/login-shell-env.js')).href;
  const child = spawn(process.execPath, [
    '--input-type=module', '--eval', start, pathToFileURL(serverEntry).href, shellEnv,
    String(port), path.join(root, 'trashed-transcript.jsonl'),
  ], {
    cwd: webRoot,
    env: {
      ...fixtureEnv,
      PIALO_DATA_DIR: dataDir,
      PI_CODING_AGENT_DIR: agentDir,
      PIALO_CHATS_DIR: chatsDir,
      PIALO_RELAY_HOST: 'off',
      PIALO_UI_PASSWORD: password,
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
  serverProcess = { child, output };
  return port;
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
    next(predicate, timeoutMs = 40_000) {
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
    take(predicate) {
      const index = queue.findIndex(predicate);
      return index === -1 ? undefined : queue.splice(index, 1)[0];
    },
  };
}

async function connectClient(port, cookie, name) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/api/pi/ws?client=${name}&protocol=1`, {
    headers: { cookie, origin: `http://127.0.0.1:${port}` },
  });
  children.add(socket);
  socket.once('close', () => children.delete(socket));
  const messages = eventQueue(`${name} frame`);
  socket.on('message', (data) => messages.push(JSON.parse(String(data))));
  socket.on('error', () => {});
  await messages.next((frame) => frame.channel === 'server.welcome');
  let rpcId = 0;
  const rpc = async (method, params) => {
    const id = `${name}-${++rpcId}`;
    socket.send(JSON.stringify({ id, method, params }));
    const frame = await messages.next((event) => event.id === id).catch((error) => { throw new Error(`${method}: ${error.message}`); });
    return frame;
  };
  const call = async (method, params) => {
    const frame = await rpc(method, params);
    if (!frame.ok) throw new Error(`${method} failed: ${frame.errorCode ?? ''} ${frame.error ?? ''}`);
    return frame.result;
  };
  return {
    socket,
    messages,
    rpc,
    call,
    settled: (sessionId) => messages.next((event) => (
      event.channel === 'pi.event' && event.data?.sessionId === sessionId && event.data.event?.type === 'agent_settled'
    ), 60_000),
    close: () => new Promise((resolve) => { socket.once('close', resolve); socket.close(); }),
  };
}

const sameJson = (left, right) => JSON.stringify(left) === JSON.stringify(right);

const todoWrite = (todos) => [{ name: 'TodoWrite', arguments: { todos } }];

const alpha = { content: 'Write the parser', status: 'in_progress', activeForm: 'Writing the parser' };
const beta = { content: 'Add tests', status: 'pending', activeForm: 'Adding tests' };

async function main() {
  if (!fs.existsSync(serverEntry)) throw new Error(`Build the server first: missing ${serverEntry}`);
  for (const directory of [dataDir, agentDir, projectDir, chatsDir, fixtureHome, gitTemplateDir]) fs.mkdirSync(directory, { recursive: true });
  const git = (...args) => execFileSync('git', args, { cwd: projectDir, env: fixtureEnv, encoding: 'utf8' }).trim();
  fs.writeFileSync(path.join(projectDir, 'README.md'), '# session todos\n');
  git('init', '-q');
  git('config', 'user.email', 'todos@example.test');
  git('config', 'user.name', 'Session Todos');
  git('add', '.');
  git('update-ref', 'HEAD', git('commit-tree', git('write-tree'), '-m', 'session todos'));
  const projectId = `path_${Buffer.from(fs.realpathSync(projectDir), 'utf8').toString('base64url')}`;
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({
    projects: [{ id: projectId, path: fs.realpathSync(projectDir), label: 'Session Todos' }],
  }, null, 2));

  const stub = startModelStub();
  const stubPort = await stub.listen();
  stubServer = stub.server;
  let port = await startServer();

  const signIn = async (target) => {
    const login = await httpRequest(target, '/auth/session', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }),
    });
    const cookie = (login.headers['set-cookie'] ?? []).map(String)[0]?.split(';')[0] ?? '';
    check(login.status === 200 && cookie.length > 0, 'UI password login issues a session cookie');
    return cookie;
  };

  const putSetting = async (target, cookie, changes) => {
    const saved = await httpRequest(target, '/api/config/settings', {
      method: 'PUT', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(changes),
    });
    const read = jsonBody(await httpRequest(target, '/api/config/settings', { headers: { cookie } }));
    return saved.status === 200 && Object.entries(changes).every(([key, value]) => read[key] === value);
  };

  const stopServer = async (target, cookie) => {
    await httpRequest(target, '/api/shutdown', { method: 'POST', headers: { cookie } }).catch(() => undefined);
    await waitFor(() => serverProcess?.child.exitCode !== null, 'server exit', 15_000).catch(() => undefined);
  };

  let cookie = await signIn(port);
  let writer = await connectClient(port, cookie, 'todos-writer');
  const saved = await writer.call('customEndpoints.save', {
    name: 'Todos Stub', baseUrl: `http://127.0.0.1:${stubPort}/v1`, api: 'openai-completions', apiKey: 'stub-key',
    models: [{ id: 'todos-model', name: 'Todos Model', input: ['text'] }],
  });
  const provider = saved.endpoint.id;
  check((await writer.call('model.list', {})).models.some((entry) => entry.provider === provider && entry.id === 'todos-model'), 'the loopback model is available');

  const sessionId = `ses_todos_${Date.now().toString(36)}`;
  await writer.call('session.create', { id: sessionId, directory: projectDir, model: { provider, id: 'todos-model' } });
  const scope = { directory: fs.realpathSync(projectDir), sessionId };

  const promptWith = async (client, text, script) => {
    stub.setScript(script);
    const id = `prompt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    client.socket.send(JSON.stringify({ id, method: 'session.prompt', params: { sessionId, text } }));
    const frame = await client.messages.next((event) => event.id === id, 20_000);
    if (!frame.ok) throw new Error(`session.prompt was refused: ${frame.errorCode ?? ''} ${frame.error ?? ''}`);
    await client.settled(sessionId);
  };
  const todoPush = (client) => client.messages.take((event) => event.channel === 'session.todosChanged' && event.data?.sessionId === sessionId);
  const todoTools = (from) => {
    const names = stub.requests.slice(from).filter((request) => Array.isArray(request.tools)).flatMap((request) => request.tools.map((tool) => tool.function?.name));
    return [...new Set(names)];
  };
  const systemText = (from) => stub.requests.slice(from).find((request) => Array.isArray(request.tools))?.messages?.filter((message) => message.role === 'system').map((message) => String(message.content)).join('\n') ?? '';
  const lastToolResult = (from) => stub.requests.slice(from).findLast((request) => request.messages?.at(-1)?.role === 'tool')?.messages.at(-1)?.content;

  const initial = await writer.call('session.todosGet', scope);
  check(initial.revision === 0 && sameJson(initial.todos, []), 'a fresh session reads an empty todo list at revision 0');
  check(!fs.existsSync(path.join(dataDir, 'session-todos')), 'no session-todos directory is created on disk');

  const observer = await connectClient(port, cookie, 'todos-observer');
  let from = stub.requests.length;
  await promptWith(writer, 'plan the work', todoWrite([alpha, beta]));
  const declared = todoTools(from);
  check(declared.includes('TodoWrite'), 'a real Pi request declares the TodoWrite tool');
  check(!declared.some((name) => name.startsWith('todo_')), 'the request declares none of the old todo tools');
  check(!systemText(from).includes('pialo-todos') && !systemText(from).includes('built-in-skills/todos'), 'the prompt carries no todo section and no built-in todos skill');

  const written = await writer.call('session.todosGet', scope);
  check(written.revision === 1 && sameJson(written.todos, [alpha, beta]), 'the tool writes the flat list at revision 1');
  const writtenPush = todoPush(observer);
  check(writtenPush?.data?.revision === 1 && sameJson(writtenPush?.data?.todos, [alpha, beta]), 'the commit is pushed with the resolved directory and the whole list');
  check(writtenPush?.data?.directory === scope.directory, 'the push names the resolved session directory');

  await writer.close();
  await observer.close();
  await stopServer(port, cookie);

  port = await startServer();
  cookie = await signIn(port);
  const restarted = await connectClient(port, cookie, 'todos-after-restart');
  const reread = await restarted.call('session.todosGet', scope);
  check(reread.revision === 0 && sameJson(reread.todos, [alpha, beta]), 'a restarted server derives the list from the session transcript');
  await restarted.call('session.getMessages', { directory: projectDir, sessionId, limit: 1 });

  from = stub.requests.length;
  await promptWith(restarted, 'finish both', todoWrite([
    { ...alpha, status: 'completed' },
    { ...beta, status: 'completed' },
  ]));
  const cleared = await restarted.call('session.todosGet', scope);
  check(cleared.revision === 1 && sameJson(cleared.todos, []), 'finishing every item clears the list');
  const clearedPush = todoPush(restarted);
  check(clearedPush?.data?.revision === 1 && sameJson(clearedPush?.data?.todos, []), 'the server pushes an empty list');

  check(await putSetting(port, cookie, { agentTodosToolEnabled: false }), 'agentTodosToolEnabled can be turned off');
  from = stub.requests.length;
  await promptWith(restarted, 'tools off', []);
  check(!todoTools(from).includes('TodoWrite') && todoTools(from).includes('read'), 'with the setting off TodoWrite leaves the model and the others stay');
  const beforeOff = (await restarted.call('session.todosGet', scope)).revision;
  from = stub.requests.length;
  await promptWith(restarted, 'stale call', todoWrite([{ content: 'Should not land', status: 'pending', activeForm: 'Landing' }]));
  check(/turned off|not (?:available|found)/i.test(String(lastToolResult(from))), 'a TodoWrite that arrives while the setting is off is refused');
  check((await restarted.call('session.todosGet', scope)).revision === beforeOff, 'the refused call writes nothing');

  check(await putSetting(port, cookie, { agentTodosToolEnabled: true }), 'agentTodosToolEnabled can be turned back on');
  from = stub.requests.length;
  await promptWith(restarted, 'tools on', []);
  check(todoTools(from).includes('TodoWrite'), 'turning the setting back on restores TodoWrite');

  await promptWith(restarted, 'reset the todo clock', todoWrite([alpha, beta]));
  for (let round = 0; round < 10; round += 1) await promptWith(restarted, `quiet round ${round}`, []);
  from = stub.requests.length;
  await promptWith(restarted, 'reminder round', []);
  const reminderRequest = stub.requests[from];
  check(JSON.stringify(reminderRequest?.messages ?? []).includes("The TodoWrite tool hasn't been used recently"), 'ten quiet turns bring a todo reminder into the next request');
  const visible = await restarted.call('session.getMessages', { directory: projectDir, sessionId, limit: 50 });
  const reminderMessage = visible.messages.find((message) => JSON.stringify(message).includes("The TodoWrite tool hasn't been used recently"));
  check(reminderMessage?.display === false, 'the reminder is stored with display false');

  const unknownAdd = await restarted.rpc('session.todosAdd', { ...scope, title: 'Gone' });
  check(unknownAdd.ok === false && unknownAdd.errorCode === 'UNKNOWN_METHOD', 'session.todosAdd answers UNKNOWN_METHOD');
  const unknownRemove = await restarted.rpc('session.todosRemove', { ...scope, id: 'x' });
  check(unknownRemove.ok === false && unknownRemove.errorCode === 'UNKNOWN_METHOD', 'session.todosRemove answers UNKNOWN_METHOD');

  await restarted.call('session.delete', { directory: projectDir, sessionId });
  const afterDelete = await restarted.rpc('session.todosGet', scope);
  check(afterDelete.ok === false && afterDelete.errorCode === 'SESSION_NOT_FOUND', 'after the deletion session.todosGet answers SESSION_NOT_FOUND');
  check(!fs.existsSync(path.join(dataDir, 'session-todos')), 'no todo file appears at any point');

  await restarted.close();
  await stopServer(port, cookie);
}

try {
  await main();
} catch (error) {
  failures.push(`fatal: ${error instanceof Error ? error.message : String(error)}`);
  console.error(`[session-todos] fatal: ${error instanceof Error ? error.stack : String(error)}`);
} finally {
  for (const child of children) {
    try {
      if ('terminate' in child) child.terminate();
      else child.kill('SIGKILL');
    } catch {
      void 0;
    }
  }
  if (serverProcess && serverProcess.child.exitCode === null) serverProcess.child.kill('SIGKILL');
  fs.rmSync(root, { recursive: true, force: true });
}

if (failures.length > 0) {
  console.error(`[session-todos] ${failures.length} check(s) failed`);
  process.exit(1);
}
log('all session todo checks passed');
process.exit(0);
