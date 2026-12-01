import { piClient } from "@/lib/pi/client"
import { isSameModelRef, toModelRef, type ModelRef, type Session } from "@/lib/pi/model"
import { captureRuntimeInstance } from "@/lib/runtime-switch"
import { getAllSyncSessions, getDirectoryState } from "./sync-refs"

type ResolvedSendSelection = {
  model?: ModelRef
}

export async function resolveSendSelection(
  sessionId: string,
  directory: string | undefined,
  desired: { providerID: string; modelID: string; variant?: string | null },
): Promise<ResolvedSendSelection> {
  const model = toModelRef({ providerID: desired.providerID, id: desired.modelID, variant: desired.variant })
  const isCurrentRuntime = captureRuntimeInstance()
  let serverSession: Session
  try {
    serverSession = await piClient.getSession(sessionId, directory)
  } catch {
    if (!isCurrentRuntime()) throw new Error("Message was not sent because the runtime changed.")
    return { model }
  }
  if (!isCurrentRuntime()) throw new Error("Message was not sent because the runtime changed.")
  const syncSession = getDirectoryState(directory)?.session.find((candidate) => candidate.id === sessionId)
    ?? getAllSyncSessions().find((candidate) => candidate.id === sessionId)
  const runsOn = (session: Session | undefined) => Boolean(session?.model && isSameModelRef(session.model, model))
  const modelChanged = !runsOn(serverSession) || !runsOn(syncSession)
  return {
    model: modelChanged ? model : undefined,
  }
}

export async function resolveCheckedSendSelection(
  sessionId: string,
  directory: string | undefined,
  desired: { providerID: string; modelID: string; variant?: string | null },
): Promise<ResolvedSendSelection> {
  return resolveSendSelection(sessionId, directory, desired)
}
