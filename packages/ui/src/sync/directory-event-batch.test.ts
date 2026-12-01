import { expect, test } from "bun:test"

import type { Message } from "@/lib/pi/model"

import { ChildStoreManager } from "./child-store"
import { confirmOptimisticUserMessage } from "./directory-event-batch"
import { SessionMessageLoader, setImperativeSessionMessageLoader } from "./session-message-loader"

test("removes the optimistic user message once the server copy arrives", () => {
  const directory = "/optimistic-repo"
  const sessionID = "session-optimistic"
  const childStores = new ChildStoreManager()
  const loader = new SessionMessageLoader(childStores, {
    sdk: { getSessionMessages: async () => ({ items: [], cursor: {} }) },
    runtimeKey: "runtime-a",
  })
  setImperativeSessionMessageLoader(loader)
  try {
    const store = childStores.ensureChild(directory, { bootstrap: false })
    const optimistic: Message = {
      id: "msg_optimistic",
      sessionID,
      role: "user",
      time: { created: 1 },
      metadata: { optimistic: true },
    }
    const server: Message = {
      id: "pi:session-optimistic:1:user",
      sessionID,
      role: "user",
      time: { created: 1 },
    }
    loader.optimisticAdd({ directory, sessionID, message: optimistic, parts: [] })
    store.setState({ message: { [sessionID]: [server, optimistic] } })

    confirmOptimisticUserMessage({ store, directory, sessionID })

    expect(store.getState().message[sessionID]).toEqual([server])
  } finally {
    setImperativeSessionMessageLoader(null)
    loader.dispose()
    childStores.disposeAll()
  }
})
