import { z } from 'zod';
import type { WireJson, WsMethodName } from '@pialo/contracts';

import { PiHostError } from './errors.js';
import type { SessionTodoService } from './todos/store.js';

export const SESSION_TODOS_METHODS: ReadonlySet<WsMethodName> = new Set<WsMethodName>(['session.todosGet']);

const scope = z.object({
  directory: z.string().min(1),
  sessionId: z.string().min(1),
}).strict();

function parse<Schema extends z.ZodType>(schema: Schema, params: WireJson): z.infer<Schema> {
  const parsed = schema.safeParse(params);
  if (!parsed.success) {
    throw new PiHostError('INVALID_PARAMS', parsed.error.issues.map((issue) => issue.message).join('; '));
  }
  return parsed.data;
}

function wire<Value>(value: Value): WireJson {
  // SAFETY: a snapshot is assembled from contract values and JSON primitives, and JSON round-trips it unchanged.
  return JSON.parse(JSON.stringify(value)) as WireJson;
}

export interface SessionTodosRoutesDependencies {
  todoService: Pick<SessionTodoService, 'read'>;
}

export interface SessionTodosRoutes {
  handles: (method: WsMethodName) => boolean;
  handleRequest: (method: WsMethodName, params: WireJson) => Promise<WireJson>;
}

export function createSessionTodosRoutes(dependencies: SessionTodosRoutesDependencies): SessionTodosRoutes {
  return {
    handles: (method) => SESSION_TODOS_METHODS.has(method),
    handleRequest: async (method, params) => {
      if (method !== 'session.todosGet') throw new PiHostError('UNKNOWN_METHOD', `Unknown session todo method: ${String(method)}`);
      const input = parse(scope, params);
      return wire(await dependencies.todoService.read(input));
    },
  };
}
