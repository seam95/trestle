import React from "react"

import type { ProviderLoginMethod, ProviderLoginState, ProviderStatus } from "@pialo/contracts"

import { piClient } from "@/lib/pi/client"
import * as hostApi from "@/lib/pi/host-api"

export interface ProviderAuthController {
  providers: ProviderStatus[]
  loading: boolean
  error: string | null
  login: ProviderLoginState | null
  refresh: () => Promise<void>
  start: (provider: string, method: ProviderLoginMethod) => Promise<ProviderLoginState | null>
  reply: (value: string) => Promise<void>
  cancel: () => Promise<void>
  logout: (provider: string) => Promise<void>
  dismiss: () => void
}

export function useProviderAuth(): ProviderAuthController {
  const [providers, setProviders] = React.useState<ProviderStatus[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [login, setLogin] = React.useState<ProviderLoginState | null>(null)

  const refresh = React.useCallback(async () => {
    setLoading(true)
    try {
      setProviders(await hostApi.providerStatus(piClient))
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }, [])

  React.useEffect(() => {
    void refresh()
    return piClient.subscribePushes((push) => {
      if (push.channel === "provider.changed") {
        const report = push.data as { providers: ProviderStatus[] }
        setProviders(report.providers)
        return
      }
      if (push.channel === "provider.login") {
        const state = push.data as ProviderLoginState
        if (state.loginId.startsWith("mcplogin_")) return
        setLogin((current) => current === null || current.loginId === state.loginId ? state : current)
      }
    })
  }, [refresh])

  const start = React.useCallback(async (provider: string, method: ProviderLoginMethod) => {
    setError(null)
    try {
      const state = await hostApi.providerLoginStart(piClient, provider, method)
      setLogin(state)
      return state
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      return null
    }
  }, [])

  const reply = React.useCallback(async (value: string) => {
    if (!login) return
    try {
      await hostApi.providerLoginReply(piClient, login.loginId, value)
      setLogin((current) => current ? { ...current, prompt: undefined } : current)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }, [login])

  const cancel = React.useCallback(async () => {
    if (!login) return
    try {
      await hostApi.providerLoginCancel(piClient, login.loginId)
    } finally {
      setLogin(null)
    }
  }, [login])

  const logout = React.useCallback(async (provider: string) => {
    await hostApi.providerLogout(piClient, provider)
    await refresh()
  }, [refresh])

  const dismiss = React.useCallback(() => setLogin(null), [])

  return { providers, loading, error, login, refresh, start, reply, cancel, logout, dismiss }
}
