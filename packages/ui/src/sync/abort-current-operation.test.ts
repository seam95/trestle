import { afterEach, afterAll, expect, test } from "bun:test"

import type { SessionQueueContent } from "@pialo/contracts"

import type { UserMessage } from "@/lib/pi/model"

import { abortCurrentOperation, type AbortDependencies } from "./abort-current-operation"
import { ChildStoreManager } from "./child-store"
import { dropOldestOptimisticUserMessage } from "./optimistic-user-message"
import { SessionMessageLoader, setImperativeSessionMessageLoader } from "./session-message-loader"

const directory = "/steer-repo"
const sessionId = "session-steered"

const childStores = new ChildStoreManager()
const loader = new SessionMessageLoader(childStores, {
  sdk: { getSessionMessages: async () => ({ items: [], cursor: {} }) },
  runtimeKey: "runtime-a",
})
setImperativeSessionMessageLoader(loader)
const store = childStores.ensureChild(directory, { bootstrap: false })
// The rows the host hands back before the run stops.
let restoredFromHost: SessionQueueContent | undefined = undefined
let restoredToQueue: SessionQueueContent | null = null

const transcript = () => store.getState().message[sessionId] ?? []

const userMessage = (id: string, optimistic = false): UserMessage => {
  const message: UserMessage = { id, sessionID: sessionId, role: "user", time: { created: 1 } }
  if (optimistic) message.metadata = { optimistic: true }
  return message
}

const fakeDependencies: AbortDependencies = {
  sessionStoreOf: () => ({ store, directory }),
  abortSession: async () => restoredFromHost,
  restoreQueue: (_id, _directory, content) => {
    restoredToQueue = content
    return { directory }
  },
  dropOldestOptimisticUser: dropOldestOptimisticUserMessage,
}

const showTranscript = (messages: UserMessage[]) => store.setState({ message: { [sessionId]: messages } })

afterEach(() => {
  restoredFromHost = undefined
  restoredToQueue = null
})

afterAll(() => {
  setImperativeSessionMessageLoader(null)
  loader.dispose()
  childStores.disposeAll()
})

// A steer shows in the transcript as an optimistic user message until the host delivers it.
// Stop hands the undelivered steer back as a queue row, so leaving the optimistic copy in the
// transcript showed one message twice: a ghost in the transcript and the row the user resends.
// A prompt the host parked while a plugin switch held inputs lands in the follow-up lane the same way.
test("drops one optimistic user message per restored row, oldest first", async () => {
  showTranscript([userMessage("pi:1:user"), userMessage("msg_steer_a", true), userMessage("msg_steer_b", true)])
  restoredFromHost = { steering: [{ text: "steer a" }], followUp: [{ text: "parked prompt" }] }

  const restored = await abortCurrentOperation(sessionId, fakeDependencies)

  expect(restored).toEqual(restoredFromHost)
  expect(restoredToQueue).toEqual(restoredFromHost)
  expect(transcript().map((message) => message.id)).toEqual(["pi:1:user"])
})

test("stops dropping once the transcript has no optimistic copy left", async () => {
  // Queue rows added locally never had a copy, so a stop restores more rows than copies exist.
  showTranscript([userMessage("pi:1:user"), userMessage("msg_steer_a", true)])
  restoredFromHost = { steering: [], followUp: [{ text: "queued a" }, { text: "queued b" }] }

  await abortCurrentOperation(sessionId, fakeDependencies)

  expect(restoredToQueue).toEqual(restoredFromHost)
  expect(transcript().map((message) => message.id)).toEqual(["pi:1:user"])
})

test("leaves the transcript alone when the host restored nothing", async () => {
  showTranscript([userMessage("pi:1:user"), userMessage("msg_steer_a", true)])
  restoredFromHost = { steering: [], followUp: [] }

  await abortCurrentOperation(sessionId, fakeDependencies)

  expect(transcript().map((message) => message.id)).toEqual(["pi:1:user", "msg_steer_a"])
})

test("restores nothing and drops nothing when the host answered with no queue", async () => {
  showTranscript([userMessage("msg_steer_a", true)])

  expect(await abortCurrentOperation(sessionId, fakeDependencies)).toBeNull()
  expect(restoredToQueue).toBeNull()
  expect(transcript().map((message) => message.id)).toEqual(["msg_steer_a"])
})
