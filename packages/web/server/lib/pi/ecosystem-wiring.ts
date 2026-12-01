import { z } from 'zod';
import type { WireJson, WsMethodName } from '@pialo/contracts';

import { isRecord } from '../shared/object-guards.js';
import { PiHostError } from './errors.js';
import type { GovernanceRoutes } from './governance-routes.js';
import { GOVERNANCE_METHODS } from './governance-routes.js';
import type { ImportRoutes } from './import-routes.js';
import { IMPORT_METHODS } from './import-routes.js';
import type { McpRoutes } from './mcp-routes.js';
import { MCP_METHODS } from './mcp-routes.js';
import type { ResourcesRoutes } from './resources-routes.js';
import { RESOURCES_METHODS } from './resources-routes.js';
import type { SessionTodosRoutes } from './todos-routes.js';
import { SESSION_TODOS_METHODS } from './todos-routes.js';
import type { RenderHost } from './render-host.js';
import { SUBSESSIONS_METHODS, type SubsessionsRoutes } from './subsessions-routes.js';
import { SESSION_DELETION_METHODS, type SessionDeletionRequestContext, type SessionDeletionRoutes } from './session-deletion-routes.js';
import type { PiSessionManager } from './session-manager.js';
import type { WebUiRuntime } from './web-ui-context.js';

const extUiReply = z.object({
  id: z.string().min(1),
  value: z.union([z.string(), z.boolean(), z.null()]),
});

const respondToTool = z.object({
  sessionId: z.string().min(1),
  toolCallId: z.string().min(1),
  response: z.custom<Record<string, WireJson>>((value) => isRecord(value)),
});

const renderLaterList = z.object({ sessionId: z.string().min(1).optional() });

const renderLaterAnswer = z.object({
  sessionId: z.string().min(1),
  callId: z.string().min(1),
  summary: z.string().optional(),
  data: z.unknown().optional(),
  declined: z.boolean().optional(),
  notDrawn: z.object({ errors: z.array(z.string()) }).optional(),
});

export const ECOSYSTEM_METHODS: ReadonlySet<WsMethodName> = new Set<WsMethodName>([
  'session.extUiReply',
  'session.respondToTool',
  'render.laterList',
  'render.laterAnswer',
  ...MCP_METHODS,
  ...GOVERNANCE_METHODS,
  ...IMPORT_METHODS,
  ...RESOURCES_METHODS,
  ...SESSION_TODOS_METHODS,
  ...SESSION_DELETION_METHODS,
  ...SUBSESSIONS_METHODS,
]);

export interface EcosystemWiringDependencies {
  sessionManager: PiSessionManager;
  webUiRuntime: WebUiRuntime;
  renderHost?: RenderHost;
  mcpRoutes?: McpRoutes;
  governanceRoutes?: GovernanceRoutes;
  importRoutes?: ImportRoutes;
  resourcesRoutes?: ResourcesRoutes;
  todosRoutes?: SessionTodosRoutes;
  subsessionsRoutes?: SubsessionsRoutes;
  deletionRoutes?: SessionDeletionRoutes;
}

export interface EcosystemWiring {
  handles: (method: WsMethodName) => boolean;
  handleRequest: (
    method: WsMethodName,
    params: WireJson,
    context: SessionDeletionRequestContext,
  ) => Promise<WireJson>;
}

function parse<Schema extends z.ZodType>(schema: Schema, params: WireJson): z.infer<Schema> {
  const parsed = schema.safeParse(params);
  if (!parsed.success) {
    throw new PiHostError('INVALID_PARAMS', parsed.error.issues.map((issue) => issue.message).join('; '));
  }
  return parsed.data;
}

const wireResult = <Value>(value: Value): WireJson => {
  // SAFETY: the callers pass contract objects the wire carries as JSON.
  return JSON.parse(JSON.stringify(value)) as WireJson;
};

export function createEcosystemWiring(dependencies: EcosystemWiringDependencies): EcosystemWiring {
  return {
    handles: (method) => ECOSYSTEM_METHODS.has(method),
    handleRequest: async (method, params, context) => {
      const { clientKey } = context;
      if (dependencies.deletionRoutes?.handles(method) === true) {
        return dependencies.deletionRoutes.handleRequest(method, params, context);
      }
      if (dependencies.mcpRoutes?.handles(method) === true) {
        return dependencies.mcpRoutes.handleRequest(method, params, clientKey);
      }
      if (dependencies.governanceRoutes?.handles(method) === true) {
        return dependencies.governanceRoutes.handleRequest(method, params);
      }
      if (dependencies.importRoutes?.handles(method) === true) {
        return dependencies.importRoutes.handleRequest(method, params, clientKey);
      }
      if (dependencies.resourcesRoutes?.handles(method) === true) {
        return dependencies.resourcesRoutes.handleRequest(method, params);
      }
      if (dependencies.todosRoutes?.handles(method) === true) {
        return dependencies.todosRoutes.handleRequest(method, params);
      }
      if (dependencies.subsessionsRoutes?.handles(method) === true) {
        return dependencies.subsessionsRoutes.handleRequest(method, params);
      }
      switch (method) {
        case 'session.extUiReply': {
          const input = parse(extUiReply, params);
          return dependencies.webUiRuntime.reply(input);
        }
        case 'session.respondToTool': {
          const input = parse(respondToTool, params);
          return dependencies.sessionManager.respondToTool(
            input.sessionId,
            input.toolCallId,
            input.response,
          );
        }
        case 'render.laterList': {
          const input = parse(renderLaterList, params);
          const host = dependencies.renderHost;
          if (!host) throw new PiHostError('INVALID_PARAMS', 'Later pages are not available on this host');
          return wireResult({ pages: await host.listLaterPages(input.sessionId) });
        }
        case 'render.laterAnswer': {
          const input = parse(renderLaterAnswer, params);
          const host = dependencies.renderHost;
          if (!host) throw new PiHostError('INVALID_PARAMS', 'Later pages are not available on this host');
          const result = await host.answerLaterPage({
            sessionId: input.sessionId,
            callId: input.callId,
            ...(input.summary !== undefined && { summary: input.summary }),
            ...(input.data !== undefined && { data: input.data }),
            ...(input.declined !== undefined && { declined: input.declined }),
            ...(input.notDrawn !== undefined && { notDrawn: input.notDrawn }),
          });
          return wireResult({ page: result.page, delivered: result.delivered });
        }
        default:
          throw new PiHostError('UNKNOWN_METHOD', `Unknown ecosystem method: ${String(method)}`);
      }
    },
  };
}
