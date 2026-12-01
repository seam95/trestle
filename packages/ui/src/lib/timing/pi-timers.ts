export interface PiClock {
  now: () => number
  setTimeout: (handler: () => void, delayMs: number) => unknown
  clearTimeout: (handle: unknown) => void
}

export const systemPiClock: PiClock = {
  now: () => Date.now(),
  setTimeout: (handler, delayMs) => setTimeout(handler, delayMs),
  clearTimeout: (handle) => {
    clearTimeout(handle as ReturnType<typeof setTimeout>)
  },
}

const BACKOFF_BASE_MS = 500
const BACKOFF_MAX_MS = 10_000
const STABLE_CONNECTION_MS = 30_000

export interface PiBackoffOptions {
  clock?: PiClock
  baseMs?: number
  maxMs?: number
  stableAfterMs?: number
}

export interface PiBackoff {
  attempt: () => number
  nextDelay: () => number
  noteConnected: () => void
  reset: () => void
}

export function createPiBackoff(options: PiBackoffOptions = {}): PiBackoff {
  const clock = options.clock ?? systemPiClock
  const baseMs = options.baseMs ?? BACKOFF_BASE_MS
  const maxMs = options.maxMs ?? BACKOFF_MAX_MS
  const stableAfterMs = options.stableAfterMs ?? STABLE_CONNECTION_MS
  let attempts = 0
  let connectedAt: number | null = null
  return {
    attempt: () => attempts,
    nextDelay: () => {
      if (connectedAt !== null && clock.now() - connectedAt >= stableAfterMs) {
        attempts = 0
      }
      connectedAt = null
      const delay = Math.min(maxMs, baseMs * 2 ** attempts)
      attempts += 1
      return delay
    },
    noteConnected: () => {
      connectedAt = clock.now()
    },
    reset: () => {
      attempts = 0
      connectedAt = null
    },
  }
}

export const PI_RPC_TIMEOUT_MS = 60_000

export interface PiTimeout {
  arm: (onTimeout: () => void) => () => void
  cancel: () => void
}

export function createPiTimeout(
  clock: PiClock = systemPiClock,
  timeoutMs = PI_RPC_TIMEOUT_MS,
): PiTimeout {
  let handle: unknown = null
  const cancel = () => {
    if (handle === null) return
    clock.clearTimeout(handle)
    handle = null
  }
  return {
    arm: (onTimeout) => {
      cancel()
      handle = clock.setTimeout(() => {
        handle = null
        onTimeout()
      }, timeoutMs)
      return cancel
    },
    cancel,
  }
}

export interface PiRetryOptions {
  run: () => Promise<void>
  onSettled: () => void
  onFailed: () => void
  clock?: PiClock
  delayMs: number
  maxRetries: number
}

export interface PiRetry {
  cancel: () => void
}

export function createPiRetry(options: PiRetryOptions): PiRetry {
  const clock = options.clock ?? systemPiClock
  const timeout = createPiTimeout(clock, options.delayMs)
  let cancelled = false
  const attempt = (remaining: number) => {
    void options.run().then(
      () => {
        if (!cancelled) options.onSettled()
      },
      () => {
        if (cancelled) return
        if (remaining === 0) {
          options.onFailed()
          return
        }
        timeout.arm(() => attempt(remaining - 1))
      },
    )
  }
  attempt(options.maxRetries)
  return { cancel: () => {
    cancelled = true
    timeout.cancel()
  } }
}

const DEFAULT_BATCH_MS = 32
const DEFAULT_BATCH_FRAMES = 128

export interface PiEventBatcherOptions<Item> {
  flush: (items: readonly Item[]) => void
  clock?: PiClock
  batchMs?: number
  maxFrames?: number
}

export interface PiEventBatcher<Item> {
  push: (item: Item) => void
  flush: () => void
  size: () => number
  dispose: () => void
}

export function createPiEventBatcher<Item>(
  options: PiEventBatcherOptions<Item>,
): PiEventBatcher<Item> {
  const clock = options.clock ?? systemPiClock
  const batchMs = options.batchMs ?? DEFAULT_BATCH_MS
  const maxFrames = options.maxFrames ?? DEFAULT_BATCH_FRAMES
  let pending: Item[] = []
  let handle: unknown = null
  const cancel = () => {
    if (handle === null) return
    clock.clearTimeout(handle)
    handle = null
  }
  const flush = () => {
    cancel()
    if (pending.length === 0) return
    const items = pending
    pending = []
    options.flush(items)
  }
  return {
    push: (item) => {
      pending.push(item)
      if (pending.length >= maxFrames) {
        flush()
        return
      }
      if (handle === null) {
        handle = clock.setTimeout(() => {
          handle = null
          flush()
        }, batchMs)
      }
    },
    flush,
    size: () => pending.length,
    dispose: () => {
      cancel()
      pending = []
    },
  }
}
