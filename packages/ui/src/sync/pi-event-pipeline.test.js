import { expect, test } from 'bun:test'
import { PROTOCOL_VERSION } from '@pialo/contracts'
import { PiClient } from '@/lib/pi/client'
import { getRuntimeUrlResolver, configureRuntimeUrlResolver, setRuntimeUrlResolver } from '@/lib/runtime-url'
import { createPiEventPipeline } from './pi-event-pipeline'
import { notePiToolStart, usePiEcosystemStore } from './pi-ecosystem-actions'
import { resetGlobalBlockingRequests, useGlobalBlockingRequestsStore } from './global-blocking-requests'
import { resetBackgroundShells, useBackgroundShellsStore } from './background-shells'

test('the real Pi connection hydrates state on welcome and after a forced reconnect', async () => {
  const resolver = getRuntimeUrlResolver()
  let stateReads = 0
  let socket = null
  const hostNow = Date.now() + 60_000
  const running = {
    sessionId: 'ses_running', directory: '/repo', lastActivityAt: hostNow - 2_000, turnStartedAt: hostNow - 8_000,
    state: {
      execution: 'running', runId: 'run-2', needsInput: null, queuedCount: 0, backgroundWork: false,
      completion: null, completionUnread: false,
    },
  }
  const settled = {
    sessionId: 'ses_1', directory: '/repo', lastActivityAt: 1,
    state: {
      execution: 'idle', runId: 'run-1', needsInput: null, queuedCount: 0, backgroundWork: false,
      completion: { completionId: 'completion:run-1', outcome: 'succeeded' }, completionUnread: true,
    },
  }
  const held = {
    ...settled, sessionId: 'ses_held', lastActivityAt: hostNow - 2_000, turnStartedAt: hostNow - 8_000,
    state: { ...settled.state, backgroundWork: true },
  }
  const waiting = {
    ...settled, sessionId: 'ses_waiting', lastActivityAt: hostNow - 1_000,
    state: {
      ...settled.state,
      execution: 'running',
      completion: null,
      completionUnread: false,
      needsInput: { interactionId: 'tool:call-waiting', kind: 'tool-response', toolCallId: 'call-waiting' },
    },
  }
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request, server) {
      return server.upgrade(request) ? undefined : new Response(null, { status: 404 })
    },
    websocket: {
      open(ws) {
        socket = ws
        ws.send(JSON.stringify({ channel: 'server.welcome', data: {
          protocolVersion: PROTOCOL_VERSION, hostInstanceId: 'host-1', hostPlatform: 'linux', appVersion: 'test',
        } }))
      },
      message(ws, frame) {
        const request = JSON.parse(String(frame))
        if (request.method === 'session.resources') {
          ws.send(JSON.stringify({ id: request.id, ok: true, result: {
            sessionId: request.params.sessionId, subagents: [], backgroundCommands: [],
          } }))
          return
        }
        if (request.method !== 'session.stateList') return
        stateReads += 1
        ws.send(JSON.stringify({ id: request.id, ok: true, result: { records: [settled, running, held, waiting], serverTime: hostNow } }))
      },
    },
  })
  configureRuntimeUrlResolver({ apiBaseUrl: server.url.origin })
  const client = new PiClient()
  const events = []
  const pipeline = createPiEventPipeline({ client, onEvents: (_directory, batch) => events.push(...batch) })
  const waitForRead = async (count) => {
    const deadline = Date.now() + 1000
    while (stateReads < count && Date.now() < deadline) await Bun.sleep(10)
    expect(stateReads).toBe(count)
  }
  const waitFor = async (condition) => {
    const deadline = Date.now() + 1000
    while (!condition() && Date.now() < deadline) await Bun.sleep(10)
    expect(condition()).toBe(true)
  }
  const receiptPatch = (unread) => ({
    type: 'session.patched',
    properties: { sessionID: 'ses_1', patch: { completion: { completionId: 'completion:run-1', outcome: 'succeeded', unread } } },
  })
  try {
    await waitForRead(1)
    await waitFor(() => useGlobalBlockingRequestsStore.getState().bySession.get('ses_waiting')?.questions.length === 1)
    expect(useGlobalBlockingRequestsStore.getState().bySession.get('ses_waiting')?.questions).toEqual([
      { id: 'call-waiting', sessionID: 'ses_waiting', title: '' },
    ])
    // The receipt the list projects also arrives through hydration, so a loaded list and the live channel agree.
    await waitFor(() => events.some((event) => JSON.stringify(event) === JSON.stringify(receiptPatch(true))))
    expect(events).toContainEqual({ type: 'session.idle', properties: { sessionID: 'ses_1', outcome: 'succeeded' } })

    socket.send(JSON.stringify({ channel: 'session.state', data: { ...settled, state: { ...settled.state, completionUnread: false } } }))
    await waitFor(() => events.some((event) => JSON.stringify(event) === JSON.stringify(receiptPatch(false))))

    socket.send(JSON.stringify({ channel: 'session.metadataChanged', data: { sessionId: 'ses_1', directory: '/repo', metadata: { pinned: true } } }))
    await waitFor(() => events.some((event) => event.type === 'session.patched' && event.properties.sessionID === 'ses_1' && event.properties.patch.metadata?.pinned === true))

    const busyStart = (id) => events.findLast((event) => (
      event.type === 'session.status' && event.properties.sessionID === id && event.properties.status.type === 'busy'
    ))?.properties.turnStart
    const liveId = 'ses_live'
    socket.send(JSON.stringify({ channel: 'session.state', data: { ...running, sessionId: liveId } }))
    await waitFor(() => Boolean(busyStart(liveId)))
    expect(busyStart(liveId).source).toBe('host')
    expect(Date.now() - busyStart(liveId).at).toBeGreaterThanOrEqual(6_000)
    expect(Date.now() - busyStart(liveId).at).toBeLessThan(7_000)

    events.length = 0
    notePiToolStart('ses_waiting', 'call-waiting', 'ask_user_question', { questions: [{ question: 'Keep going?' }] })
    expect(usePiEcosystemStore.getState().questions.size).toBe(1)
    waiting.state.needsInput = null
    pipeline.reconnect()
    await waitForRead(2)
    await waitFor(() => usePiEcosystemStore.getState().questions.size === 0)
    expect(useGlobalBlockingRequestsStore.getState().bySession.get('ses_waiting')?.questions.length ?? 0).toBe(0)
    await waitFor(() => Boolean(busyStart(running.sessionId)))
    expect(busyStart(running.sessionId).source).toBe('host')
    expect(Date.now() - busyStart(running.sessionId).at).toBeGreaterThanOrEqual(8_000)
    expect(Date.now() - busyStart(running.sessionId).at).toBeLessThan(9_000)
    expect(events).toContainEqual({ type: 'catalog.updated', properties: { kind: 'provider' } })

    events.length = 0
    socket.send(JSON.stringify({ channel: 'pi.event', data: { sessionId: running.sessionId, event: { type: 'agent_settled', terminal: null } } }))
    socket.send(JSON.stringify({ channel: 'session.state', data: { ...running, state: { ...running.state, runId: 'run-3' } } }))
    await waitFor(() => events.some((event) => event.type === 'session.idle' && event.properties.sessionID === running.sessionId) && Boolean(busyStart(running.sessionId)))
    const statuses = events.filter((event) => event.type === 'session.status' && event.properties.sessionID === running.sessionId)
    expect(statuses.map((event) => event.properties.status.type)).toEqual(['idle', 'busy'])
    expect(statuses.at(-1).properties.turnStart?.source).toBe('host')

    const snapshot = await client.getHostSessionStatusSnapshot()
    expect(snapshot.sessions[held.sessionId]).toMatchObject({ status: 'idle', turnStartedAt: hostNow - 8_000 })

    socket.send(JSON.stringify({ channel: 'session.state', data: {
      ...waiting, state: { ...waiting.state, needsInput: null },
    } }))
    await waitFor(() => (useGlobalBlockingRequestsStore.getState().bySession.get('ses_waiting')?.questions.length ?? 0) === 0)

    socket.send(JSON.stringify({ channel: 'session.state', data: {
      ...waiting,
      state: {
        ...waiting.state,
        needsInput: { interactionId: 'tool:call-live', kind: 'tool-response', toolCallId: 'call-live' },
      },
    } }))
    await waitFor(() => useGlobalBlockingRequestsStore.getState().bySession.get('ses_waiting')?.questions[0]?.id === 'call-live')
    expect(useGlobalBlockingRequestsStore.getState().bySession.get('ses_waiting')?.questions).toEqual([
      { id: 'call-live', sessionID: 'ses_waiting', title: '' },
    ])
  } finally {
    pipeline.cleanup()
    resetGlobalBlockingRequests()
    resetBackgroundShells()
    client.connect().close()
    setRuntimeUrlResolver(resolver)
    await server.stop(true)
  }
})

