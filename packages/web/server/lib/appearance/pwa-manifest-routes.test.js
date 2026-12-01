import { describe, expect, it, vi } from 'vitest';
import { registerPwaManifestRoute } from './pwa-manifest-routes.js';

const createResponse = () => ({
  headers: new Map(),
  contentType: '',
  body: '',
  setHeader(name, value) {
    this.headers.set(name, value);
    return this;
  },
  type(value) {
    this.contentType = value;
    return this;
  },
  send(value) {
    this.body = value;
    return this;
  },
});

describe('PWA manifest route', () => {
  it('does not fall back to unrelated global session shortcuts for scoped manifests', async () => {
    const routes = new Map();
    const app = { get(route, handler) { routes.set(route, handler); } };

    registerPwaManifestRoute(app, {
      resolveProjectDirectory: async () => ({ directory: '/workspace/app' }),
      listRecentSessions: async () => [
        { sessionId: 'other-session', title: 'Other project', directory: '/workspace/other', updatedAt: 2 },
      ],
      readSettingsFromDiskMigrated: async () => ({}),
      normalizePwaAppName: (value, fallback) => typeof value === 'string' && value.trim() ? value.trim() : fallback,
      normalizePwaOrientation: (value, fallback) => typeof value === 'string' && value.trim() ? value.trim() : fallback,
      isRequestAuthorized: async () => true,
    });

    const handler = routes.get('/manifest.webmanifest');
    const res = createResponse();
    await handler({ query: {} }, res);

    const manifest = JSON.parse(res.body);
    expect(manifest.shortcuts).toEqual([
      {
        name: 'Appearance Settings',
        short_name: 'Settings',
        description: 'Open appearance settings',
        url: '/?settings=appearance',
        icons: [{ src: '/pwa-192.png', sizes: '192x192', type: 'image/png' }],
      },
    ]);
  });

  it('includes child session shortcuts for root-scoped manifests', async () => {
    const routes = new Map();
    const app = { get(route, handler) { routes.set(route, handler); } };

    registerPwaManifestRoute(app, {
      resolveProjectDirectory: async () => ({ directory: '/' }),
      listRecentSessions: async () => [
        { sessionId: 'root-child', title: 'Root child', directory: '/workspace/app', updatedAt: 2 },
      ],
      readSettingsFromDiskMigrated: async () => ({}),
      normalizePwaAppName: (value, fallback) => typeof value === 'string' && value.trim() ? value.trim() : fallback,
      normalizePwaOrientation: (value, fallback) => typeof value === 'string' && value.trim() ? value.trim() : fallback,
      isRequestAuthorized: async () => true,
    });

    const handler = routes.get('/manifest.webmanifest');
    const res = createResponse();
    await handler({ query: {} }, res);

    const manifest = JSON.parse(res.body);
    expect(manifest.shortcuts).toContainEqual({
      name: 'Root child',
      short_name: 'Root child',
      description: 'Open recent session',
      url: '/?session=root-child',
      icons: [{ src: '/pwa-192.png', sizes: '192x192', type: 'image/png' }],
    });
  });

  it('leaves session titles out for a caller without credentials and ignores its directory', async () => {
    const routes = new Map();
    const app = { get(route, handler) { routes.set(route, handler); } };
    const listRecentSessions = vi.fn(async () => [
      { sessionId: 'secret', title: 'Private', directory: '/workspace/app', updatedAt: 1 },
    ]);
    const resolveProjectDirectory = vi.fn(async () => ({ directory: '/workspace/app' }));

    registerPwaManifestRoute(app, {
      resolveProjectDirectory,
      listRecentSessions,
      readSettingsFromDiskMigrated: async () => ({}),
      normalizePwaAppName: (value, fallback) => typeof value === 'string' && value.trim() ? value.trim() : fallback,
      normalizePwaOrientation: (value, fallback) => typeof value === 'string' && value.trim() ? value.trim() : fallback,
      isRequestAuthorized: async () => false,
    });

    const handler = routes.get('/manifest.webmanifest');
    const res = createResponse();
    await handler({ query: { directory: '/etc' } }, res);

    const manifest = JSON.parse(res.body);
    expect(listRecentSessions).not.toHaveBeenCalled();
    expect(resolveProjectDirectory).not.toHaveBeenCalled();
    expect(manifest.shortcuts.map((shortcut) => shortcut.url)).toEqual(['/?settings=appearance']);
  });
});
