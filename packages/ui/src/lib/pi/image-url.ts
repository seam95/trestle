import React from "react"

import { PI_IMAGES_ROUTE } from "@pialo/contracts"

import { readAssetBlob } from "@/lib/runtime-asset"
import { runtimeFetch } from "@/lib/runtime-fetch"
import { getRuntimeApiBaseUrl, getRuntimeEndpointGeneration, getRuntimeKey, subscribeRuntimeEndpointChanged } from "@/lib/runtime-switch"

const PI_IMAGE_REF_PATTERN = /^\/api\/pi\/images\/(?!\.{1,2}\/)[A-Za-z0-9._-]{1,128}\/[0-9a-f]{64}$/

const ACCEPTED_PI_IMAGE_MIME = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"])
const MAX_PI_IMAGE_BYTES = 20 * 1024 * 1024
const DEFAULT_MAX_ENTRIES = 32
const DEFAULT_MAX_BYTES = 64 * 1024 * 1024

export const isPiImageRef = (value: string | null | undefined): value is string =>
  typeof value === "string"
  && value.startsWith(PI_IMAGES_ROUTE)
  && PI_IMAGE_REF_PATTERN.test(value)

interface PiImageIdentity {
  runtimeKey: string
  apiBaseUrl: string
  generation?: number
}

interface CacheEntry {
  path: string
  url: string | null
  bytes: number
  refs: number
  loading: Promise<string | null> | null
  failed: boolean
  retired: boolean
}

export interface PiImageLease {
  readonly url: string | null
  readonly failed: boolean
  load: () => Promise<string | null>
  invalidate: () => void
  release: () => void
}

export interface PiImageCacheOptions {
  fetchBlob?: (url: string) => Promise<Blob>
  maxEntries?: number
  maxBytes?: number
  createObjectUrl?: (blob: Blob) => string
  revokeObjectUrl?: (url: string) => void
}

const assertPiImageBlob = (blob: Blob) => {
  const mime = blob.type.toLowerCase()
  if (!ACCEPTED_PI_IMAGE_MIME.has(mime)) throw new Error(`Unsupported image type: ${mime || "unknown"}`)
  if (blob.size <= 0 || blob.size > MAX_PI_IMAGE_BYTES) throw new Error("Image size is out of bounds")
}

const currentIdentity = (): PiImageIdentity => ({
  runtimeKey: getRuntimeKey(),
  apiBaseUrl: getRuntimeApiBaseUrl(),
  generation: getRuntimeEndpointGeneration(),
})

const keyFor = (identity: PiImageIdentity, path: string) =>
  `${identity.generation ?? 0}\u0000${identity.runtimeKey}\u0000${identity.apiBaseUrl}\u0000${path}`

export class PiImageCache {
  private readonly entries = new Map<string, CacheEntry>()
  private readonly fetchBlob: (url: string) => Promise<Blob>
  private readonly maxEntries: number
  private readonly maxBytes: number
  private readonly createObjectUrl: (blob: Blob) => string
  private readonly revokeObjectUrl: (url: string) => void
  private totalBytes = 0

  constructor(options: PiImageCacheOptions = {}) {
    this.fetchBlob = options.fetchBlob ?? fetchPiImageBlob
    this.maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES
    this.maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES
    this.createObjectUrl = options.createObjectUrl ?? ((blob) => URL.createObjectURL(blob))
    this.revokeObjectUrl = options.revokeObjectUrl ?? ((url) => URL.revokeObjectURL(url))
  }

  keyOf(path: string, identity: PiImageIdentity = currentIdentity()): string {
    return keyFor(identity, path)
  }

  retain(path: string, identity: PiImageIdentity = currentIdentity()): PiImageLease | null {
    if (!isPiImageRef(path)) return null
    const key = keyFor(identity, path)
    let entry = this.entries.get(key)
    if (!entry) {
      entry = { path, url: null, bytes: 0, refs: 0, loading: null, failed: false, retired: false }
      this.entries.set(key, entry)
    }
    entry.refs += 1
    this.touch(key, entry)
    const retained = entry
    let released = false
    return {
      get url() {
        return retained.failed ? null : retained.url
      },
      get failed() {
        return retained.failed
      },
      load: () => this.load(retained),
      invalidate: () => {
        if (this.entries.get(key) === retained) this.retire(key, retained)
      },
      release: () => {
        if (released) return
        released = true
        retained.refs -= 1
        if (retained.retired && retained.refs === 0) this.revoke(retained)
        this.trim()
      },
    }
  }

  clear(): void {
    for (const [key, entry] of this.entries) this.retire(key, entry)
  }

