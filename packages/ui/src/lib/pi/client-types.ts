import type { FormRequest, Message, Metadata, Part, PermissionRequest } from "./model"

export type DirectoryAvailability = "available" | "missing" | "not-directory" | "permission-denied" | "unknown"

export type PiHealthProbe = "healthy" | "unhealthy" | "unreachable"

export class PiApiError extends Error {
  readonly operation: string
  readonly status: number | undefined
  readonly code: string | undefined
  readonly tag: string | undefined
  readonly detail: string | undefined
  readonly ref: string | undefined

  constructor(operation: string, message: string, options?: { status?: number; code?: string; tag?: string; detail?: string; ref?: string }) {
    super(message)
    this.name = "PiApiError"
    this.operation = operation
    this.status = options?.status
    this.code = options?.code
    this.tag = options?.tag
    this.detail = options?.detail
    this.ref = options?.ref
  }
}

export type SkillMentions = { names: string[]; instructionFor: (names: string[]) => string | null }

export type SyntheticContextInput = { text?: string; modelText?: string; metadata?: Metadata }

export type PendingInboxMessage = { info: Message; parts: Part[] | null }

export interface PiSessionStatusSnapshot {
  serverTime: number
  sessions: Record<string, { status: "idle" | "busy" | "retry"; lastUpdateAt: number; turnStartedAt?: number }>
  pending?: Record<string, { permissions: PermissionRequest[]; forms: FormRequest[] }>
  context?: Record<string, { state: "measured"; tokens: number } | { state: "compacted" }>
}

export function normalizePiError(operation: string, error: unknown): PiApiError {
  if (error instanceof PiApiError) return error
  const record = error !== null && typeof error === "object" ? error as Record<string, unknown> : null
  const tag = typeof record?._tag === "string" ? record._tag : undefined
  const status = typeof record?.status === "number"
    ? record.status
    : tag === "FormAlreadySettledError" || tag === "SessionBusyError"
      ? 409
      : undefined
  const message = typeof record?.message === "string"
    ? record.message
    : error instanceof Error
      ? error.message
      : String(error)
  return new PiApiError(operation, message, { status, tag, detail: message })
}

export function isPiNotFound(error: unknown): boolean {
  return (error instanceof PiApiError && error.status === 404)
    || (error !== null && typeof error === "object" && "status" in error && error.status === 404)
}
