import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import {
  createPackagedExtensionHooks,
  defaultAgentDir,
  isTrustedExtensionParent,
  PACKAGED_EXTENSION_PACKAGES,
  registerPackagedExtensionHooks,
} from './packaged-extension-hooks.mjs';

const hostRoot = pathToFileURL(path.resolve('/tmp/pialo-host/Resources/app.asar')).href;
const hostUrl = (relative) => new URL(relative, `${hostRoot}/`).href;
const hostTargets = new Map([
  ['@earendil-works/pi-coding-agent', hostUrl('node_modules/@earendil-works/pi-coding-agent/dist/index.js')],
  ['@earendil-works/pi-agent-core', hostUrl('node_modules/@earendil-works/pi-agent-core/dist/index.js')],
  ['@earendil-works/pi-tui', hostUrl('node_modules/@earendil-works/pi-tui/dist/index.js')],
  ['@earendil-works/pi-ai/models', hostUrl('node_modules/@earendil-works/pi-ai/dist/models.js')],
  ['typebox', hostUrl('node_modules/typebox/build/index.mjs')],
  ['typebox/compile', hostUrl('node_modules/typebox/build/compile/index.mjs')],
]);
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-hook-paths-'));
const agentDir = path.join(fixture, 'agent');
const fixtureUrl = (relative) => {
  const file = path.join(fixture, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '');
  return pathToFileURL(file).href;
};
test.after(() => fs.rmSync(fixture, { recursive: true, force: true }));

const fakeHooks = (overrides = {}) => createPackagedExtensionHooks({
  agentDir,
  resolveHost: (specifier) => {
    const target = hostTargets.get(specifier);
    if (!target) throw new Error(`Unexpected host resolution: ${specifier}`);
    return target;
  },
  logger: { warn() {} },
  ...overrides,
});

const nextResolve = (calls) => (specifier) => {
  calls.push(specifier);
  return { url: `file:///next/${specifier}.js`, shortCircuit: false };
};

test('redirects a whitelisted host package imported from the agent extensions directory', () => {
  const calls = [];
  const hooks = fakeHooks();
  const result = hooks.resolve(
    '@earendil-works/pi-coding-agent',
    { parentURL: fixtureUrl('agent/extensions/example.ts') },
    nextResolve(calls),
  );
  assert.deepEqual(result, {
    url: hostTargets.get('@earendil-works/pi-coding-agent'),
    shortCircuit: true,
  });
  assert.deepEqual(calls, []);
  assert.equal(
    hooks.resolve('@earendil-works/pi-coding-agent', { parentURL: fixtureUrl('agent/extensions/example.ts') }, nextResolve([])).url,
    hostTargets.get('@earendil-works/pi-coding-agent'),
  );
});

test('project imports follow the current project trust decision', () => {
  const context = { parentURL: fixtureUrl('project/.pi/extensions/example.ts') };
  const trustedPath = fs.realpathSync(path.join(fixture, 'project'));
  let trusted = false;
  const hooks = fakeHooks({ isProjectTrusted: (directory) => trusted && directory === trustedPath });
  assert.equal(hooks.resolve('typebox', context, nextResolve([])).shortCircuit, false);
  trusted = true;
  assert.equal(hooks.resolve('typebox', context, nextResolve([])).url, hostTargets.get('typebox'));
  trusted = false;
  assert.equal(hooks.resolve('typebox', context, nextResolve([])).shortCircuit, false);
});

