import { describe, expect, test } from "bun:test"
import { WS_METHODS, type SessionSummary, type WsParams } from "@pialo/contracts"

import type { PiWsClient } from "./ws-client"
import { forkPiSession } from "./client-ecosystem"
import { piClient } from "./client"

const summary: SessionSummary = {
  sessionId: "session-fork",
  directory: "/project",
  title: "Source (fork)",
  model: null,
  thinkingLevel: "off",
  isStreaming: false,
  messageCount: 2,
  updatedAt: 1,
  live: true,
  lastSettlement: null,
  queue: { steering: [], followUp: [], queueRevision: 0 },
}

const recordingClient = () => {
  const requests: Array<{ method: string; params: WsParams<typeof WS_METHODS.sessionFork> }> = []
  // SAFETY: forkPiSession only calls `request`; every case below sends one request.
  const client = new Proxy({} as PiWsClient, {
    get: (_target, property) => property === "request"
      ? async (method: string, params: WsParams<typeof WS_METHODS.sessionFork>) => {
          requests.push({ method, params })
          return { session: summary }
        }
      : undefined,
  })
  return { client, requests }
}

describe("forkPiSession", () => {
  test("passes the entry, directory and title to session.fork", async () => {
    const { client, requests } = recordingClient()

    await forkPiSession(client, "session-source", {
      entryId: "entry-answer",
      directory: "/project",
      title: "New direction",
    })

    expect(requests).toEqual([{
      method: WS_METHODS.sessionFork,
      params: { sessionId: "session-source", entryId: "entry-answer", directory: "/project", title: "New direction" },
    }])
  })

  test("omits a missing directory and title", async () => {
    const { client, requests } = recordingClient()

    await forkPiSession(client, "session-source", { entryId: "entry-answer" })

    expect(requests).toEqual([{
      method: WS_METHODS.sessionFork,
      params: { sessionId: "session-source", entryId: "entry-answer" },
    }])
  })
})

describe("piClient.forkSession", () => {
  test("refuses a directory without an entry id", async () => {
    await expect(piClient.forkSession("session-source", { directory: "/project" }))
      .rejects.toThrow("Forking needs a session entry.")
  })
})
