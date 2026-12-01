import { z } from 'zod';

const gitLogEntrySchema = z.object({
  hash: z.string(), date: z.string(), message: z.string(), refs: z.string(), body: z.string(),
  author_name: z.string(), author_email: z.string(), filesChanged: z.number(),
  insertions: z.number(), deletions: z.number(), parents: z.array(z.string()),
});

export const gitLogSchema = z.object({
  all: z.array(gitLogEntrySchema),
  latest: gitLogEntrySchema.nullable(),
  total: z.number(),
  hasMore: z.boolean().optional(),
  nextCursor: z.string().optional(),
});

export interface GitLogEntry {
  hash: string;
  date: string;
  message: string;
  refs: string;
  body: string;
  author_name: string;
  author_email: string;
  filesChanged: number;
  insertions: number;
  deletions: number;
  parents: string[];
}

export interface GitLogResponse {
  all: GitLogEntry[];
  latest: GitLogEntry | null;
  total: number;
  hasMore?: boolean;
  nextCursor?: string;
}

export interface GitLogOptions {
  maxCount?: number;
  from?: string;
  to?: string;
  file?: string;
  all?: boolean;
  query?: string;
  ref?: string;
  author?: string;
  path?: string;
  since?: string;
  until?: string;
  noMerges?: boolean;
  cursor?: string;
  signal?: AbortSignal;
}

export const buildGitLogQuery = (options: GitLogOptions) => ({
  maxCount: options.maxCount,
  from: options.from,
  to: options.to,
  file: options.file,
  all: options.all ? 'true' : undefined,
  query: options.query || undefined,
  ref: options.ref || undefined,
  author: options.author || undefined,
  path: options.path || undefined,
  since: options.since || undefined,
  until: options.until || undefined,
  noMerges: options.noMerges ? 'true' : undefined,
  cursor: options.cursor,
});