test('the user extension root follows the agent directory available at import time', () => {
  const saved = process.env.PI_CODING_AGENT_DIR;
  const hooks = fakeHooks({ agentDir: undefined });
  try {
    process.env.PI_CODING_AGENT_DIR = pathToFileURL(path.join(fixture, 'late-agent')).href;
    const context = { parentURL: fixtureUrl('late-agent/extensions/example.ts') };
    assert.equal(hooks.resolve('typebox', context, nextResolve([])).url, hostTargets.get('typebox'));
  } finally {
    if (saved === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = saved;
  }
});

test('leaves files outside the trusted extension directories alone', () => {
  for (const parentPath of [
    'project/src/example.ts',
    'agent/extensions-backup/example.ts',
    'agent/other/extensions/example.ts',
    'project/.pi/extensions-notes/example.ts',
    'example.ts',
  ]) {
    const calls = [];
    const result = fakeHooks().resolve(
      '@earendil-works/pi-coding-agent',
      { parentURL: fixtureUrl(parentPath) },
      nextResolve(calls),
    );
    assert.equal(result.shortCircuit, false, parentPath);
    assert.deepEqual(calls, ['@earendil-works/pi-coding-agent'], parentPath);
  }
});

test('leaves non-whitelisted packages alone even inside an extension directory', () => {
  for (const specifier of ['lodash', '@earendil-works/pi-mcp', '@sinclair/typeboxish', 'typeboxish']) {
    const calls = [];
    const result = fakeHooks().resolve(
      specifier,
      { parentURL: fixtureUrl('agent/extensions/example.ts') },
      nextResolve(calls),
    );
    assert.equal(result.shortCircuit, false, specifier);
    assert.deepEqual(calls, [specifier]);
  }
});

test('maps pi-ai and its compat view to the extension view inside the host archive', () => {
  const expected = hostUrl('node_modules/@earendil-works/pi-coding-agent/dist/core/extensions/pi-ai-extension-view.js');
  for (const specifier of ['@earendil-works/pi-ai', '@earendil-works/pi-ai/compat']) {
    const result = fakeHooks().resolve(
      specifier,
      { parentURL: fixtureUrl('agent/extensions/example.ts') },
      nextResolve([]),
    );
    assert.equal(result.url, expected, specifier);
  }
  const models = fakeHooks().resolve(
    '@earendil-works/pi-ai/models',
    { parentURL: fixtureUrl('agent/extensions/example.ts') },
    nextResolve([]),
  );
  assert.equal(models.url, hostTargets.get('@earendil-works/pi-ai/models'));
});

test('maps every TypeBox spelling to the host module', () => {
  for (const [specifier, expected] of [
    ['typebox', hostTargets.get('typebox')],
    ['@sinclair/typebox', hostTargets.get('typebox')],
    ['typebox/compile', hostTargets.get('typebox/compile')],
    ['@sinclair/typebox/compile', hostTargets.get('typebox/compile')],
  ]) {
    const result = fakeHooks().resolve(
      specifier,
      { parentURL: fixtureUrl('agent/extensions/example.ts') },
      nextResolve([]),
    );
    assert.equal(result.url, expected, specifier);
  }
});

test('falls back to normal resolution when the host package is absent', () => {
  const calls = [];
  const result = fakeHooks().resolve(
    '@earendil-works/pi-ai/unknown-subpath',
    { parentURL: fixtureUrl('agent/extensions/example.ts') },
    nextResolve(calls),
  );
  assert.equal(result.shortCircuit, false);
  assert.deepEqual(calls, ['@earendil-works/pi-ai/unknown-subpath']);
});

test('derives the default agent directory from the Pi environment variable', () => {
  assert.equal(defaultAgentDir({ PI_CODING_AGENT_DIR: '/custom/pi-agent' }, '/home/user'), '/custom/pi-agent');
  assert.equal(defaultAgentDir({ PI_CODING_AGENT_DIR: '~/pi-agent' }, '/home/user'), '/home/user/pi-agent');
  assert.equal(defaultAgentDir({}, '/home/user'), '/home/user/.pi/agent');
});

test('registers the resolve hook with the loader and returns its handle', () => {
  const registered = [];
  const handle = registerPackagedExtensionHooks({
    agentDir: '/home/user/.pi/agent',
    registerHooks: (hooks) => {
      registered.push(hooks);
      return { deregister() {} };
    },
    resolveHost: () => hostTargets.get('typebox'),
  });
  assert.equal(registered.length, 1);
  assert.equal(typeof handle.deregister, 'function');
  assert.equal(typeof registered[0].resolve, 'function');
});

test('a native import from a trusted extension receives the host module instance', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-hooks-'));
  const markerUrl = 'data:text/javascript,export const marker = { id: "host" };';
  const extensionPath = path.join(directory, 'extensions', 'native-import.mjs');
  fs.mkdirSync(path.dirname(extensionPath), { recursive: true });
  fs.writeFileSync(extensionPath, "import { marker } from 'typebox';\nexport default marker;\n");
  const hooks = registerPackagedExtensionHooks({
    agentDir: directory,
    resolveHost: (specifier) => {
      if (specifier !== 'typebox') throw new Error(`Unexpected host resolution: ${specifier}`);
      return markerUrl;
    },
    logger: { warn() {} },
  });
  try {
    const host = await import(markerUrl);
    const extension = await import(pathToFileURL(extensionPath).href);
    assert.equal(extension.default, host.marker);
  } finally {
    hooks.deregister();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('the same native import outside a trusted extension directory is not redirected', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-hooks-'));
  const extensionPath = path.join(directory, 'outside.mjs');
  fs.writeFileSync(extensionPath, "import { marker } from 'typebox';\nexport default marker;\n");
  const hooks = registerPackagedExtensionHooks({
    agentDir: path.join(directory, 'agent'),
    resolveHost: () => 'data:text/javascript,export const marker = { id: "host" };',
    logger: { warn() {} },
  });
  try {
    await assert.rejects(import(pathToFileURL(extensionPath).href), /Cannot find package 'typebox'/);
  } finally {
    hooks.deregister();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('the package allowlist names only host-provided modules', () => {
  assert.deepEqual([...PACKAGED_EXTENSION_PACKAGES], [
    '@earendil-works/pi-coding-agent',
    '@earendil-works/pi-agent-core',
    '@earendil-works/pi-ai',
    '@earendil-works/pi-tui',
    'typebox',
    '@sinclair/typebox',
  ]);
});
