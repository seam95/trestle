import type { SessionPatch, SyncEvent } from "@/lib/pi/events"
import type { Session } from "@/lib/pi/model"
import { compact } from "@/lib/pi/model"
import { withSessionMetadata } from "@/lib/pi/projection"
import {
  isGlobalSessionDeferrableUpdate,
  mergeSessionRecord,
  resolveGlobalSessionDirectory,
  useGlobalSessionsStore,
  type GlobalSessionMutation,
} from "@/stores/useGlobalSessionsStore"
import { getRuntimeKey, subscribeRuntimeEndpointWillChange } from "@/lib/runtime-switch"
import { streamPerfCount, streamPerfMark } from "@/stores/utils/streamDebug"
import { stripSessionDiffSnapshots } from "./sanitize"
import { shouldSkipStaleSessionEvent } from "./session-event-freshness"
import { publishGlobalSessionMoves, type GlobalSessionMove } from "./session-moves"

type DeferredGlobalSessionUpdate = {
  runtimeKey: string
  base: Session
  updated: number | undefined
  cost: Session["cost"]
  tokens: Session["tokens"]
}

const sameSpend = (left: Pick<Session, "cost" | "tokens">, right: Pick<Session, "cost" | "tokens">): boolean => (
  left.cost === right.cost && (left.tokens === right.tokens || JSON.stringify(left.tokens ?? null) === JSON.stringify(right.tokens ?? null))
)

const withDeferredGlobalUpdate = (current: Session, deferred: DeferredGlobalSessionUpdate | undefined): Session => {
  if (!deferred) return current
  const spendStillOurs = current === deferred.base || sameSpend(current, deferred.base)
  const applySpend = spendStillOurs && !sameSpend(current, deferred)
  const updated = deferred.updated !== undefined && deferred.updated > (current.time?.updated ?? 0) ? deferred.updated : null
  if (!applySpend && updated === null) return current
  const next: Session = { ...current }
  if (applySpend) {
    next.cost = deferred.cost
    next.tokens = deferred.tokens
  }
  if (updated !== null) next.time = { ...current.time, updated }
  return next
}

const pendingGlobalSessionUpdates = new Map<string, DeferredGlobalSessionUpdate>()

let deferredSnapshot: ReadonlyMap<string, DeferredGlobalSessionUpdate> | null = new Map()

const noteDeferredChange = (): void => {
  deferredSnapshot = null
}

export const readDeferredGlobalUpdates = (): ReadonlyMap<string, DeferredGlobalSessionUpdate> => {
  if (deferredSnapshot) return deferredSnapshot
  const runtimeKey = getRuntimeKey()
  const next = new Map<string, DeferredGlobalSessionUpdate>()
  for (const [sessionId, update] of pendingGlobalSessionUpdates) {
    if (update.runtimeKey === runtimeKey) next.set(sessionId, update)
  }
  deferredSnapshot = next
  return next
}

const dropPendingGlobalSessionUpdate = (sessionId: string): void => {
  if (pendingGlobalSessionUpdates.delete(sessionId)) noteDeferredChange()
}

const clearPendingGlobalSessionUpdates = (): void => {
  pendingGlobalSessionUpdates.clear()
  noteDeferredChange()
}

const scheduleGlobalSessionUpdate = (base: Session, session: Session): void => {
  pendingGlobalSessionUpdates.set(session.id, {
    runtimeKey: getRuntimeKey(),
    base,
    updated: session.time?.updated,
    cost: session.cost,
    tokens: session.tokens,
  })
  noteDeferredChange()
  streamPerfCount("ui.global_sessions.event_update_deferred")
}

subscribeRuntimeEndpointWillChange(clearPendingGlobalSessionUpdates)

