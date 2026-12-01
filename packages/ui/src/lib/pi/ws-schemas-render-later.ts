import { z } from "zod"

import type { LaterRenderPage, RenderLaterChangedPush } from "@pialo/contracts"

const answerSchema = z.union([
  z.object({ answered: z.literal(true), summary: z.string(), data: z.json() }),
  z.object({ answered: z.literal(false), reason: z.literal("declined") }),
  z.object({ answered: z.literal(false), reason: z.literal("ui-not-drawn"), errors: z.array(z.string()) }),
])

export const laterRenderPageSchema: z.ZodType<LaterRenderPage> = z.object({
  sessionId: z.string().min(1),
  callId: z.string().min(1),
  directory: z.string(),
  title: z.string(),
  status: z.enum(["waiting", "answered", "declined", "not-drawn"]),
  delivered: z.boolean(),
  answer: answerSchema.optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
})

export const renderLaterChangedPushSchema: z.ZodType<RenderLaterChangedPush> = z.object({
  sessionId: z.string().min(1),
  callId: z.string().min(1),
  page: laterRenderPageSchema.nullable(),
})

export const renderLaterListResultSchema = z.object({ pages: z.array(laterRenderPageSchema) })

export const renderLaterAnswerResultSchema = z.object({
  page: laterRenderPageSchema,
  delivered: z.boolean(),
})
