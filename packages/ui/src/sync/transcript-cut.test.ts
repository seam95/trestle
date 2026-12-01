import { expect, test } from "bun:test"

import type { Message } from "@/lib/pi/model"

import { isCompletedAssistantReply } from "./transcript-cut"

const message = (
  id: string,
  role: Message["role"],
  options: { completed?: number; finish?: "stop" | "tool-calls" } = {},
): Message => {
  // SAFETY: the reply rule reads only role, finish and the time slice.
  return {
    id,
    role,
    sessionID: "session",
    finish: options.finish,
    time: options.completed === undefined ? { created: 1 } : { created: 1, completed: options.completed },
  } as Message
}

test("a completed assistant reply includes a persisted terminal finish", () => {
  expect(isCompletedAssistantReply(message("answer", "assistant", { completed: 2, finish: "stop" }))).toBe(true)
  expect(isCompletedAssistantReply(message("answer", "assistant", { completed: 2 }))).toBe(true)
  expect(isCompletedAssistantReply(message("history", "assistant", { finish: "stop" }))).toBe(true)
  expect(isCompletedAssistantReply(message("step", "assistant", { completed: 2, finish: "tool-calls" }))).toBe(false)
  expect(isCompletedAssistantReply(message("history-step", "assistant", { finish: "tool-calls" }))).toBe(false)
  expect(isCompletedAssistantReply(message("live", "assistant"))).toBe(false)
  expect(isCompletedAssistantReply(message("prompt", "user", { completed: 2 }))).toBe(false)
})
