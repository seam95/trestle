import type { FormRequest, Metadata } from "@/lib/pi/model"

export interface WebSearchResult {
  title?: string
  url?: string
  snippet?: string
  content?: string
}

export interface WebSearchOutput {
  provider?: string
  results: WebSearchResult[]
}

export function parseWebSearchOutput(value: unknown): WebSearchOutput | null {
  if (typeof value === "string") {
    try {
      return parseWebSearchOutput(JSON.parse(value))
    } catch {
      return null
    }
  }
  if (!value || typeof value !== "object") return null
  const record = value as Record<string, unknown>
  const results = Array.isArray(record.results) ? record.results : []
  return {
    provider: typeof record.provider === "string" ? record.provider : undefined,
    results: results.flatMap((entry) => {
      if (!entry || typeof entry !== "object") return []
      const result = entry as Record<string, unknown>
      return [{
        title: typeof result.title === "string" ? result.title : undefined,
        url: typeof result.url === "string" ? result.url : undefined,
        snippet: typeof result.snippet === "string" ? result.snippet : undefined,
        content: typeof result.content === "string" ? result.content : undefined,
      }]
    }),
  }
}

export function webSearchProviderOf(_metadata: Metadata | FormRequest | undefined): string | null {
  return null
}
