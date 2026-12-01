import { z } from "zod"

import type {
  SubagentExecutionRef,
  SubagentExecutionResult,
  SubagentExecutionSummary,
  WireSubagentSummary,
} from "@pialo/contracts"

export const subagentStatusSchema = z.enum(["queued", "running", "completed", "failed", "stopped", "interrupted"])

export const subagentStoppedBySchema = z.enum(["agent", "user", "system"])

export const subagentWorktreeSchema = z.object({
  path: z.string(),
  branch: z.string().nullable(),
  baseCommit: z.string(),
  status: z.enum(["active", "kept", "cleaned"]),
})

const modelRefSchema = z.object({
  provider: z.string().min(1),
  id: z.string().min(1),
})

const thinkingLevelSchema = z.enum(["off", "minimal", "low", "medium", "high", "xhigh", "max"])

export const subagentExecutionSummarySchema = z.object({
  executionId: z.string().optional(),
  status: subagentStatusSchema,
  startedAt: z.number(),
  endedAt: z.number().optional(),
  cost: z.number().optional(),
  tokens: z.number().optional(),
  error: z.string().optional(),
  stoppedBy: subagentStoppedBySchema.optional(),
  toolUses: z.number().optional(),
  durationMs: z.number().optional(),
}) satisfies z.ZodType<SubagentExecutionSummary>

export const subagentExecutionResultSchema = z.object({
  childSessionId: z.string(),
  role: z.string(),
  description: z.string(),
  execution: subagentExecutionSummarySchema,
  report: z.string(),
  name: z.string().optional(),
  worktree: subagentWorktreeSchema.optional(),
}) satisfies z.ZodType<SubagentExecutionResult>

export const subagentExecutionRefSchema = z.object({
  kind: z.literal("subagent"),
  childSessionId: z.string(),
  executionId: z.string(),
  status: subagentStatusSchema,
}) satisfies z.ZodType<SubagentExecutionRef>

export const subagentSummarySchema = z.object({
  childSessionId: z.string(),
  role: z.string(),
  model: modelRefSchema.optional(),
  thinking: thinkingLevelSchema.optional(),
  description: z.string(),
  status: subagentStatusSchema,
  startedAt: z.number(),
  endedAt: z.number().optional(),
  cost: z.number().optional(),
  tokens: z.number().optional(),
  error: z.string().optional(),
  executionId: z.string().optional(),
  promotedSessionId: z.string().optional(),
  name: z.string().optional(),
  stoppedBy: subagentStoppedBySchema.optional(),
  toolUses: z.number().optional(),
  durationMs: z.number().optional(),
  contextMode: z.enum(["fresh", "fork"]).optional(),
  worktree: subagentWorktreeSchema.optional(),
}) satisfies z.ZodType<WireSubagentSummary>
