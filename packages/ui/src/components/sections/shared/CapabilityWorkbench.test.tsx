import { describe, expect, test } from 'bun:test';

describe('matchesCapabilityQuery', () => {
  test('matches any non-empty field case-insensitively and treats an empty query as a match', async () => {
    const { matchesCapabilityQuery } = await import('./capabilityQuery');
    expect(matchesCapabilityQuery('', 'anything')).toBe(true);
    expect(matchesCapabilityQuery('  ', 'anything')).toBe(true);
    expect(matchesCapabilityQuery('DOCS', 'Docs server', '/home/me/.pi/mcp.json')).toBe(true);
    expect(matchesCapabilityQuery('mcp.json', 'Docs server', '/home/me/.pi/mcp.json')).toBe(true);
    expect(matchesCapabilityQuery('missing', 'Docs server', undefined, null)).toBe(false);
  });
});
