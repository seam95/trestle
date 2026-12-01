import type { Message } from "@/lib/pi/model"
import type { DirectoryStore } from "./child-store"
import type { OptimisticItem } from "./optimistic"

type MessageWindow = { session: Message[] }

export const withoutHistoryOutsideWindow = (
  state: DirectoryStore,
  sessionID: string,
  page: MessageWindow,
  optimistic: ReadonlyMap<string, OptimisticItem>,
  preserved: ReadonlySet<string>,
  replacedIDs?: ReadonlySet<string>,
): DirectoryStore => {
  const messages = state.message[sessionID]
  if (!messages) return state
  const pageIDs = new Set(page.session.map((message) => message.id))
  const newestWindowTime = page.session.at(-1)?.time.created ?? Number.NEGATIVE_INFINITY
  const dropped: string[] = []
  const kept = messages.filter((message) => {
    if (pageIDs.has(message.id) || optimistic.has(message.id) || preserved.has(message.id)) return true
    if (replacedIDs ? !replacedIDs.has(message.id) : message.time.created > newestWindowTime) return true
    dropped.push(message.id)
    return false
  })
  if (dropped.length === 0) return state
  const part = { ...state.part }
  for (const messageID of dropped) delete part[messageID]
  return { ...state, message: { ...state.message, [sessionID]: kept }, part }
}

export const withoutEchoedOptimisticRecords = (
  state: DirectoryStore,
  sessionID: string,
  page: MessageWindow,
  optimistic: ReadonlyMap<string, OptimisticItem>,
): DirectoryStore => {
  const messages = state.message[sessionID]
  if (!messages || optimistic.size === 0) return state
  const pageIDs = new Set(page.session.map((message) => message.id))
  const kept = messages.filter((message) => (
    !pageIDs.has(message.id) || optimistic.get(message.id)?.message !== message
  ))
  return kept.length === messages.length ? state : { ...state, message: { ...state.message, [sessionID]: kept } }
}
