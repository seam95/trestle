import { describe, expect, test } from "bun:test"

import { createPiBackoff, createPiEventBatcher, createPiRetry, createPiTimeout, type PiClock } from "./pi-timers"

function fakeClock(): PiClock & { advance: (ms: number) => void } {
  let now = 0
  const timers: Array<{ at: number; handler: () => void; active: boolean }> = []
  return {
    now: () => now,
    setTimeout: (handler, delayMs) => {
      const timer = { at: now + delayMs, handler, active: true }
      timers.push(timer)
      return timer
    },
    clearTimeout: (handle) => {
      const timer = handle as { active: boolean }
      timer.active = false
    },
    advance: (ms) => {
      now += ms
      for (const timer of timers) {
        if (timer.active && timer.at <= now) {
          timer.active = false
          timer.handler()
        }
      }
    },
  }
}

describe("createPiBackoff", () => {
  test("doubles from 500ms to 10s and resets after a stable connection", () => {
    const clock = fakeClock()
    const backoff = createPiBackoff({ clock })
    expect([backoff.nextDelay(), backoff.nextDelay(), backoff.nextDelay()]).toEqual([500, 1000, 2000])
    for (let index = 0; index < 10; index += 1) backoff.nextDelay()
    expect(backoff.nextDelay()).toBe(10_000)
    backoff.noteConnected()
    clock.advance(30_000)
    expect(backoff.nextDelay()).toBe(500)
  })
})

describe("createPiTimeout", () => {
  test("fires once and cancels the previous timer", () => {
    const clock = fakeClock()
    const timeout = createPiTimeout(clock, 60_000)
    let fired = 0
    timeout.arm(() => {
      fired += 1
    })
    timeout.arm(() => {
      fired += 10
    })
    clock.advance(60_000)
    expect(fired).toBe(10)
    timeout.cancel()
    clock.advance(60_000)
    expect(fired).toBe(10)
  })
})

describe("createPiEventBatcher", () => {
  test("flushes after 32ms, at 128 frames or on demand", () => {
    const clock = fakeClock()
    const flushed: number[][] = []
    const batcher = createPiEventBatcher<number>({
      clock,
      flush: (items) => flushed.push([...items]),
    })
    batcher.push(1)
    batcher.push(2)
    clock.advance(32)
    expect(flushed).toEqual([[1, 2]])
    for (let index = 0; index < 128; index += 1) batcher.push(index)
    expect(flushed[1]).toHaveLength(128)
    batcher.push(300)
    batcher.flush()
    expect(flushed[2]).toEqual([300])
  })
})

describe("createPiRetry", () => {
  function deferredRun() {
    const pending: Array<{ resolve: () => void; reject: (error: unknown) => void }> = []
    const run = () => new Promise<void>((resolve, reject) => pending.push({ resolve, reject }))
    return { run, pending }
  }

  test("retries after the delay and stops once the work succeeds", async () => {
    const clock = fakeClock()
    const { run, pending } = deferredRun()
    const settled: string[] = []
    createPiRetry({ run, clock, delayMs: 1000, maxRetries: 2, onSettled: () => settled.push("ok"), onFailed: () => settled.push("failed") })
    await Promise.resolve()
    pending[0].reject(new Error("offline"))
    await Promise.resolve()
    await Promise.resolve()
    expect(pending).toHaveLength(1)
    clock.advance(1000)
    await Promise.resolve()
    expect(pending).toHaveLength(2)
    pending[1].resolve()
    await Promise.resolve()
    await Promise.resolve()
    expect(settled).toEqual(["ok"])
    clock.advance(10_000)
    expect(pending).toHaveLength(2)
  })

  test("reports failure after the last attempt and schedules nothing further", async () => {
    const clock = fakeClock()
    const { run, pending } = deferredRun()
    const settled: string[] = []
    createPiRetry({ run, clock, delayMs: 1000, maxRetries: 2, onSettled: () => settled.push("ok"), onFailed: () => settled.push("failed") })
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await Promise.resolve()
      pending[attempt].reject(new Error("offline"))
      await Promise.resolve()
      await Promise.resolve()
      clock.advance(1000)
    }
    expect(pending).toHaveLength(3)
    expect(settled).toEqual(["failed"])
    clock.advance(10_000)
    expect(pending).toHaveLength(3)
  })

  test("cancel drops a pending retry and ignores the attempt in flight", async () => {
    const clock = fakeClock()
    const { run, pending } = deferredRun()
    const settled: string[] = []
    const retry = createPiRetry({ run, clock, delayMs: 1000, maxRetries: 2, onSettled: () => settled.push("ok"), onFailed: () => settled.push("failed") })
    await Promise.resolve()
    pending[0].reject(new Error("offline"))
    await Promise.resolve()
    await Promise.resolve()
    retry.cancel()
    clock.advance(1000)
    expect(pending).toHaveLength(1)
    await Promise.resolve()
    expect(settled).toEqual([])

    const second = deferredRun()
    const retry2 = createPiRetry({ run: second.run, clock, delayMs: 1000, maxRetries: 2, onSettled: () => settled.push("ok"), onFailed: () => settled.push("failed") })
    await Promise.resolve()
    retry2.cancel()
    second.pending[0].resolve()
    await Promise.resolve()
    await Promise.resolve()
    expect(settled).toEqual([])
  })
})
