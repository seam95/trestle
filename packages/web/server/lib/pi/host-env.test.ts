import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { createHostEnvironmentRuntime } from './host-env.js';

let dataDir = '';
let home = '';

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-pi-host-env-'));
  home = path.join(dataDir, 'home');
  fs.mkdirSync(home, { recursive: true });
});

afterEach(() => {
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const runtimeFor = (env: NodeJS.ProcessEnv, injectedKeys?: ReadonlySet<string>) => {
  const options = {
    dataDir,
    env,
    platform: process.platform,
    home: () => home,
  };
  if (injectedKeys) return createHostEnvironmentRuntime({ ...options, injectedKeys });
  return createHostEnvironmentRuntime(options);
};

describe('host environment storage', () => {
  test('writes a private file in its own path', () => {
    const env: NodeJS.ProcessEnv = {};
    const runtime = runtimeFor(env);
    const result = runtime.update({ set: [{ name: 'OPENAI_API_KEY', value: 'secret' }] });
    expect(result.ok).toBe(true);
    const target = path.join(dataDir, 'pi-environment.json');
    expect(runtime.filePath).toBe(target);
    expect(fs.statSync(target).mode & 0o777).toBe(0o600);
    expect(JSON.parse(fs.readFileSync(target, 'utf8'))).toEqual({
      vars: [{ name: 'OPENAI_API_KEY', value: 'secret' }],
    });
    expect(runtime.status().stored).toEqual({ varNames: ['OPENAI_API_KEY'] });
  });

  test('a malformed file reads as empty instead of blocking boot', () => {
    fs.writeFileSync(path.join(dataDir, 'pi-environment.json'), '{ not json');
    const runtime = runtimeFor({});
    expect(runtime.read()).toEqual({ vars: [] });
    expect(() => runtime.apply()).not.toThrow();
  });

  test('apply sets variables and the agent directory before pi reads it', () => {
    const agentDir = path.join(home, 'agent');
    fs.mkdirSync(agentDir);
    const env: NodeJS.ProcessEnv = {};
    const runtime = runtimeFor(env);
    runtime.update({ agentDir, set: [{ name: 'ANTHROPIC_API_KEY', value: 'key' }] });
    runtime.apply();
    expect(env.ANTHROPIC_API_KEY).toBe('key');
    expect(env.PI_CODING_AGENT_DIR).toBe(agentDir);
  });

  test('injected launch values win over the stored environment', () => {
    const env: NodeJS.ProcessEnv = {
      PIALO_INJECTED_ENV: 'PROXY_URL',
      PROXY_URL: 'http://launch',
    };
    const runtime = createHostEnvironmentRuntime({
      dataDir,
      env,
      platform: process.platform,
      home: () => home,
    });
    runtime.update({ set: [{ name: 'PROXY_URL', value: 'http://stored' }] });
    runtime.apply();
    expect(env.PROXY_URL).toBe('http://launch');
    expect(runtime.status().launchOverridden).toEqual(['PROXY_URL']);
  });

  test('restart is required until the applied snapshot catches up', () => {
    const env: NodeJS.ProcessEnv = {};
    const runtime = runtimeFor(env);
    expect(runtime.status().restartRequired).toBe(false);
    runtime.update({ set: [{ name: 'A_VALUE', value: '1' }] });
    expect(runtime.status().restartRequired).toBe(true);
    runtime.apply();
    expect(runtime.status().restartRequired).toBe(false);
  });
});

describe('host environment validation', () => {
  test('reserved, invalid and duplicate names are refused', () => {
    const runtime = runtimeFor({}, new Set());
    const result = runtime.update({
      set: [
        { name: 'PATH', value: '/tmp' },
        { name: '1BAD', value: 'x' },
        { name: 'A_VALUE', value: '1' },
        { name: process.platform === 'win32' ? 'a_value' : 'A_VALUE', value: '2' },
        { name: 'PIALO_SECRET', value: 'x' },
      ],
    });
    expect(result).toEqual({
      ok: false,
      issues: [
        { field: 'var', index: 0, code: 'reserved' },
        { field: 'var', index: 1, code: 'invalidName' },
        { field: 'var', index: 3, code: 'duplicate' },
        { field: 'var', index: 4, code: 'reserved' },
      ],
    });
    expect(fs.existsSync(runtime.filePath)).toBe(false);
  });

  test('an agent directory must be absolute and exist', () => {
    const runtime = runtimeFor({}, new Set());
    expect(runtime.update({ agentDir: 'relative/path' })).toEqual({
      ok: false,
      issues: [{ field: 'agentDir', code: 'notAbsolute' }],
    });
    expect(runtime.update({ agentDir: path.join(home, 'missing') })).toEqual({
      ok: false,
      issues: [{ field: 'agentDir', code: 'notFound' }],
    });
    expect(runtime.update({ agentDir: path.join(home, 'file') }).ok).toBe(false);
  });

  test('invalid stored entries are skipped while valid ones still apply', () => {
    fs.writeFileSync(
      path.join(dataDir, 'pi-environment.json'),
      JSON.stringify({
        vars: [
          { name: 'PATH', value: '/hijacked' },
          { name: 'GOOD_VALUE', value: 'yes' },
        ],
      }),
    );
    const env: NodeJS.ProcessEnv = { PATH: '/original' };
    const runtime = runtimeFor(env, new Set());
    runtime.apply();
    expect(env.PATH).toBe('/original');
    expect(env.GOOD_VALUE).toBe('yes');
  });
});
