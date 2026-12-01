import { afterEach, beforeEach, expect, test } from "bun:test"
import type { Message, Part } from "@/lib/pi/model"
import type { TranscriptMessage } from "@pialo/contracts"
import { projectPiTranscript } from "@/lib/pi/projection"
import { toolContentShellChars } from "@/lib/chat/toolContentShells"
import { piClient } from "@/lib/pi/client"
import { completeToolContent } from "./tool-content-completion"
import { ChildStoreManager } from "./child-store"
import { setSyncRefs } from "./sync-refs"
import { getRuntimeKey, switchRuntimeEndpoint } from "@/lib/runtime-switch"

const directory = "/repo/app"
const sessionID = "ses_child"
const parentID = "ses_parent"
const messageID = "pi:ses_child:1000:assistant"
const target = { directory, sessionID }

const wire = (shell: boolean, entryId = messageID): TranscriptMessage => ({
  entryId,
  role: "assistant",
  timestamp: 1000,
  provider: "test-provider",
  model: "test-model",
  stopReason: "stop",
  usage: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 },
  content: [{
    type: "toolCall",
    id: "call_1",
    name: "bash",
    arguments: { command: "ls" },
  }],
} as unknown as TranscriptMessage)

const recordOf = (messages: TranscriptMessage[], sessionId = sessionID): { info: Message; parts: Part[] } => {
  const record = projectPiTranscript(messages, sessionId)[0]
  if (!record) throw new Error("missing projection")
  return record
}

const childRecord = () => {
  const record = recordOf([wire(true)])
  record.parts = record.parts.map((part) => (
    part.type === "tool"
      ? {
          ...part,
          state: {
            status: "completed" as const,
            input: { command: "ls" },
            output: "",
            metadata: { pialoContentShell: { chars: 19 } },
            time: { start: 1000, end: 1001 },
          },
        }
      : part
  ))
  return record
}

let stores: ChildStoreManager
let originalToolContent: typeof piClient.getToolContentMessage
let originalSessionMessage: typeof piClient.getSessionMessage
let toolContentCalls = 0

beforeEach(() => {
  stores = new ChildStoreManager()
  setSyncRefs(piClient.getSdkClient(), stores, directory)
  const record = childRecord()
  stores.ensureChild(directory, { bootstrap: false }).setState({
    message: { [sessionID]: [record.info] },
    part: { [messageID]: record.parts },
  })
  toolContentCalls = 0
  originalToolContent = piClient.getToolContentMessage
  originalSessionMessage = piClient.getSessionMessage
  piClient.getToolContentMessage = async () => {
    toolContentCalls += 1
    const parent = recordOf([wire(false)], sessionID)
    parent.parts = parent.parts.map((part) => (
      part.type === "tool"
        ? { ...part, state: { status: "completed" as const, input: { command: "ls" }, output: "parent-owned output", time: { start: 1000, end: 1001 } } }
        : part
    ))
    return parent
  }
  piClient.getSessionMessage = async () => {
    throw new Error("strict reads are not part of this path")
  }
})

afterEach(() => {
  piClient.getToolContentMessage = originalToolContent
  piClient.getSessionMessage = originalSessionMessage
  stores.disposeAll()
})

test("completes the child's existing shell through the parent and shares the request", async () => {
  const first = completeToolContent(target, messageID)
  expect(completeToolContent(target, messageID)).toBe(first)
  await first
  const state = stores.getChild(directory)!.getState()
  expect(state.message[sessionID][0].sessionID).toBe(sessionID)
  expect(state.message[parentID]).toBeUndefined()
  expect(state.part[messageID].every((part) => part.sessionID === sessionID)).toBe(true)
  expect(state.part[messageID].every((part) => toolContentShellChars(part) === null)).toBe(true)
  expect(toolContentCalls).toBe(1)
  await completeToolContent(target, messageID)
  expect(toolContentCalls).toBe(1)
})

test("does not request a message outside the displayed transcript", async () => {
  stores.getChild(directory)!.setState({ message: {} })
  await completeToolContent(target, messageID)
  expect(toolContentCalls).toBe(0)
})

test("a removed message is not resurrected by the ancestor result", async () => {
  const pending = completeToolContent(target, messageID)
  stores.getChild(directory)!.setState({ message: {}, part: {} })
  await pending
  expect(stores.getChild(directory)!.getState().message).toEqual({})
  expect(stores.getChild(directory)!.getState().part).toEqual({})
})

test("a runtime switch leaves the child's shell untouched", async () => {
  let resolve!: (value: { info: Message; parts: Part[] }) => void
  const pendingResult = new Promise<{ info: Message; parts: Part[] }>((done) => { resolve = done })
  piClient.getToolContentMessage = async () => {
    toolContentCalls += 1
    return pendingResult
  }
  const completion = completeToolContent(target, messageID)
  switchRuntimeEndpoint({ apiBaseUrl: "https://other.test", runtimeKey: `other-${getRuntimeKey()}` })
  const parent = recordOf([wire(false)], sessionID)
  parent.parts = parent.parts.map((part) => (
    part.type === "tool"
      ? { ...part, state: { status: "completed" as const, input: { command: "ls" }, output: "parent-owned output", time: { start: 1000, end: 1001 } } }
      : part
  ))
  resolve(parent)
  await completion
  expect(toolContentCalls).toBe(1)
  expect(stores.getChild(directory)!.getState().part[messageID].some((part) => toolContentShellChars(part) !== null)).toBe(true)
})

test("completes into the store the row renders from, not the session's directory", async () => {
  const storeDirectory = "/repo/chat"
  const chat = stores.ensureChild(storeDirectory, { bootstrap: false })
  const seeded = stores.getChild(directory)!.getState()
  chat.setState({ message: seeded.message, part: seeded.part })

  await completeToolContent({ directory, storeDirectory, sessionID }, messageID)

  const state = chat.getState()
  expect(state.part[messageID].every((part) => toolContentShellChars(part) === null)).toBe(true)
  expect(stores.getChild(directory)!.getState().part[messageID].some((part) => toolContentShellChars(part) !== null)).toBe(true)
})
