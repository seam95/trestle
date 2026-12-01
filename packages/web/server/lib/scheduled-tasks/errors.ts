import { z } from 'zod';

export interface ControlErrorFields {
  message: string;
  statusCode: number;
  code?: string;
  task?: unknown;
  busy?: 'running' | 'queued';
}

export class PialoControlError extends Error {
  statusCode: number;
  code?: string;
  task?: unknown;
  busy?: 'running' | 'queued';

  constructor(
    message: string,
    statusCode = 500,
    options: { code?: string; task?: unknown; busy?: 'running' | 'queued' } = {},
  ) {
    super(message);
    this.name = 'PialoControlError';
    this.statusCode = statusCode;
    if (options.code !== undefined) this.code = options.code;
    if (options.task !== undefined) this.task = options.task;
    if (options.busy !== undefined) this.busy = options.busy;
  }
}

const controlErrorSchema = z.object({
  message: z.string(),
  statusCode: z.number(),
  code: z.string().optional(),
  task: z.unknown().optional(),
  busy: z.enum(['running', 'queued']).optional(),
}).passthrough();

export const controlErrorFields = (error: Error | null | undefined): ControlErrorFields | null => {
  if (!error) return null;
  const parsed = controlErrorSchema.safeParse({ ...error, message: error.message });
  if (!parsed.success) return null;
  const fields: ControlErrorFields = {
    message: parsed.data.message,
    statusCode: parsed.data.statusCode,
  };
  if (parsed.data.code !== undefined) fields.code = parsed.data.code;
  if (parsed.data.task !== undefined) fields.task = parsed.data.task;
  if (parsed.data.busy !== undefined) fields.busy = parsed.data.busy;
  return fields;
};
