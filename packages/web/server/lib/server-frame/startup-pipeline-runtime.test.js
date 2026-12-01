import { describe, expect, it, vi } from 'vitest';

import { createStartupPipelineRuntime } from './startup-pipeline-runtime.js';

describe('startup pipeline runtime', () => {
  it('publishes the listening port before attaching the Pi WebSocket', async () => {
    const order = [];
    const broadcastUiEvent = vi.fn();
    const createTerminalRuntime = vi.fn(() => ({}));
    const runtime = createStartupPipelineRuntime({
      createTerminalRuntime,
      createDictationRuntime: () => ({}),
      createServerStartupRuntime: () => ({
        resolveBindHost: () => '127.0.0.1',
        startListeningAndMaybeTunnel: async () => {
          order.push('listen');
          return { activePort: 3901 };
        },
        attachProcessHandlers: vi.fn(),
      }),
    });

    await runtime.run({
      app: {},
      broadcastUiEvent,
      staticRoutesRuntime: { registerStaticRoutes: vi.fn() },
      apiOnly: false,
      tunnelRuntimeContext: {
        setActivePort: (port) => order.push(`port:${port}`),
      },
      process: {},
      crypto: {},
      server: {},
      attachSignals: false,
      attachPiWebSocket: () => order.push('pi-ws'),
    });

    expect(order).toEqual(['pi-ws', 'listen', 'port:3901']);
    expect(createTerminalRuntime).toHaveBeenCalledWith(expect.objectContaining({ broadcastUiEvent }));
  });
});
