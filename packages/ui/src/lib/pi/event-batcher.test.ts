import { describe, expect, test } from "bun:test"

import type { PiEvent } from "@pialo/contracts"
import { createPiSessionEventBatcher } from "./event-batcher"
import type { PiClock } from "@/lib/timing/pi-timers"

const createClock = () => {
  let now = 0
  const timers = new Map<number, () => void>()
  let next = 1
  const clock: PiClock = {
    now: () => now,
    setTimeout: (handler) => {
      const id = next++
      timers.set(id, handler)
      return id
    },
    clearTimeout: (handle) => {
      timers.delete(handle as number)
    },
  }
  return {
    clock,
    run: (delay = 0) => {
      now += delay
      const pending = [...timers.values()]
      timers.clear()
      for (const handler of pending) handler()
    },
    pending: () => timers.size,
  }
}

const event = (type: string): PiEvent => ({ type } as PiEvent)

describe("Pi session event batcher", () => {
  test("flushes once after the batch window and groups by session", () => {
    const fake = createClock()
    const flushes: Array<{ sessionId: string; types: string[] }> = []
    const batcher = createPiSessionEventBatcher({
      clock: fake.clock,
      onSessionEvents: (sessionId, events) => {
        flushes.push({ sessionId, types: events.map((entry) => entry.type) })
      },
    })

    batcher.push({ sessionId: "a", event: event("agent_start") })
    batcher.push({ sessionId: "b", event: event("agent_start") })
    batcher.push({ sessionId: "a", event: event("agent_end") })
    expect(batcher.size()).toBe(3)
    expect(flushes).toEqual([])

    fake.run(32)
    expect(flushes).toEqual([
      { sessionId: "a", types: ["agent_start", "agent_end"] },
      { sessionId: "b", types: ["agent_start"] },
    ])
    expect(batcher.size()).toBe(0)
  })

  test("flushes before the window when the frame limit is reached", () => {
    const fake = createClock()
    const flushes: string[][] = []
    const batcher = createPiSessionEventBatcher({
      clock: fake.clock,
      maxFrames: 2,
      onSessionEvents: (_sessionId, events) => flushes.push(events.map((entry) => entry.type)),
    })

    batcher.push({ sessionId: "a", event: event("one") })
    batcher.push({ sessionId: "a", event: event("two") })
    expect(flushes).toEqual([["one", "two"]])
  })

  test("a state change can flush immediately and dispose cancels the timer", () => {
    const fake = createClock()
    const flushes: string[][] = []
    const batcher = createPiSessionEventBatcher({
      clock: fake.clock,
      onSessionEvents: (_sessionId, events) => flushes.push(events.map((entry) => entry.type)),
    })

    batcher.push({ sessionId: "a", event: event("one") })
    batcher.flush()
    expect(flushes).toEqual([["one"]])
    expect(fake.pending()).toBe(0)

    batcher.push({ sessionId: "a", event: event("two") })
    batcher.dispose()
    fake.run(32)
    expect(flushes).toEqual([["one"]])
  })
})