test('a welcome restores a silent background command and a new host clears it', async () => {
  resetBackgroundShells()
  const resolver = getRuntimeUrlResolver()
  let socket = null
  let host = 'host-a'
  const quiet = {
    sessionId: 'ses_quiet', directory: '/repo', lastActivityAt: 1,
    state: {
      execution: 'idle', runId: null, needsInput: null, completion: null,
      completionUnread: false, queuedCount: 0, backgroundWork: true,
    },
  }
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request, server) {
      return server.upgrade(request) ? undefined : new Response(null, { status: 404 })
    },
    websocket: {
      open(ws) {
        socket = ws
        ws.send(JSON.stringify({ channel: 'server.welcome', data: {
          protocolVersion: PROTOCOL_VERSION, hostInstanceId: host, hostPlatform: 'linux', appVersion: 'test',
        } }))
      },
      message(ws, frame) {
        const request = JSON.parse(String(frame))
        if (request.method === 'session.stateList') {
          const records = host === 'host-a'
            ? [quiet]
            : [{ ...quiet, state: { ...quiet.state, backgroundWork: false } }]
          ws.send(JSON.stringify({ id: request.id, ok: true, result: { records, serverTime: Date.now() } }))
          return
        }
        if (request.method !== 'session.resources') return
        const backgroundCommands = host === 'host-a'
          ? [{ id: 'bg_quiet', command: 'sleep 60', status: 'running', startedAt: 1, truncated: false, directory: '/repo' }]
          : []
        ws.send(JSON.stringify({ id: request.id, ok: true, result: {
          sessionId: request.params.sessionId, subagents: [], backgroundCommands,
        } }))
      },
    },
  })
  configureRuntimeUrlResolver({ apiBaseUrl: server.url.origin })
  const client = new PiClient()
  const pipeline = createPiEventPipeline({ client, onEvents: () => {} })
  const waitFor = async (condition) => {
    const deadline = Date.now() + 2000
    while (!condition() && Date.now() < deadline) await Bun.sleep(10)
    expect(condition()).toBe(true)
  }
  try {
    await waitFor(() => useBackgroundShellsStore.getState().byId.has('bg_quiet'))
    host = 'host-b'
    pipeline.reconnect()
    await waitFor(() => !useBackgroundShellsStore.getState().byId.has('bg_quiet'))
  } finally {
    pipeline.cleanup()
    client.connect().close()
    resetBackgroundShells()
    setRuntimeUrlResolver(resolver)
    await server.stop(true)
  }
})
