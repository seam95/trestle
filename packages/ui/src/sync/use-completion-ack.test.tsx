import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import React, { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { Window } from "happy-dom"

import { piClient } from "@/lib/pi/client"
import {
  clearCompletionReceipt,
  noteCompletionReceipt,
  peekCompletionReceipt,
} from "./completion-receipts"
import { useCompletionAck } from "./use-completion-ack"

const originalAcknowledge = piClient.acknowledgeCompletion

let root: Root

const Harness = ({ sessionId, atEnd }: { sessionId: string; atEnd: boolean }) => {
  useCompletionAck(sessionId, atEnd)
  return null
}

beforeEach(() => {
  const window = new Window({ url: "http://localhost/" })
  Object.assign(globalThis, {
    window,
    document: window.document,
    HTMLElement: window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
  })
  Object.defineProperty(window.document, "visibilityState", { configurable: true, value: "visible" })
  Object.defineProperty(window.document, "hasFocus", { configurable: true, value: () => true })
  root = createRoot(document.createElement("div"))
  clearCompletionReceipt("session-1", "completion-1")
  piClient.acknowledgeCompletion = async () => undefined
})

afterEach(async () => {
  await act(async () => root.unmount())
  piClient.acknowledgeCompletion = originalAcknowledge
})

describe("completion acknowledgement", () => {
  test("stores only unread, non-cancelled completions", () => {
    noteCompletionReceipt("session-1", { completionId: "completion-1", outcome: "succeeded" }, true)
    expect(peekCompletionReceipt("session-1")?.completionId).toBe("completion-1")

    noteCompletionReceipt("session-1", { completionId: "completion-2", outcome: "cancelled" }, true)
    expect(peekCompletionReceipt("session-1")).toBeNull()

    noteCompletionReceipt("session-1", { completionId: "completion-3", outcome: "succeeded" }, false)
    expect(peekCompletionReceipt("session-1")).toBeNull()
  })

  test("acknowledges a completion only when the transcript end is visible", async () => {
    const acknowledged: string[] = []
    piClient.acknowledgeCompletion = async (_sessionId, completionId) => {
      acknowledged.push(completionId)
    }
    noteCompletionReceipt("session-1", { completionId: "completion-1", outcome: "succeeded" }, true)

    await act(async () => root.render(<Harness sessionId="session-1" atEnd={false} />))
    await act(async () => Promise.resolve())
    expect(acknowledged).toEqual([])

    noteCompletionReceipt("session-1", { completionId: "completion-1", outcome: "succeeded" }, true)
    await act(async () => root.render(<Harness sessionId="session-1" atEnd />))
    await act(async () => Promise.resolve())

    expect(acknowledged).toEqual(["completion-1"])
    expect(peekCompletionReceipt("session-1")).toBeNull()
  })

  test("keeps the receipt when the document is not focused", async () => {
    const acknowledged: string[] = []
    piClient.acknowledgeCompletion = async () => {
      acknowledged.push("called")
    }
    Object.defineProperty(document, "hasFocus", { configurable: true, value: () => false })
    noteCompletionReceipt("session-1", { completionId: "completion-1", outcome: "succeeded" }, true)

    await act(async () => root.render(<Harness sessionId="session-1" atEnd />))
    await act(async () => Promise.resolve())

    expect(acknowledged).toEqual([])
    expect(peekCompletionReceipt("session-1")?.completionId).toBe("completion-1")
  })
})
