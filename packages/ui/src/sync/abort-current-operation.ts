import type { SessionQueueContent } from "@pialo/contracts"
import type { StoreApi } from "zustand"

import { piClient } from "@/lib/pi/client"
import { createMessageQueueTarget, restoreAbortedQueueToStore } from "@/stores/messageQueueStore"

import type { DirectoryStore } from "./child-store"
import { dropOldestOptimisticUserMessage, type OptimisticUserTarget } from "./optimistic-user-message"

export interface AbortDependencies {
  sessionStoreOf(sessionId: string): { store: StoreApi<DirectoryStore>; directory?: string }
  abortSession(sessionId: string, directory?: string | null): Promise<SessionQueueContent | undefined>
  restoreQueue(sessionId: string, directory: string | undefined, content: SessionQueueContent): { directory: string } | null
  dropOldestOptimisticUser(target: OptimisticUserTarget): boolean
}

export async function abortCurrentOperation(
  sessionId: string,
  dependencies: AbortDependencies,
): Promise<SessionQueueContent | null> {
  const { store, directory } = dependencies.sessionStoreOf(sessionId)
  try {
    const restoredQueue = await dependencies.abortSession(sessionId, directory)
    if (!restoredQueue) return null
    const restoredTo = dependencies.restoreQueue(sessionId, directory, restoredQueue)
    if (restoredTo) {
      const restoredRows = restoredQueue.steering.length + restoredQueue.followUp.length
      for (let index = 0; index < restoredRows; index += 1) {
        if (!dependencies.dropOldestOptimisticUser({ store, directory: restoredTo.directory, sessionID: sessionId })) break
      }
    }
    return restoredQueue
  } catch (error) {
    console.error("[abort-current-operation] abort failed", error)
    return null
  }
}

export const hostAbortDependencies = (
  sessionStoreOf: AbortDependencies["sessionStoreOf"],
): AbortDependencies => ({
  sessionStoreOf,
  abortSession: (sessionId, directory) => piClient.abortSession(sessionId, directory),
  restoreQueue: (sessionId, directory, content) => {
    const target = createMessageQueueTarget(sessionId, directory)
    if (target) restoreAbortedQueueToStore(target, content)
    return target
  },
  dropOldestOptimisticUser: dropOldestOptimisticUserMessage,
})
