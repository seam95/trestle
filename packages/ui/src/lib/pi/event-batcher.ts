import type { PiEvent, SessionEventPayload } from "@pialo/contracts"

import { createPiEventBatcher, type PiClock } from "@/lib/timing/pi-timers"

export interface PiSessionEventBatcherOptions {
  onSessionEvents: (sessionId: string, events: readonly PiEvent[]) => void
  clock?: PiClock
  batchMs?: number
  maxFrames?: number
}

export interface PiSessionEventBatcher {
  push: (payload: SessionEventPayload) => void
  flush: () => void
  size: () => number
  dispose: () => void
}

const DEFAULT_BATCH_MS = 32
const DEFAULT_MAX_FRAMES = 128

export function createPiSessionEventBatcher(
  options: PiSessionEventBatcherOptions,
): PiSessionEventBatcher {
  const batcher = createPiEventBatcher<SessionEventPayload>({
    ...(options.clock === undefined ? {} : { clock: options.clock }),
    batchMs: options.batchMs ?? DEFAULT_BATCH_MS,
    maxFrames: options.maxFrames ?? DEFAULT_MAX_FRAMES,
    flush: (items) => {
      const grouped = new Map<string, PiEvent[]>()
      for (const item of items) {
        const events = grouped.get(item.sessionId)
        if (events) events.push(item.event)
        else grouped.set(item.sessionId, [item.event])
      }
      for (const [sessionId, events] of grouped) {
        options.onSessionEvents(sessionId, events)
      }
    },
  })
  return {
    push: (payload) => batcher.push(payload),
    flush: () => batcher.flush(),
    size: () => batcher.size(),
    dispose: () => batcher.dispose(),
  }
}
