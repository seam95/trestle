import React from "react"

import type {
  CustomEndpoint,
  CustomEndpointInput,
  CustomEndpointModelConfig,
  CustomEndpointProbeResult,
} from "@pialo/contracts"

import { piClient } from "@/lib/pi/client"
import * as hostApi from "@/lib/pi/host-api"

export interface CustomEndpointsController {
  endpoints: CustomEndpoint[]
  loading: boolean
  error: string | null
  probe: CustomEndpointProbeResult | null
  refresh: () => Promise<void>
  save: (input: CustomEndpointInput) => Promise<CustomEndpoint | null>
  remove: (id: string) => Promise<void>
  probeEndpoint: (input: { baseUrl: string; api: CustomEndpoint["api"]; apiKey?: string }) => Promise<void>
  clearProbe: () => void
}

export function useCustomEndpoints(): CustomEndpointsController {
  const [endpoints, setEndpoints] = React.useState<CustomEndpoint[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [probe, setProbe] = React.useState<CustomEndpointProbeResult | null>(null)

  const refresh = React.useCallback(async () => {
    setLoading(true)
    try {
      setEndpoints(await hostApi.listCustomEndpoints(piClient))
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

  const save = React.useCallback(async (input: CustomEndpointInput) => {
    try {
      const endpoint = await hostApi.saveCustomEndpoint(piClient, input)
      setEndpoints((current) => {
        const next = current.filter((entry) => entry.id !== endpoint.id)
        return [...next, endpoint].sort((left, right) => left.name.localeCompare(right.name))
      })
      setError(null)
      return endpoint
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      return null
    }
  }, [])

  const remove = React.useCallback(async (id: string) => {
    try {
      await hostApi.removeCustomEndpoint(piClient, id)
      setEndpoints((current) => current.filter((entry) => entry.id !== id))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }, [])

  const probeEndpoint = React.useCallback(async (input: { baseUrl: string; api: CustomEndpoint["api"]; apiKey?: string }) => {
    try {
      setProbe(await hostApi.probeCustomEndpoint(piClient, input))
    } catch (cause) {
      setProbe({ ok: false, models: [], error: cause instanceof Error ? cause.message : String(cause) })
    }
  }, [])

  return {
    endpoints,
    loading,
    error,
    probe,
    refresh,
    save,
    remove,
    probeEndpoint,
    clearProbe: () => setProbe(null),
  }
}

export function parseModelConfigs(value: string): CustomEndpointModelConfig[] {
  return value
    .split(/\n|,/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
    .map((entry) => {
      const [id, ...modalities] = entry.split(":")
      const input = modalities
        .join(":")
        .split("+")
        .map((modality) => modality.trim())
        .filter((modality): modality is "text" | "image" => modality === "text" || modality === "image")
      return input.length > 0 ? { id: id ?? "", input } : (id ?? "")
    })
    .filter((entry) => typeof entry === "string" ? entry.length > 0 : entry.id.length > 0)
}

export function formatModelConfigs(models: CustomEndpoint["models"]): string {
  return models
    .map((model) => (model.input && model.input.length > 0 ? `${model.id}:${model.input.join("+")}` : model.id))
    .join("\n")
}
