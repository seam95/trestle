import { randomUUID } from 'node:crypto';

import type { createNotificationEmitterRuntime } from '../notifications/emitter-runtime.js';
import type { Application, Response } from '../shared/http-contracts.js';

export interface PialoEventClient extends Response {
  pialoBrowserCapable?: boolean;
  pialoConnectionId?: string;
}

export interface PialoEventsRouteDependencies {
  getPialoEventClients: () => Set<PialoEventClient>;
  writeSseEvent: ReturnType<typeof createNotificationEmitterRuntime>['writeSseEvent'];
}

export function registerPialoEventsRoutes(
  app: Application,
  dependencies: PialoEventsRouteDependencies,
): void {
  app.get('/api/pialo/events', (req, res) => {
    if (res.destroyed || res.writableEnded) return;
    const client: PialoEventClient = res;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');

    client.pialoBrowserCapable = req.query?.browser === '1';
    client.pialoConnectionId = randomUUID();

    const clients = dependencies.getPialoEventClients();
    const cleanup = () => {
      clearInterval(heartbeat);
      clients.delete(client);
    };
    const heartbeat = setInterval(() => {
      try {
        dependencies.writeSseEvent(client, {
          type: 'pialo:heartbeat',
          properties: { timestamp: Date.now() },
        });
      } catch {
        cleanup();
      }
    }, 25_000);
    res.on('close', cleanup);
    res.on('error', cleanup);

    try {
      clients.add(client);
      res.flushHeaders?.();
      dependencies.writeSseEvent(client, {
        type: 'pialo:event-stream-ready',
        properties: {
          connectedAt: Date.now(),
          connectionId: client.pialoConnectionId,
        },
      });
    } catch {
      cleanup();
    }
  });
}
