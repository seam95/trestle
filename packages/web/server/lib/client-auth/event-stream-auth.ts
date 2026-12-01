import type { RequestHandler } from '../shared/http-contracts.js';
import type { createUiAuth } from '../ui-auth/ui-auth.js';
import type { createRemoteClientAuthRuntime } from './remote-clients.js';

const streamPaths = new Set(['/notifications/stream', '/pialo/events', '/pialo/realtime-proxy/sse']);

export function clientStreamAuth(
  uiAuth: ReturnType<typeof createUiAuth>,
  clients: ReturnType<typeof createRemoteClientAuthRuntime>,
): RequestHandler {
  return (req, res, next) => {
    const presentsCredential = req.headers.authorization !== undefined || req.query?.pl_url_token !== undefined;
    if (req.method !== 'GET' || !streamPaths.has(req.path?.toLowerCase().replace(/\/$/, '')) || !presentsCredential) return uiAuth.requireAuth(req, res, next);
    const admit = async () => {
      const auth = await uiAuth.resolveAuthContext(req, res);
      if (res.destroyed) return;
      if (!auth) { res.status(401).json({ error: 'Client authentication required' }); return; }
      if (auth?.type === 'client' && auth.clientId && auth.token?.startsWith('client:')) {
        const attached = await clients.attachEventStream(auth.clientId, res);
        if (!attached && !res.destroyed) { res.status(401).json({ error: 'Client authentication required' }); return; }
      }
      if (!res.destroyed) next();
    };
    return uiAuth.requireAuth(req, res, (error) => {
      if (error) next(error);
      else void admit().catch(next);
    });
  };
}
