import { z } from "zod"

import type { SessionTodoItem, SessionTodosChangedPush, SessionTodosSnapshot } from "@pialo/contracts"

const itemSchema: z.ZodType<SessionTodoItem> = z.object({
  content: z.string().min(1),
  status: z.enum(["pending", "in_progress", "completed"]),
  activeForm: z.string().min(1),
})

export const sessionTodosSnapshotSchema: z.ZodType<SessionTodosSnapshot> = z.object({
  revision: z.number().int().nonnegative().safe(),
  todos: z.array(itemSchema),
})

const scope = { directory: z.string().min(1), sessionId: z.string().min(1) }

export const sessionTodosChangedPushSchema: z.ZodType<SessionTodosChangedPush> = z.object({
  ...scope,
  revision: z.number().int().nonnegative().safe(),
  todos: z.array(itemSchema),
})