  private retire(key: string, entry: CacheEntry): void {
    this.entries.delete(key)
    entry.retired = true
    if (entry.refs === 0) this.revoke(entry)
  }

  private revoke(entry: CacheEntry): void {
    if (entry.url) this.revokeObjectUrl(entry.url)
    this.totalBytes -= entry.bytes
    entry.url = null
    entry.bytes = 0
  }

  private touch(key: string, entry: CacheEntry): void {
    this.entries.delete(key)
    this.entries.set(key, entry)
  }

  private load(entry: CacheEntry): Promise<string | null> {
    if (entry.retired) return Promise.resolve(null)
    if (entry.url) return Promise.resolve(entry.url)
    if (entry.loading) return entry.loading
    entry.failed = false
    entry.loading = this.fetchBlob(entry.path)
      .then((blob) => {
        if (entry.retired) return null
        assertPiImageBlob(blob)
        if (entry.url) return entry.url
        entry.url = this.createObjectUrl(blob)
        entry.bytes = blob.size
        this.totalBytes += blob.size
        this.trim()
        return entry.url
      })
      .catch((error: unknown) => {
        entry.failed = true
        throw error instanceof Error ? error : new Error("Image request failed")
      })
      .finally(() => {
        entry.loading = null
        this.trim()
      })
    return entry.loading
  }

  private trim(): void {
    for (const [key, entry] of this.entries) {
      if (this.totalBytes <= this.maxBytes && this.entries.size <= this.maxEntries) return
      if (entry.refs > 0 || entry.loading) continue
      this.retire(key, entry)
    }
  }
}

export const piImageCache = new PiImageCache()
subscribeRuntimeEndpointChanged((detail) => {
  if (detail && (detail.runtimeKey !== detail.previousRuntimeKey || detail.apiBaseUrl !== detail.previousApiBaseUrl)) piImageCache.clear()
})

export async function fetchPiImageBlob(path: string): Promise<Blob> {
  if (!isPiImageRef(path)) throw new Error("Invalid Pi image reference")
  const generation = getRuntimeEndpointGeneration()
  const controller = new AbortController()
  const unsubscribe = subscribeRuntimeEndpointChanged(() => {
    if (generation !== getRuntimeEndpointGeneration()) controller.abort(new Error("Image request belongs to a previous host"))
  })
  try {
    const response = await runtimeFetch(path, { cache: "no-store", signal: controller.signal })
    if (!response.ok) throw new Error(`Pi image request failed (${response.status})`)
    const blob = await readAssetBlob(response, MAX_PI_IMAGE_BYTES, controller.signal)
    if (generation !== getRuntimeEndpointGeneration()) throw new Error("Image request belongs to a previous host")
    assertPiImageBlob(blob)
    return blob
  } finally {
    unsubscribe()
  }
}

export interface ResolvedPiImage {
  src: string | null
  failed: boolean
  invalidate: () => void
}

const emptyImage: ResolvedPiImage = { src: null, failed: false, invalidate: () => {} }

export const useResolvedPiImageSrc = (
  src: string | null | undefined,
  options: { enabled?: boolean; retryEpoch?: number } = {},
): ResolvedPiImage => {
  const enabled = options.enabled ?? true
  const retryEpoch = options.retryEpoch ?? 0
  const runtimeKey = getRuntimeKey()
  const apiBaseUrl = getRuntimeApiBaseUrl()
  const generation = React.useSyncExternalStore(subscribeRuntimeEndpointChanged, getRuntimeEndpointGeneration, getRuntimeEndpointGeneration)
  const key = enabled && isPiImageRef(src) ? piImageCache.keyOf(src, { runtimeKey, apiBaseUrl, generation }) : null
  const [state, setState] = React.useState<(ResolvedPiImage & { key: string; retryEpoch: number }) | null>(null)

  React.useEffect(() => {
    if (key === null || !isPiImageRef(src)) {
      setState(null)
      return
    }
    const lease = piImageCache.retain(src, { runtimeKey, apiBaseUrl, generation })
    if (!lease) return
    let active = true
    const settle = (url: string | null, failed: boolean) => {
      if (active) setState({ key, retryEpoch, src: url, failed, invalidate: lease.invalidate })
    }
    if (lease.url) {
      settle(lease.url, false)
    } else {
      settle(null, false)
      void lease.load().then((url) => settle(url, false)).catch(() => settle(null, true))
    }
    return () => {
      active = false
      lease.release()
    }
  }, [apiBaseUrl, generation, key, retryEpoch, runtimeKey, src])

  return state?.key === key && state.retryEpoch === retryEpoch ? state : emptyImage
}