const applyPatch = (session: Session, patch: SessionPatch): Session => {
  const next: Session = patch.metadata === undefined ? { ...session } : withSessionMetadata(session, patch.metadata)
  if (patch.title !== undefined) next.title = patch.title
  if (patch.parentID === null) delete next.parentID
  else if (patch.parentID !== undefined) next.parentID = patch.parentID
  if (patch.kind === null) delete next.kind
  else if (patch.kind !== undefined) next.kind = patch.kind
  if (patch.wakeParentWhenDone === null) delete next.wakeParentWhenDone
  else if (patch.wakeParentWhenDone !== undefined) next.wakeParentWhenDone = patch.wakeParentWhenDone
  if (patch.directory !== undefined) next.directory = patch.directory
  if (patch.projectID !== undefined) next.projectID = patch.projectID
  if (patch.agent !== undefined) next.agent = patch.agent
  if (patch.model !== undefined) next.model = patch.model
  if (patch.cost !== undefined) next.cost = patch.cost
  if (patch.tokens !== undefined) next.tokens = patch.tokens
  if (patch.permissions !== undefined) next.permissions = patch.permissions
  if (patch.outcome !== undefined) next.outcome = patch.outcome
  if (patch.completion === null) delete next.completion
  else if (patch.completion !== undefined) next.completion = patch.completion
  if (patch.subpath === null) delete next.subpath
  else if (patch.subpath !== undefined) next.subpath = patch.subpath
  if (patch.revert === null) delete next.revert
  else if (patch.revert !== undefined) next.revert = patch.revert
  if (patch.time) {
    const { archived, ...rest } = patch.time
    next.time = compact({
      ...session.time,
      ...rest,
      archived: archived === null ? undefined : (archived ?? session.time.archived),
    })
  }
  return next
}

export const applySessionEventsToGlobalSessions = (payloads: readonly SyncEvent[]): void => {
  if (payloads.length === 0) return
  const runtimeKey = getRuntimeKey()
  const store = useGlobalSessionsStore.getState()
  const changed = new Map<string, Session | null>()
  const read = (sessionId: string): Session | undefined => (
    changed.has(sessionId) ? changed.get(sessionId) ?? undefined : store.entityById.get(sessionId)
  )
  const mutations: GlobalSessionMutation[] = []
  const moves: GlobalSessionMove[] = []
  let flushedRecency = false

  const appendUpsert = (session: Session): void => {
    const existing = read(session.id) ?? null
    const merged = mergeSessionRecord(session, existing)
    changed.set(session.id, merged)
    mutations.push({ type: "upsert", session: merged })
  }

  for (const payload of payloads) {
    if (payload.type === "session.idle" || payload.type === "session.error") {
      const { sessionID } = payload.properties
      const update = pendingGlobalSessionUpdates.get(sessionID)
      dropPendingGlobalSessionUpdate(sessionID)
      if (!update || update.runtimeKey !== runtimeKey) continue
      const currentSession = read(sessionID) ?? null
      if (!currentSession) continue
      const session = withDeferredGlobalUpdate(currentSession, update)
      if (
        session === currentSession
        || shouldSkipStaleSessionEvent(currentSession, session)
        || !isGlobalSessionDeferrableUpdate(currentSession, session)
      ) continue
      appendUpsert(session)
      flushedRecency = true
      continue
    }

    if (payload.type === "session.created") {
      const session = stripSessionDiffSnapshots(payload.properties.info)
      const currentSession = read(session.id) ?? null
      if (!shouldSkipStaleSessionEvent(currentSession, session)) appendUpsert(session)
      continue
    }

    if (payload.type === "session.patched") {
      const { sessionID, patch } = payload.properties
      const currentSession = read(sessionID) ?? null
      if (!currentSession) continue
      const pending = pendingGlobalSessionUpdates.get(sessionID)
      const base = withDeferredGlobalUpdate(currentSession, pending?.runtimeKey === runtimeKey ? pending : undefined)
      const session = stripSessionDiffSnapshots(applyPatch(base, patch))
      if (shouldSkipStaleSessionEvent(currentSession, session)) continue
      const from = patch.directory === undefined ? null : resolveGlobalSessionDirectory(currentSession)
      const to = patch.directory === undefined ? null : resolveGlobalSessionDirectory(session)
      if (from && to && from !== to) moves.push({ sessionId: sessionID, from, to })
      if (isGlobalSessionDeferrableUpdate(currentSession, session)) {
        scheduleGlobalSessionUpdate(currentSession, session)
        store.noteDeferredSessionUpdate(sessionID)
      } else {
        dropPendingGlobalSessionUpdate(sessionID)
        appendUpsert(session)
        streamPerfCount("ui.global_sessions.event_update_immediate")
      }
      continue
    }

    if (payload.type === "session.deleted") {
      const { sessionID } = payload.properties
      dropPendingGlobalSessionUpdate(sessionID)
      changed.set(sessionID, null)
      mutations.push({ type: "remove", sessionId: sessionID })
    }
  }

  if (mutations.length === 0 || runtimeKey !== getRuntimeKey()) return
  if (flushedRecency) streamPerfMark("global_sessions.event_update_flush")
  store.applySessionMutations(mutations)
  streamPerfCount("ui.global_sessions.event_update_publication")
  publishGlobalSessionMoves(moves)
}

export const applySessionEventToGlobalSessions = (payload: SyncEvent): void => {
  applySessionEventsToGlobalSessions([payload])
}
