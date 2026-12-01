import type { HostPiSettings, HostPiSettingsUpdate, WsPush } from '@pialo/contracts'
import { create } from 'zustand'

import { piClient } from '@/lib/pi/client'
import { reportSettingsSaveState } from '@/lib/persistence'
import { captureRuntimeInstance, subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch'

export type PiSettingsStatus = 'idle' | 'loading' | 'ready' | 'error'

interface PiSettingsStore {
  settings: HostPiSettings | null
  status: PiSettingsStatus
  saving: boolean
  error: string | null
  load: () => Promise<void>
  update: (patch: HostPiSettingsUpdate) => Promise<boolean>
  resetForRuntimeSwitch: () => void
}

let epoch = 0
let saveQueue: Promise<unknown> = Promise.resolve()
let unsubscribePushes: (() => void) | null = null

const errorMessage = (cause: unknown): string => (
  cause instanceof Error ? cause.message : String(cause)
)

const unreadableMessage = 'The Pi settings file could not be read.'

export const usePiSettingsStore = create<PiSettingsStore>()((set, get) => {
  const applyPush = (push: WsPush): void => {
    const isCurrent = captureRuntimeInstance()
    if (!isCurrent()) return
    if (push.channel === 'host.piSettingsChanged') {
      // SAFETY: the Pi WebSocket client validates this channel with hostPiSettingsSchema before forwarding it.
      const settings = push.data as HostPiSettings | null
      if (settings === null) {
        set({ settings: null, status: 'error', saving: false, error: unreadableMessage })
        return
      }
      set({ settings, status: 'ready', saving: false, error: null })
      return
    }
    if (push.channel === 'server.welcome') {
      void get().load()
    }
  }

  const ensureSubscribed = (): void => {
    if (unsubscribePushes) return
    unsubscribePushes = piClient.subscribePushes(applyPush)
  }

  const load = async (): Promise<void> => {
    ensureSubscribed()
    const isCurrent = captureRuntimeInstance()
    const loadEpoch = epoch
    set({ status: 'loading', error: null })
    try {
      const settings = await piClient.getPiSettings()
      if (!isCurrent() || loadEpoch !== epoch) return
      set({ settings, status: 'ready', error: null })
    } catch (error) {
      if (!isCurrent() || loadEpoch !== epoch) return
      set({ status: 'error', error: errorMessage(error) })
    }
  }

  const update = (patch: HostPiSettingsUpdate): Promise<boolean> => {
    ensureSubscribed()
    const isCurrent = captureRuntimeInstance()
    const updateEpoch = epoch
    const run = saveQueue.then(async () => {
      if (!isCurrent() || updateEpoch !== epoch) return false
      set({ saving: true, error: null })
      reportSettingsSaveState('saving')
      try {
        const settings = await piClient.setPiSettings(patch)
        if (!isCurrent() || updateEpoch !== epoch) return false
        set({ settings, status: 'ready', saving: false, error: null })
        reportSettingsSaveState('saved')
        return true
      } catch (error) {
        if (!isCurrent() || updateEpoch !== epoch) return false
        set({ saving: false, error: errorMessage(error) })
        reportSettingsSaveState('error')
        return false
      }
    })
    saveQueue = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  return {
    settings: null,
    status: 'idle',
    saving: false,
    error: null,
    load,
    update,
    resetForRuntimeSwitch: () => {
      epoch += 1
      set({ settings: null, status: 'idle', saving: false, error: null })
      void load()
    },
  }
})

subscribeRuntimeEndpointChanged(() => {
  usePiSettingsStore.getState().resetForRuntimeSwitch()
})
