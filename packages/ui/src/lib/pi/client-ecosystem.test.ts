import { describe, expect, test } from 'bun:test';

import { mcpSetServerEnabled } from './client-ecosystem';
import type { PiWsClient } from './ws-client';

type EnabledParams = { scope?: string; directory?: string; name: string; enabled: boolean };

const recordingClient = () => {
  const requests: Array<{ method: string; params: EnabledParams }> = [];
  // SAFETY: mcpSetServerEnabled only calls `request`, so the proxy needs no other member.
  const client = new Proxy({} as PiWsClient, {
    get: (_target, property) => property === 'request'
      ? async (method: string, params: EnabledParams) => {
          requests.push({ method, params });
          return { directory: null, servers: [], projectTrusted: false };
        }
      : undefined,
  });
  return { client, requests };
};

describe('MCP server switch requests', () => {
  test('a project switch carries its directory with the explicit scope', async () => {
    const { client, requests } = recordingClient();

    await mcpSetServerEnabled(client, '/repo/alpha', 'docs', false, 'project');

    expect(requests[0]?.params).toEqual({
      scope: 'project',
      directory: '/repo/alpha',
      name: 'docs',
      enabled: false,
    });
  });

  test('a global switch omits the directory', async () => {
    const { client, requests } = recordingClient();

    await mcpSetServerEnabled(client, null, 'docs', true, 'global');

    expect(requests[0]?.params).toEqual({ scope: 'global', name: 'docs', enabled: true });
  });

  test('an old request keeps the directory inference', async () => {
    const { client, requests } = recordingClient();

    await mcpSetServerEnabled(client, '/repo/alpha', 'docs', false);

    expect(requests[0]?.params).toEqual({ directory: '/repo/alpha', name: 'docs', enabled: false });
  });
});
