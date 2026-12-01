import type { SessionStatus } from "@/lib/pi/model"

type SessionStatusMap = Record<string, SessionStatus>

type SessionStatusStore = {
  getState: () => { session_status: SessionStatusMap }
  setState: (partial: { session_status: SessionStatusMap }) => void
}

const optimisticPredecessor = new WeakMap<SessionStatus, SessionStatus | undefined>()

export type OptimisticBusy = {
  status: SessionStatus
  replaced: SessionStatus | undefined
}

export const writeOptimisticBusy = (
  store: SessionStatusStore,
  sessionId: string,
  enabled: boolean,
): OptimisticBusy => {
  const replaced = store.getState().session_status[sessionId]
  const status: SessionStatus = { type: "busy" }
  if (!enabled) return { status, replaced }
  optimisticPredecessor.set(status, replaced)
  store.setState({
    session_status: { ...store.getState().session_status, [sessionId]: status },
  })
  return { status, replaced }
}

export const statusAfterFailedSend = (
  store: SessionStatusStore,
  sessionId: string,
  busy: OptimisticBusy,
  replaced: SessionStatus | undefined,
) => {
  const current = store.getState().session_status
  if (current[sessionId] !== busy.status) return current
  let carried = replaced
  while (carried !== undefined && optimisticPredecessor.has(carried)) {
    carried = optimisticPredecessor.get(carried)
  }
  return { ...current, [sessionId]: carried ?? { type: "idle" } }
}
