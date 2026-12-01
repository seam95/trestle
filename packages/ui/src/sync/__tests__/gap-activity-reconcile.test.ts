import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import type { SyncEvent } from "@/lib/pi/events"
import type { Session, SessionStatus } from "@/lib/pi/model"
import { piClient } from "@/lib/pi/client"
import { ChildStoreManager } from "../child-store"
import { reconcileActivityAfterGap } from "../sync-context"
import { applyGlobalSessionStatusEvent, replaceGlobalSessionStatusById, useGlobalSessionStatusStore } from "../global-session-status"
import { useGlobalSessionsStore } from "@/stores/useGlobalSessionsStore"

// Only the directory being worked in has a store; every other project's rows
// read the cross-directory status index. A turn that ends while the stream is
// down sends its idle once, so after the gap that index has to be re-read.

const session = (id: string, directory: string): Session => ({
  id, directory, projectID: "project", title: id,
  time: { created: 1, updated: 1 }, cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
})

const busy = (sessionID: string): SyncEvent => ({ type: "session.status", properties: { sessionID, status: { type: "busy" } } })
const idle = (sessionID: string): SyncEvent => ({ type: "session.status", properties: { sessionID, status: { type: "idle" } } })

const originalActiveStatuses = piClient.getActiveSessionStatuses
const running = (): string[] => [...useGlobalSessionStatusStore.getState().activeSessionIds].sort()

describe("activity after a stream gap", () => {
  let childStores: ChildStoreManager
  let answer: () => Promise<Record<string, SessionStatus> | null>

  beforeEach(() => {
    childStores = new ChildStoreManager()
    useGlobalSessionsStore.getState().applySnapshot([
      session("ses_ended", "/far"),
      session("ses_still", "/far"),
      session("ses_started", "/other"),
    ], [], "ready")
    replaceGlobalSessionStatusById(new Map())
    applyGlobalSessionStatusEvent("/far", busy("ses_ended"))
    applyGlobalSessionStatusEvent("/far", busy("ses_still"))
    answer = async () => ({ ses_still: { type: "busy" }, ses_started: { type: "busy" } })
    piClient.getActiveSessionStatuses = () => answer()
  })

  afterEach(() => {
    piClient.getActiveSessionStatuses = originalActiveStatuses
    childStores.disposeAll()
    useGlobalSessionsStore.getState().resetForRuntimeSwitch()
    replaceGlobalSessionStatusById(new Map())
  })

  test("settles turns that ended and raises turns that began in unopened directories", async () => {
    await reconcileActivityAfterGap(childStores)

    expect(running()).toEqual(["ses_started", "ses_still"])
    expect(useGlobalSessionStatusStore.getState().statusById.get("ses_started")?.directory).toBe("/other")
  })

  test("a status written while the list is read is newer than its answer", async () => {
    let release: () => void = () => undefined
    const read = new Promise<void>((resolve) => { release = resolve })
    answer = async () => {
      await read
      return { ses_ended: { type: "busy" } }
    }

    const reconcile = reconcileActivityAfterGap(childStores)
    // ses_ended finished and ses_still started its next step after the host answered.
    applyGlobalSessionStatusEvent("/far", idle("ses_ended"))
    applyGlobalSessionStatusEvent("/far", busy("ses_still"))
    release()
    await reconcile

    expect(running()).toEqual(["ses_still"])
  })

  test("a failed read changes nothing", async () => {
    answer = async () => null
    await reconcileActivityAfterGap(childStores)
    expect(running()).toEqual(["ses_ended", "ses_still"])
  })
})
