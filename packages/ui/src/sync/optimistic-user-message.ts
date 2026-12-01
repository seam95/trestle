import type { StoreApi } from "zustand"

import type { DirectoryStore } from "./child-store"
import { getImperativeSessionMessageLoader } from "./session-message-loader"

export type OptimisticUserTarget = {
  store: StoreApi<DirectoryStore>
  directory: string
  sessionID: string
}

export const dropOldestOptimisticUserMessage = (target: OptimisticUserTarget): boolean => {
  const message = target.store.getState().message[target.sessionID]?.find((candidate) => (
    candidate.role === "user" && candidate.metadata?.optimistic === true
  ))
  if (!message) return false
  getImperativeSessionMessageLoader()?.optimisticRemove({
    directory: target.directory,
    sessionID: target.sessionID,
    messageID: message.id,
  })
  return true
}
