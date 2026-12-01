import type { SessionPinsRecord, SessionPinsUpdater } from './session-pins-store.js';

type InstructionEntryResult = Promise<void>;

export interface SessionInstructionEntries {
  put: (sessionId: string, directory: string, key: string, text: string) => InstructionEntryResult;
  remove: (sessionId: string, directory: string, key: string) => InstructionEntryResult;
}

export interface KnowledgeNote {
  id: string;
  body: string;
  createdAt: number;
}

export interface KnowledgePlan {
  id: string;
  title: string;
  body: string;
}

export interface MemoryTitle {
  title: string;
  createdAt: number;
  updatedAt?: number;
  flagged?: boolean;
}

export interface MemoryIndex {
  global: MemoryTitle[];
  project: MemoryTitle[];
  enabled?: boolean;
  complete?: boolean;
}

export interface MemoryIndexMeasurement {
  budget: number;
  used: number;
  omitted: number;
}

export interface SessionPins {
  notes: string[];
  plans: string[];
}

export interface Checkout {
  directory: string;
  branch: string;
  placeholder?: boolean;
}

export interface KnowledgeInput {
  notes: KnowledgeNote[];
  plans: KnowledgePlan[];
  memory: MemoryIndex;
  linking?: boolean;
  naming?: boolean;
  rendering?: boolean;
  secrets?: boolean;
  workflows?: boolean;
  checkout?: Checkout | null;
  responseStyleInstruction?: string | null | undefined;
  extensions?: string | undefined;
}

export interface KnowledgeEntries {
  'pialo.pinned': string;
  'pialo.memory': string;
  'pialo.guidance': string;
  'pialo.checkout'?: string;
  'pialo.response-style'?: string;
  'pialo.extensions'?: string;
}

export interface KnowledgeSummary {
  notes: Pick<KnowledgeNote, 'id' | 'body'>[];
  plans: Pick<KnowledgePlan, 'id' | 'title'>[];
  memory: { global: number; project: number };
}

export interface GuidanceOptions {
  linking: boolean;
  naming: boolean;
  rendering: boolean;
  secrets: boolean;
  workflows: boolean;
}

export interface SessionKnowledgeDependencies {
  projectContextRuntime: {
    readContext: (projectId: string) => Promise<{
      notes: KnowledgeNote[];
      plans: Pick<KnowledgePlan, 'id' | 'title'>[];
    }>;
    readPlan: (projectId: string, planId: string) => Promise<{ body: string } | null>;
  };
  sessionPinsStore: {
    get: (sessionId: string) => Promise<SessionPinsRecord | null>;
    update: (sessionId: string, update: SessionPinsUpdater) => Promise<SessionPinsRecord | null>;
  };
  agentMemoryRuntime?: {
    readAll: (projectId: string | null) => Promise<{
      global: MemoryTitle[];
      project: MemoryTitle[];
      globalFailed: boolean;
      projectFailed: boolean;
    }>;
  } | null;
  resolveProjectId?: (directory: string) => Promise<string | null>;
  resolveSessionDirectory: (sessionId: string, directory: string) => Promise<string | null>;
  isAgentMemoryEnabled?: () => Promise<boolean>;
  isMemoryToolAvailable?: () => Promise<boolean>;
  isSessionLinkingAvailable?: (() => boolean | Promise<boolean>) | null;
  isWorkNamingAvailable?: (directory: string) => boolean | Promise<boolean>;
  readCheckoutBranch?: ((directory: string) => string | null | Promise<string | null>) | null;
  readPlaceholderBranch?: ((directory: string, branch: string) => string | null | Promise<string | null>) | null;
  isPageRenderingAvailable?: () => boolean | Promise<boolean>;
  isSecretRequestAvailable?: () => boolean | Promise<boolean>;
  isWorkflowAvailable?: () => boolean | Promise<boolean>;
  instructionEntries?: SessionInstructionEntries | null;
}
