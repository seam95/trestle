import type { Server as HttpServer } from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';

import type { HostEnvironmentRuntime } from './host-env.js';
import type { createArchiveStore } from '../host-sessions/archive-store.js';
import { createSessionTitleStore } from '../host-sessions/session-title-store.js';
import type { createSessionMetadataStore } from '../host-sessions/session-metadata-store.js';
import { createPiHost, type PiHost, type PiHostOptions } from './server-wiring.js';
import type { SubsessionNewTaskPrompt } from '@pialo/contracts';
import type { WsUpgradeTunnelAuth } from '../security/ws-upgrade-auth.js';
import type { createProjectContextRuntime } from '../project-context/runtime.js';
import type { createSessionKnowledgeRuntime } from '../session-knowledge/runtime.js';
import type { createNotificationEmitterRuntime } from '../notifications/emitter-runtime.js';
import type { PialoEventClient } from '../server-frame/pialo-events-routes.js';
import { readSessionArchive } from './session-summary-state.js';
import type { createScheduledTaskService } from '../scheduled-tasks/service.js';
import { createKnowledgeExtension, type ShowPlanRequest } from './extensions/knowledge.js';
import { createScheduleExtension } from './extensions/schedule.js';
import { canonicalDirectoryPath } from '../fs/canonical-path.js';
import { createProjectIdFromPath } from '../projects/project-id.js';

export interface ProjectReference {
  id: string;
  path: string;
}

export interface KnowledgeProjectResolverDependencies {
  readProjects: () => Promise<readonly ProjectReference[]>;
  resolvePrimaryWorktreeRoot: (directory: string) => Promise<{ root: string } | null>;
  chatsRoots: readonly string[];
}

const normalizedPath = (value: string) => value.replace(/\\/g, '/').replace(/\/+$/, '');
const coversDirectory = (root: string, directory: string) => directory === root || directory.startsWith(`${root}/`);

export const createKnowledgeProjectResolver = (dependencies: KnowledgeProjectResolverDependencies) => (
  async (directory: string): Promise<string | null> => {
    const target = normalizedPath(directory);
    for (const chatsRoot of new Set(dependencies.chatsRoots)) {
      if (coversDirectory(normalizedPath(chatsRoot), target)) return createProjectIdFromPath(chatsRoot);
      const canonical = await canonicalDirectoryPath(chatsRoot, fs, path).catch(() => chatsRoot);
      if (coversDirectory(normalizedPath(canonical), target)) return createProjectIdFromPath(chatsRoot);
    }
    const projects = await dependencies.readProjects();
    const matchUnder = (candidate: string) => projects
      .filter((project) => coversDirectory(normalizedPath(project.path), candidate))
      .sort((left, right) => normalizedPath(right.path).length - normalizedPath(left.path).length)[0] ?? null;

    const direct = matchUnder(target);
    if (direct) return direct.id;
    const root = (await dependencies.resolvePrimaryWorktreeRoot(directory).catch(() => null))?.root;
    return root ? matchUnder(normalizedPath(root))?.id ?? null : null;
  }
);

export interface PiHostIntegrationDependencies {
  server: HttpServer;
  dataDir: string;
  appVersion: string;
  hostEnvironment: HostEnvironmentRuntime;
  validateDirectoryPath: PiHostOptions['validateDirectoryPath'];
  getUiAuthController: () => NonNullable<PiHostOptions['uiAuthController']> | null;
  tunnelAuthController: WsUpgradeTunnelAuth;
  isRequestOriginAllowed: PiHostOptions['isRequestOriginAllowed'];
  rejectWebSocketUpgrade: PiHostOptions['rejectWebSocketUpgrade'];
  getTrashFile: () => ((target: string) => Promise<void>) | null;
  onSessionState?: PiHostOptions['onSessionState'];
  onSessionDeleted?: PiHostOptions['onSessionDeleted'];
  sessionMetadataStore: Pick<
    ReturnType<typeof createSessionMetadataStore>,
    'get' | 'setSessionMetadata' | 'setSessionMetadataIfCurrent' | 'updateSessionMetadata'
  >;
  sessionArchive: Pick<ReturnType<typeof createArchiveStore>, 'load' | 'getAll'>;
  extraExtensionFactories?: PiHostOptions['extraExtensionFactories'];
  sessionKnowledgeRuntime: Pick<ReturnType<typeof createSessionKnowledgeRuntime>, 'buildPromptInjection'>;
  projectContextRuntime: ReturnType<typeof createProjectContextRuntime>;
  resolveKnowledgeProjectId: (directory: string) => Promise<string | null>;
  isSessionInProject: (sessionId: string, projectId: string) => Promise<boolean>;
  isKnowledgeToolEnabled?: () => Promise<boolean>;
  isScheduleToolEnabled?: () => Promise<boolean>;
  isBackgroundCommandsToolEnabled?: () => Promise<boolean>;
  isTodosToolEnabled?: () => Promise<boolean>;
  isRenderToolEnabled?: () => Promise<boolean>;
  getSubsessionNewTaskPrompt?: () => Promise<SubsessionNewTaskPrompt>;
  showPlan?: (request: ShowPlanRequest) => number;
  scheduledTaskService: Pick<
    ReturnType<typeof createScheduledTaskService>,
    'resolveProjectID' | 'list' | 'upsert' | 'remove' | 'run'
  >;
  log?: { warn: (message: string, error?: Error) => void };
}

