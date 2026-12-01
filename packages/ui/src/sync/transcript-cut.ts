import type { Message } from "@/lib/pi/model"
import { piClient } from "@/lib/pi/client"
import { getRuntimeKey } from "@/lib/runtime-switch"

type ForkSessionOptions = NonNullable<Parameters<typeof piClient.forkSession>[1]>

export async function forkAtTranscriptCut(
  sessionID: string,
  entryID: string,
  directory: string | null | undefined,
  expectedRuntimeKey: string,
  title?: string,
) {
  if (getRuntimeKey() !== expectedRuntimeKey) throw new Error("runtime changed")
  const input: ForkSessionOptions = { entryId: entryID }
  if (directory !== undefined) input.directory = directory
  if (title !== undefined) input.title = title
  return piClient.forkSession(sessionID, input)
}

const TERMINAL_ASSISTANT_FINISHES: ReadonlySet<string> = new Set([
  "stop",
  "length",
  "error",
  "content-filter",
])

export const isCompletedAssistantFinish = (finish: string | undefined, completed: number | undefined): boolean =>
  finish !== "tool-calls"
  && (completed !== undefined || (finish !== undefined && TERMINAL_ASSISTANT_FINISHES.has(finish)))

export const isCompletedAssistantReply = (message: Message): boolean =>
  message.role === "assistant"
  && isCompletedAssistantFinish(message.finish, message.time.completed)

export function transcriptCutForMessage(messages: readonly Message[], messageID: string): string {
  const index = messages.findIndex((message) => message.id === messageID)
  if (messages[index]?.role !== "user") return messageID
  let first = index
  while (first > 0 && messages[first - 1].role === "synthetic") first -= 1
  return first >= 0 ? messages[first].id : messageID
}
