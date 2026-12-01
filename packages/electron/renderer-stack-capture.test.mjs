import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { armRendererStack, captureRendererStack, disarmRendererStack } from './renderer-stack-capture.mjs';

const debuggerStand = () => {
  const api = new EventEmitter();
  api.attached = false;
  api.commands = [];
  api.attach = () => { api.attached = true; };
  api.isAttached = () => api.attached;
  api.detach = () => { api.attached = false; };
  api.sendCommand = async (command) => {
    api.commands.push(command);
    if (command === 'Debugger.enable') {
      api.emit('message', {}, 'Debugger.scriptParsed', { scriptId: '1', url: 'pialo-ui://app/assets/main-123.js' });
      api.emit('message', {}, 'Debugger.scriptParsed', { scriptId: '2', url: 'https://private.example/secret.js?token=secret' });
    }
    if (command === 'Debugger.pause') {
      api.emit('message', {}, 'Debugger.paused', { callFrames: [
        { functionName: 'secretUserValue', location: { scriptId: '1', lineNumber: 8, columnNumber: 3 } },
        { functionName: 'private', location: { scriptId: '2', lineNumber: 4, columnNumber: 2 } },
      ] });
    }
  };
  return api;
};

test('captures only bundled frame locations and resumes the renderer', async () => {
  const api = debuggerStand();
  armRendererStack(api, () => true);
  await new Promise((resolve) => setImmediate(resolve));
  const result = await captureRendererStack({ debuggerApi: api, isCurrent: () => true });
  assert.deepEqual(result, { status: 'completed', frames: [{ script: 'main-123.js', line: 9, column: 4 }] });
  assert.doesNotMatch(JSON.stringify(result), /secretUserValue/);
  assert.deepEqual(api.commands, ['Debugger.enable', 'Debugger.pause', 'Debugger.resume']);
  assert.equal(api.attached, false);
  assert.equal(api.listenerCount('message'), 0);
});

test('requests resume if the renderer pauses before a timeout', async () => {
  const api = debuggerStand();
  api.sendCommand = async (command) => {
    api.commands.push(command);
    if (command === 'Debugger.pause') {
      api.emit('message', {}, 'Debugger.paused', { callFrames: [] });
      await new Promise(() => {});
    }
  };
  armRendererStack(api, () => true);
  await new Promise((resolve) => setImmediate(resolve));
  const result = await captureRendererStack({ debuggerApi: api, isCurrent: () => true, timeoutMs: 20 });
  assert.equal(result.status, 'timeout');
  assert.ok(api.commands.includes('Debugger.resume'));
  assert.equal(api.attached, false);
});

test('times out and detaches if pause never completes', async () => {
  const api = debuggerStand();
  api.sendCommand = async (command) => { if (command === 'Debugger.pause') await new Promise(() => {}); };
  armRendererStack(api, () => true);
  await new Promise((resolve) => setImmediate(resolve));
  const result = await captureRendererStack({ debuggerApi: api, isCurrent: () => true, timeoutMs: 20 });
  assert.equal(result.status, 'timeout');
  assert.equal(api.attached, false);
  assert.equal(api.listenerCount('message'), 0);
});

test('does not attach when a debugger already owns the renderer', async () => {
  const api = debuggerStand();
  api.attached = true;
  assert.equal((await captureRendererStack({ debuggerApi: api, isCurrent: () => true })).status, 'debugger-busy');
  assert.equal(api.attached, true);
});

test('drops captured locations if access is revoked', async () => {
  const api = debuggerStand();
  let current = true;
  const send = api.sendCommand;
  api.sendCommand = async (command) => { await send(command); if (command === 'Debugger.pause') current = false; };
  armRendererStack(api, () => current);
  await new Promise((resolve) => setImmediate(resolve));
  const result = await captureRendererStack({ debuggerApi: api, isCurrent: () => current });
  assert.equal(result.status, 'cancelled');
  assert.equal(api.attached, false);
});

test('does not keep a debugger attached after preparation times out', async () => {
  const api = debuggerStand();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const detached = new Promise((resolve) => { api.once('detach', resolve); });
  api.sendCommand = async (command) => { api.commands.push(command); if (command === 'Debugger.enable') await gate; };
  api.detach = () => { api.attached = false; api.emit('detach'); };
  armRendererStack(api, () => true, 20);
  await detached;
  release();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(api.commands, ['Debugger.enable']);
  assert.equal(api.attached, false);
  disarmRendererStack(api);
});
