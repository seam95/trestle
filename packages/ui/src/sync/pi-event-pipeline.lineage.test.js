import { expect, test } from 'bun:test'
import { PROTOCOL_VERSION } from '@pialo/contracts'
import { PiClient } from '@/lib/pi/client'
import { configureRuntimeUrlResolver, getRuntimeUrlResolver, setRuntimeUrlResolver } from '@/lib/runtime-url'
import { createPiEventPipeline } from './pi-event-pipeline'

test('pi-event-pipeline clears parentID and kind when session.lineageChanged carries lineage=null', async () => {
  const resolver = getRuntimeUrlResolver()
  const sockets = []
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request, server) {
      return server.upgrade(request) ? undefined : new Response(null, { status: 404 })
    },
    websocket: {
      open(ws) {
        sockets.push(ws)
        ws.send(JSON.stringify({ channel: 'server.welcome', data: {
          protocolVersion: PROTOCOL_VERSION, hostInstanceId: 'host-lineage', hostPlatform: 'linux', appVersion: 'test',
        } }))
      },
      message(ws, frame) {
        const request = JSON.parse(String(frame))
        if (request.method === 'session.stateList') {
          ws.send(JSON.stringify({ id: request.id, ok: true, result: { records: [], serverTime: Date.now() } }))
          return
        }
        if (request.method !== 'session.resources') return
        ws.send(JSON.stringify({ id: request.id, ok: true, result: {
          sessionId: request.params.sessionId, subagents: [], backgroundCommands: [],
        } }))
      },
    },
  })
  configureRuntimeUrlResolver({ apiBaseUrl: server.url.origin })
  const client = new PiClient()
  const events = []
  const pipeline = createPiEventPipeline({ client, onEvents: (_directory, batch) => events.push(...batch) })
  const waitFor = async (condition) => {
    const deadline = Date.now() + 2000
    while (!condition() && Date.now() < deadline) await Bun.sleep(10)
    expect(condition()).toBe(true)
  }
  try {
    await waitFor(() => sockets.length > 0)
    for (const socket of sockets) {
      socket.send(JSON.stringify({
        channel: 'session.lineageChanged',
        data: { sessionId: 'ses_child', directory: '/repo', lineage: null },
      }))
    }
    await waitFor(() => events.some((event) => (
      event.type === 'session.patched'
      && event.properties.sessionID === 'ses_child'
      && event.properties.patch.parentID === null
      && event.properties.patch.kind === null
      && event.properties.patch.wakeParentWhenDone === null
    )))
  } finally {
    pipeline.cleanup()
    client.connect().close()
    setRuntimeUrlResolver(resolver)
    await server.stop(true)
  }
})
