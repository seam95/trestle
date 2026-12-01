import { Binary } from "./binary"
import type { Session } from "@/lib/pi/model"
import { piClient } from "@/lib/pi/client"
import { getRuntimeKey } from "@/lib/runtime-switch"
import { withoutSourceOwnedLinks } from "@/lib/sessionForkInheritance"
import {
  dirStoreForSession,
  isStaleRuntime,
  patchSessionMetadata,
  refetchSessionMessages,
  resolveSessionOwnedDirectory,
  type DirectoryStoreApi,
} from "./session-actions"
import { useSessionUIStore } from "./session-ui-store"
import {
  forkAtTranscriptCut,
  isCompletedAssistantReply,
} from "./transcript-cut"

function openForkedSession(store: DirectoryStoreApi, forkedSession: Session, directory: string | null | undefined) {
  const sessions = [...store.getState().session]
  const searchResult = Binary.search(sessions, forkedSession.id, (s) => s.id)
  if (!searchResult.found) {
    sessions.splice(searchResult.index, 0, forkedSession)
    store.setState({ session: sessions })
  }
  useSessionUIStore.getState().setCurrentSession(forkedSession.id, directory)
}

async function inheritForkState(sourceSessionId: string, forkedSession: Session, directory: string | null | undefined, expectedRuntimeKey: string) {
  if (forkedSession.metadata && withoutSourceOwnedLinks(forkedSession.metadata) !== forkedSession.metadata) {
    await patchSessionMetadata(forkedSession.id, directory, withoutSourceOwnedLinks, expectedRuntimeKey)
      .catch((error) => console.warn('[fork] failed to update the fork metadata', error))
  }
}

async function forkEntryIdForMessage(
  store: DirectoryStoreApi,
  sessionId: string,
  messageId: string,
): Promise<string> {
  const findMessage = () => store.getState().message[sessionId]?.find((message) => message.id === messageId)
  let message = findMessage()
  if (!message || message.entryID === undefined) {
    await refetchSessionMessages(sessionId)
    message = findMessage()
  }
  if (!message) throw new Error("Fork source message is not loaded")
  if (message.entryID === undefined) throw new Error("Fork source message has no persisted entry")
  if (!isCompletedAssistantReply(message)) throw new Error("Fork source message is not a completed assistant reply")
  return message.entryID
}

async function forkAtEntry(
  sessionId: string,
  entryID: string,
  store: DirectoryStoreApi,
  directory: string | null | undefined,
  expectedRuntimeKey: string,
  options?: { title?: string; beforeOpen?: () => void },
): Promise<Session | null> {
  const forkedSession = await forkAtTranscriptCut(sessionId, entryID, directory, expectedRuntimeKey, options?.title)
  if (isStaleRuntime(expectedRuntimeKey)) return null
  const forkDirectory = resolveSessionOwnedDirectory(forkedSession) ?? directory
  options?.beforeOpen?.()
  openForkedSession(store, forkedSession, forkDirectory)
  await inheritForkState(sessionId, forkedSession, forkDirectory, expectedRuntimeKey)
  return forkedSession
}

export async function forkAfterMessage(
  sessionId: string,
  messageId: string,
  options?: { title?: string; beforeOpen?: () => void },
): Promise<Session | null> {
  const expectedRuntimeKey = getRuntimeKey()
  const { store, directory } = dirStoreForSession(sessionId)
  const entryID = await forkEntryIdForMessage(store, sessionId, messageId)
  return forkAtEntry(sessionId, entryID, store, directory, expectedRuntimeKey, options)
}

export class NothingToForkError extends Error {
  constructor() {
    super("Nothing to fork yet: the branch has no entry")
    this.name = "NothingToForkError"
  }
}

export async function forkCurrentBranch(sessionId: string): Promise<Session | null> {
  const expectedRuntimeKey = getRuntimeKey()
  const { store, directory } = dirStoreForSession(sessionId)
  const { leafId: entryID } = await piClient.getSessionTree(sessionId, directory)
  if (!entryID) throw new NothingToForkError()
  return forkAtEntry(sessionId, entryID, store, directory, expectedRuntimeKey)
}
