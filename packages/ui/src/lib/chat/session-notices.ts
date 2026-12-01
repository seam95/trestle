
import { z } from "zod"

import { readContextPart } from "@/lib/messages/contextParts"

import { readShellCancellation, readShellCompletion } from "@/lib/chat/background-shell"
import { readDispatchedSessionResult } from "@/lib/chat/dispatched-session"
import type { Message, Metadata, Part, ToolPart } from "@/lib/pi/model"
import { isSubagentCancellationNote, readSubagentRun } from "@/lib/chat/subagent-run"

export type SessionNotice =
  | { kind: "plugin"; label: string; text: string }
  | { kind: "restart"; text: string }
  | { kind: "command-failed"; command: string; text: string }
  | { kind: "moved"; folder: string | null; text: string }

const HIDDEN_DESCRIPTIONS = new Set(["ACP embedded context"])

const restartSchema = z.object({ notice: z.literal("restart") })
const instructionsLoadedSchema = z.object({ instruction: z.object({ paths: z.array(z.string()) }) })
const failedCommandSchema = z.object({ source: z.literal("shell"), state: z.literal("error") })

const instructionsUpdatedSchema = z.object({ notice: z.literal("instructions"), instructionSources: z.array(z.string()) })
const ENVIRONMENT_SOURCE = "core/environment"
const WORKING_DIRECTORY_LINE = /^\s*Working directory: (.+)$/m

const readMove = (message: Extract<Message, { role: "system" }>): SessionNotice | undefined => {
  const parsed = instructionsUpdatedSchema.safeParse(message.metadata ?? {})
  if (!parsed.success || !parsed.data.instructionSources.includes(ENVIRONMENT_SOURCE)) return undefined
  const folder = message.text.match(WORKING_DIRECTORY_LINE)?.[1]?.trim() || null
  return { kind: "moved", folder, text: message.text }
}

export function readSessionNotice(message: Message): SessionNotice | undefined {
  if (message.role === "system") return readMove(message)
  if (message.role !== "synthetic") return undefined
  const description = message.description?.trim()
  if (!description) return undefined
  const metadata = message.metadata ?? {}
  if (readContextPart({ type: "text", metadata: message.metadata })) return undefined
  if (readSubagentRun(message) || readDispatchedSessionResult(message)) return undefined
  if (readShellCompletion(message) || readShellCancellation(message) || isSubagentCancellationNote(message)) return undefined
  if (HIDDEN_DESCRIPTIONS.has(description) || instructionsLoadedSchema.safeParse(metadata).success) return undefined
  const text = message.text
  if (restartSchema.safeParse(metadata).success) return { kind: "restart", text }
  if (failedCommandSchema.safeParse(metadata).success) return { kind: "command-failed", command: description, text }
  return { kind: "plugin", label: description, text }
}


const SESSION_NOTICE_TOOL = "pialo-session-notice"

const NOTICE_METADATA_KEY = "pialoSessionNotice"

const noticeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("plugin"), label: z.string(), text: z.string() }),
  z.object({ kind: z.literal("restart"), text: z.string() }),
  z.object({ kind: z.literal("command-failed"), command: z.string(), text: z.string() }),
  z.object({ kind: z.literal("moved"), folder: z.string().nullable(), text: z.string() }),
])

const noticePartMetadataSchema = z.object({ [NOTICE_METADATA_KEY]: noticeSchema })

export type SessionNoticePlacement = "before" | "after"

const PLACEMENT_METADATA_KEY = "pialoSessionNoticePlacement"

const placementMetadataSchema = z.object({ [PLACEMENT_METADATA_KEY]: z.enum(["before", "after"]) })

export function sessionNoticePart(
  message: Message,
  notice: SessionNotice,
  ownerMessageID: string,
  placement: SessionNoticePlacement,
): ToolPart {
  const created = message.time.created
  return {
    id: `notice:${message.id}`,
    sessionID: message.sessionID,
    messageID: ownerMessageID,
    type: "tool",
    callID: message.id,
    tool: SESSION_NOTICE_TOOL,
    state: {
      status: "completed",
      input: {},
      output: notice.text,
      metadata: { [NOTICE_METADATA_KEY]: notice, [PLACEMENT_METADATA_KEY]: placement } satisfies Metadata,
      time: { start: created, end: created },
    },
  }
}

export function readSessionNoticePart(part: ToolPart): SessionNotice | undefined {
  if (part.tool !== SESSION_NOTICE_TOOL || part.state.status !== "completed") return undefined
  const parsed = noticePartMetadataSchema.safeParse(part.state.metadata ?? {})
  return parsed.success ? parsed.data[NOTICE_METADATA_KEY] : undefined
}

export const isSessionNoticePart = (part: Part): boolean => part.type === "tool" && part.tool === SESSION_NOTICE_TOOL

export function sessionNoticePlacement(part: Part): SessionNoticePlacement | undefined {
  if (!isSessionNoticePart(part) || part.type !== "tool" || part.state.status !== "completed") return undefined
  const parsed = placementMetadataSchema.safeParse(part.state.metadata ?? {})
  return parsed.success ? parsed.data[PLACEMENT_METADATA_KEY] : undefined
}
