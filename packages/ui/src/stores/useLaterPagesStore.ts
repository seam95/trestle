import type { LaterRenderPage, RenderLaterChangedPush, WsPush } from '@pialo/contracts'
import { create } from 'zustand'

import { piClient } from '@/lib/pi/client'
import { captureRuntimeInstance, subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch'

export type LaterPagesStatus = 'idle' | 'loading' | 'ready' | 'error'

interface LaterPagesStore {
  pages: ReadonlyMap<string, LaterRenderPage>
  status: LaterPagesStatus
  load: () => Promise<void>
  resetForRuntimeSwitch: () => void
}

export const laterPageKey = (sessionId: string, callId: string): string => `${sessionId}\u0000${callId}`

const NONE: ReadonlyMap<string, LaterRenderPage> = new Map()

let epoch = 0
let unsubscribePushes: (() => void) | null = null

export const useLaterPagesStore = create<LaterPagesStore>()((set, get) => {
  const applyPush = (push: WsPush): void => {
    if (!captureRuntimeInstance()()) return
    if (push.channel === 'server.welcome') {
      void get().load()
      return
    }
    if (push.channel !== 'render.laterChanged') return
    // SAFETY: the Pi WebSocket client validates this channel with renderLaterChangedPushSchema before forwarding it.
    const changed = push.data as RenderLaterChangedPush
    const key = laterPageKey(changed.sessionId, changed.callId)
    const next = new Map(get().pages)
    if (changed.page === null) next.delete(key)
    else next.set(key, changed.page)
    set({ pages: next })
  }

  const ensureSubscribed = (): void => {
    if (unsubscribePushes) return
    unsubscribePushes = piClient.subscribePushes(applyPush)
  }

  return {
    pages: NONE,
    status: 'idle',
    load: async () => {
      ensureSubscribed()
      const isCurrent = captureRuntimeInstance()
      const loadEpoch = epoch
      set({ status: 'loading' })
      try {
        const pages = await piClient.listLaterRenderPages()
        if (!isCurrent() || loadEpoch !== epoch) return
        set({ pages: new Map(pages.map((page) => [laterPageKey(page.sessionId, page.callId), page])), status: 'ready' })
      } catch {
        if (!isCurrent() || loadEpoch !== epoch) return
        set({ status: 'error' })
      }
    },
    resetForRuntimeSwitch: () => {
      epoch += 1
      set({ pages: NONE, status: 'idle' })
      void get().load()
    },
  }
})

export const useLaterPage = (sessionId: string, callId: string): LaterRenderPage | undefined => (
  useLaterPagesStore((state) => (
    sessionId && callId ? state.pages.get(laterPageKey(sessionId, callId)) : undefined
  ))
)

let pendingLoad: Promise<void> | null = null

export const loadLaterPages = (): Promise<void> => {
  if (!pendingLoad) {
    pendingLoad = useLaterPagesStore.getState().load().finally(() => {
      pendingLoad = null
    })
  }
  return pendingLoad
}

subscribeRuntimeEndpointChanged(() => {
  useLaterPagesStore.getState().resetForRuntimeSwitch()
})