export interface PlanShowerDependencies {
  getClients: () => Set<PialoEventClient>;
  writeSseEvent: ReturnType<typeof createNotificationEmitterRuntime>['writeSseEvent'];
}

export const createPlanShower = ({ getClients, writeSseEvent }: PlanShowerDependencies) =>
  (request: ShowPlanRequest): number => {
    let delivered = 0;
    for (const client of getClients()) {
      try {
        writeSseEvent(client, { type: 'pialo:plan-open-request', properties: request });
        delivered += 1;
      } catch {
        getClients().delete(client);
      }
    }
    return delivered;
  };

const integrationLogger = (prefix: string, log: PiHostIntegrationDependencies['log']) => log ?? {
  warn: (message: string, error?: Error) => {
    console.warn(`[${prefix}] ${message}${error ? ` (${error.message})` : ''}`);
  },
};

export const createPiHostIntegrations = (dependencies: PiHostIntegrationDependencies) => ({
  createHost: (): PiHost => {
    const uiAuthController = dependencies.getUiAuthController();
    if (!uiAuthController) throw new Error('UI auth controller is not ready');
    const trashFile = dependencies.getTrashFile();
    const log = integrationLogger('pi-knowledge', dependencies.log);
    const options: PiHostOptions = {
      server: dependencies.server,
      dataDir: dependencies.dataDir,
      appVersion: dependencies.appVersion,
      hostEnvironment: dependencies.hostEnvironment,
      validateDirectoryPath: dependencies.validateDirectoryPath,
      uiAuthController,
      tunnelAuthController: dependencies.tunnelAuthController,
      isRequestOriginAllowed: dependencies.isRequestOriginAllowed,
      rejectWebSocketUpgrade: dependencies.rejectWebSocketUpgrade,
      readArchivedSessions: readSessionArchive(dependencies.sessionArchive),
    };
    if (trashFile) options.trashFile = trashFile;
    if (dependencies.onSessionState) options.onSessionState = dependencies.onSessionState;
    if (dependencies.onSessionDeleted) options.onSessionDeleted = dependencies.onSessionDeleted;
    if (dependencies.isTodosToolEnabled) options.isTodosToolEnabled = dependencies.isTodosToolEnabled;
    if (dependencies.isRenderToolEnabled) options.isRenderToolEnabled = dependencies.isRenderToolEnabled;
    if (dependencies.isBackgroundCommandsToolEnabled) options.isBackgroundCommandsToolEnabled = dependencies.isBackgroundCommandsToolEnabled;
    if (dependencies.getSubsessionNewTaskPrompt) options.getSubsessionNewTaskPrompt = dependencies.getSubsessionNewTaskPrompt;
    options.sessionTitleStore = createSessionTitleStore(dependencies.sessionMetadataStore);
    options.sessionMetadataStore = dependencies.sessionMetadataStore;
    options.extraExtensionFactories = (sessionId, directory) => [
      { name: 'pialo-knowledge', hidden: true, factory: createKnowledgeExtension(knowledgeDependencies(sessionId, directory, dependencies, log)) },
      { name: 'pialo-schedule', hidden: true, factory: createScheduleExtension(scheduleDependencies(directory, dependencies)) },
      ...(dependencies.extraExtensionFactories?.(sessionId, directory) ?? []),
    ];
    const host = createPiHost(options);
    host.attachWebSocket(dependencies.server);
    return host;
  },
});

const knowledgeDependencies = (
  sessionId: string,
  directory: string,
  dependencies: PiHostIntegrationDependencies,
  log: NonNullable<PiHostIntegrationDependencies['log']>,
): Parameters<typeof createKnowledgeExtension>[0] => {
  const knowledge: Parameters<typeof createKnowledgeExtension>[0] = {
    sessionId,
    directory,
    sessionKnowledgeRuntime: dependencies.sessionKnowledgeRuntime,
    projectContextRuntime: dependencies.projectContextRuntime,
    resolveKnowledgeProjectId: dependencies.resolveKnowledgeProjectId,
    isSessionInProject: dependencies.isSessionInProject,
    log,
  };
  if (dependencies.isKnowledgeToolEnabled) knowledge.isEnabled = dependencies.isKnowledgeToolEnabled;
  if (dependencies.showPlan) knowledge.showPlan = dependencies.showPlan;
  return knowledge;
};

const scheduleDependencies = (
  directory: string,
  dependencies: PiHostIntegrationDependencies,
): Parameters<typeof createScheduleExtension>[0] => {
  const schedule: Parameters<typeof createScheduleExtension>[0] = {
    directory,
    scheduledTaskService: dependencies.scheduledTaskService,
    log: integrationLogger('pi-schedule', dependencies.log),
  };
  if (dependencies.isScheduleToolEnabled) schedule.isEnabled = dependencies.isScheduleToolEnabled;
  return schedule;
};

export const createPiHostFactory = ({ onCreate, ...dependencies }: Omit<PiHostIntegrationDependencies, 'server'> & { onCreate?: () => void }) => (
  (server: HttpServer): PiHost => {
    onCreate?.();
    return createPiHostIntegrations({ ...dependencies, server }).createHost();
  }
);
