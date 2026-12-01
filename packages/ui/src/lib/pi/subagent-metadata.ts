import { z } from "zod"

import type { Metadata } from "./model"

const optionalText = z.string().trim().min(1).optional().catch(undefined)

const subagentMetadataSchema = z
  .object({
    sessionID: optionalText,
    sessionId: optionalText,
    childSessionId: optionalText,
    executionId: optionalText,
    background: z.boolean().optional().catch(undefined),
    kind: z.enum(["subagent", "subsession"]).optional().catch(undefined),
  })
  .catch({})

export interface PiSubagentMetadata {
  childSessionId?: string
  executionId?: string
  background?: boolean
  kind?: "subagent" | "subsession"
}

export function piSubagentMetadata(metadata: Metadata | undefined): PiSubagentMetadata | null {
  const parsed = subagentMetadataSchema.parse(metadata ?? {})
  if (!parsed.childSessionId && parsed.background === undefined) return null
  const result: PiSubagentMetadata = {}
  if (parsed.childSessionId) result.childSessionId = parsed.childSessionId
  if (parsed.executionId) result.executionId = parsed.executionId
  if (parsed.background !== undefined) result.background = parsed.background
  if (parsed.kind !== undefined) result.kind = parsed.kind
  return result
}

export function subagentSessionId(metadata: Metadata | undefined): string | undefined {
  const parsed = subagentMetadataSchema.parse(metadata ?? {})
  return parsed.sessionID ?? parsed.sessionId ?? parsed.childSessionId
}
