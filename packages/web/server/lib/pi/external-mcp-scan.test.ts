import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import type { WireJson } from '@pialo/contracts';

import { scanExternalMcpSources } from './external-mcp-scan.js';

let root = '';
let home = '';
let project = '';

const writeJson = (file: string, value: WireJson): void => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
};

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-mcp-scan-'));
  home = path.join(root, 'home');
  project = path.join(root, 'project');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(project, { recursive: true });
  writeJson(path.join(home, '.claude.json'), {
    mcpServers: { claude: { command: 'npx', args: ['-y', 'server'] } },
  });
  writeJson(path.join(home, 'Library/Application Support/Claude/claude_desktop_config.json'), {
    mcpServers: {
      desktop: { url: 'http://example.com/mcp', headers: { Authorization: 'Bearer token' } },
    },
  });
  writeJson(path.join(home, '.cursor/mcp.json'), {
    mcpServers: { cursor: { command: 'uvx', args: ['thing'] } },
  });
  writeJson(path.join(home, '.config/opencode/opencode.json'), {
    mcp: { oc: { type: 'local', command: ['node', 'server.mjs'], environment: { KEY: '!secret-tool' } } },
  });
  fs.mkdirSync(path.join(home, '.codex'), { recursive: true });
  fs.writeFileSync(path.join(home, '.codex/config.toml'), [
    '[mcp_servers."codex-one"]',
    'command = "npx"',
    'args = ["-y", "server"]',
    '',
    '[mcp_servers.codex-two]',
    'command = "uvx"',
    'args = ["thing"]',
    'disabled = true',
    '',
  ].join('\n'));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('external MCP scan', () => {
  test('discovers Claude, Cursor, Codex and OpenCode configurations', () => {
    const result = scanExternalMcpSources({ home, cwd: project, platform: 'darwin' });
    const names = result.candidates.map((candidate) => candidate.name).sort();
    expect(names).toEqual(['claude', 'codex-one', 'codex-two', 'cursor', 'desktop', 'oc']);

    const codex = result.candidates.find((candidate) => candidate.name === 'codex-one');
    expect(codex?.config.command).toBe('npx');
    expect(codex?.config.args).toEqual(['-y', 'server']);
    expect(result.candidates.find((candidate) => candidate.name === 'codex-two')?.disabled).toBe(true);

    const desktop = result.candidates.find((candidate) => candidate.name === 'desktop');
    expect(desktop?.transport).toBe('http');
    expect(desktop?.risk).toContain('credentials');
    expect(desktop?.risk).toContain('plain-http');

    const opencode = result.candidates.find((candidate) => candidate.name === 'oc');
    expect(opencode?.config.command).toBe('node');
    expect(opencode?.config.args).toEqual(['server.mjs']);
    expect(opencode?.risk).toContain('value-commands');
    expect(result.candidates.every((candidate) => !('raw' in candidate))).toBe(true);
  });

  test('keeps a broken source diagnostic and continues with the others', () => {
    fs.writeFileSync(path.join(home, '.cursor/mcp.json'), '{ broken');
    const result = scanExternalMcpSources({ home, cwd: project, platform: 'darwin' });
    expect(result.sources.find((source) => source.tool === 'cursor')?.error).toBeTruthy();
    expect(result.candidates.map((candidate) => candidate.name)).toContain('claude');
  });

  test('respects CODEX_HOME and XDG_CONFIG_HOME', () => {
    const codexHome = path.join(root, 'codex-home');
    fs.mkdirSync(codexHome, { recursive: true });
    fs.writeFileSync(path.join(codexHome, 'config.toml'), [
      '[mcp_servers.custom]',
      'command = "node"',
      'args = ["x"]',
      '',
    ].join('\n'));
    const configHome = path.join(root, 'config-home');
    writeJson(path.join(configHome, 'opencode/opencode.json'), {
      mcp: { fromXdg: { type: 'local', command: ['npx', 'x'] } },
    });
    const result = scanExternalMcpSources({
      home,
      cwd: project,
      platform: 'darwin',
      env: { ...process.env, CODEX_HOME: codexHome, XDG_CONFIG_HOME: configHome },
    });
    expect(result.candidates.map((candidate) => candidate.name)).toContain('custom');
    expect(result.candidates.map((candidate) => candidate.name)).toContain('fromXdg');
  });
});
