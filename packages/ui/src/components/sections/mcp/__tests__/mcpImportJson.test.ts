import { describe, expect, test } from 'bun:test';

import { parseMcpJson } from '../mcpImportJson';

describe('MCP JSON import preview', () => {
  test('reads mcpServers, servers and a bare map', () => {
    const base = { command: 'node', args: ['server.mjs'] };
    expect(parseMcpJson(JSON.stringify({ mcpServers: { one: base } }))[0]?.name).toBe('one');
    expect(parseMcpJson(JSON.stringify({ servers: { two: base } }))[0]?.name).toBe('two');
    expect(parseMcpJson(JSON.stringify({ three: base }))[0]?.name).toBe('three');
  });

  test('reads one server object and normalizes OpenCode fields', () => {
    const single = parseMcpJson(JSON.stringify({ name: 'solo', command: 'uvx', args: ['thing'] }));
    expect(single).toMatchObject([{ name: 'solo', transport: 'stdio', config: { command: 'uvx', args: ['thing'] } }]);

    const opencode = parseMcpJson(JSON.stringify({
      mcp: { oc: { type: 'local', command: ['node', 'server.mjs'], environment: { KEY: '!secret' } } },
    }));
    expect(opencode[0]?.config.command).toBe('node');
    expect(opencode[0]?.config.args).toEqual(['server.mjs']);
    expect(opencode[0]?.risk).toContain('value-commands');
  });

  test('flags credentials and plain HTTP, and rejects invalid input', () => {
    const candidate = parseMcpJson(JSON.stringify({
      mcpServers: { web: { url: 'http://example.com/mcp', headers: { Authorization: 'Bearer x' } } },
    }))[0];
    expect(candidate?.transport).toBe('http');
    expect(candidate?.risk).toContain('credentials');
    expect(candidate?.risk).toContain('plain-http');
    expect(() => parseMcpJson('{')).toThrow();
    expect(() => parseMcpJson('[]')).toThrow();
    expect(() => parseMcpJson('{}')).toThrow();
  });
});
