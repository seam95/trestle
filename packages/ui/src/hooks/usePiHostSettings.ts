import React from "react"

import type {
  CacheWarmingMode,
  CacheWarmingSetting,
  HostEnvironmentStatus,
  HostEnvironmentUpdate,
} from "@pialo/contracts"

import { piClient } from "@/lib/pi/client"
import * as hostApi from "@/lib/pi/host-api"

export interface PiHostSettingsController {
  status: HostEnvironmentStatus | null
  cacheWarming: CacheWarmingSetting | null
  error: string | null
  loading: boolean
  refresh: () => Promise<void>
  update: (updates: HostEnvironmentUpdate) => Promise<boolean>
  setCacheWarming: (mode: CacheWarmingMode) => Promise<void>
}

export function usePiHostSettings(): PiHostSettingsController {
  const [status, setStatus] = React.useState<HostEnvironmentStatus | null>(null)
  const [cacheWarming, setCacheWarming] = React.useState<CacheWarmingSetting | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [loading, setLoading] = React.useState(true)

  const refresh = React.useCallback(async () => {
    setLoading(true)
    try {
      const [nextStatus, nextCache] = await Promise.all([
        hostApi.hostEnvironmentStatus(piClient),
        hostApi.cacheWarmingGet(piClient),
      ])
      setStatus(nextStatus)
      setCacheWarming(nextCache)
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }, [])

  React.useEffect(() => {
    void refresh()
  }, [refresh])

  const update = React.useCallback(async (updates: HostEnvironmentUpdate) => {
    try {
      const result = await hostApi.updateHostEnvironment(piClient, updates)
      if (!result.ok) {
        setError(result.issues.map((issue) => `${issue.field}: ${String(issue.code)}`).join(", "))
        return false
      }
      setStatus(result.status)
      setError(null)
      return true
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      return false
    }
  }, [])

  const setCacheWarmingMode = React.useCallback(async (mode: CacheWarmingMode) => {
    try {
      setCacheWarming(await hostApi.cacheWarmingSet(piClient, mode))
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }, [])

  return {
    status,
    cacheWarming,
    error,
    loading,
    refresh,
    update,
    setCacheWarming: setCacheWarmingMode,
  }
}
