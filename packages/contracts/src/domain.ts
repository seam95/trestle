import type { ModelRef, SessionState, ThinkingLevel, WireModel } from "./piProtocol.js";

export type WireJson =
  | null
  | undefined
  | boolean
  | number
  | string
  | WireJson[]
  | { [key: string]: WireJson };

export type HostPlatform = "darwin" | "win32" | "linux";

export type ProviderAuthKind = "oauth" | "api-key" | "env" | "central" | "other";

export type CacheWarmingMode = "off" | "streaming" | "idle";

export interface ProviderWarning {
  code: string;
  message: string;
}

export interface ProviderStatus {
  id: string;
  name: string;
  authKind: ProviderAuthKind;
  configured: boolean;
  oauth: boolean;
  apiKey: boolean;
  loginSupported: boolean;
  methods: ProviderLoginMethod[];
  detail?: string;
  defaultModel?: ModelRef;
}

export interface ProviderStatusReport {
  providers: ProviderStatus[];
}

export type ProviderLoginMethod = "oauth" | "api_key";

export type ProviderLoginPrompt =
  | { type: "text" | "secret" | "manual_code"; message: string; placeholder?: string }
  | {
      type: "select";
      message: string;
      options: Array<{ id: string; label: string; description?: string }>;
    };

export interface ProviderLoginState {
  loginId: string;
  provider: string;
  method: ProviderLoginMethod;
  status: "pending" | "completed" | "failed" | "cancelled";
  prompt?: ProviderLoginPrompt;
  message?: string;
  error?: string;
  authUrl?: string;
  deviceCode?: string;
}

export type CustomEndpointInputModality = "text" | "image";

export interface CustomEndpointModel {
  id: string;
  name?: string;
  input?: CustomEndpointInputModality[];
}

export type CustomEndpointModelConfig = string | CustomEndpointModel;

export interface CustomEndpoint {
  id: string;
  name: string;
  baseUrl: string;
  api: "openai-responses" | "openai-completions" | "anthropic-messages";
  hasApiKey: boolean;
  models: CustomEndpointModel[];
}

export interface CustomEndpointInput {
  id?: string;
  name: string;
  baseUrl: string;
  api: CustomEndpoint["api"];
  apiKey?: string;
  models?: CustomEndpointModelConfig[];
}

export interface CustomEndpointProbeResult {
  ok: boolean;
  models: string[];
  error?: string;
}

export interface ModelContextEntry {
  provider: string;
  id: string;
  contextWindow: number;
  override: number | null;
}

export interface ModelFallbackEntry {
  provider: string;
  id: string;
  allowedFallbackModels: string[];
}

export interface ModelContextSettings {
  models: ModelContextEntry[];
  fallbacks: ModelFallbackEntry[];
}

export interface HostEnvironmentVariable {
  name: string;
  value: string;
}

export interface HostEnvironment {
  agentDir?: string;
  vars: HostEnvironmentVariable[];
}

export interface HostEnvironmentStoredView {
  agentDir?: string;
  varNames: string[];
}

export interface HostEnvironmentUpdate {
  agentDir?: string | null;
  set?: HostEnvironmentVariable[];
  unset?: string[];
}

export type HostEnvironmentIssue =
  | { field: "agentDir"; code: "notAbsolute" | "notDirectory" | "notFound" }
  | { field: "var"; index: number; code: "invalidName" | "reserved" | "duplicate" };

export interface HostEnvironmentStatus {
  stored: HostEnvironmentStoredView;
  restartRequired: boolean;
  launchOverridden: string[];
  effectiveAgentDir: string;
}

export type HostEnvironmentUpdateResult =
  | { ok: true; status: HostEnvironmentStatus }
  | { ok: false; issues: HostEnvironmentIssue[] };

export interface SessionStateRecord {
  sessionId: string;
  directory: string;
  projectId?: string;
  state: SessionState;
  lastActivityAt: number;
  turnStartedAt?: number;
}

export interface ServerWelcome {
  protocolVersion: number;
  hostInstanceId: string;
  hostPlatform: HostPlatform;
  appVersion?: string;
  safeReplay?: true;
}

export interface CacheWarmingSetting {
  mode: CacheWarmingMode;
  configured: boolean;
}

export interface HostDefaultModelSetting {
  configured: boolean;
  model: ModelRef | null;
  thinkingLevel: ThinkingLevel | null;
}

export interface HostDefaultModelUpdate {
  model?: ModelRef | null;
  thinkingLevel?: ThinkingLevel | null;
  legacy?: { model: ModelRef; thinkingLevel?: ThinkingLevel };
}

export type PiTransportSetting = "auto" | "sse" | "websocket" | "websocket-cached";

export type PiQueueDeliveryMode = "one-at-a-time" | "all";

export interface PiCompactionSetting {
  enabled: boolean;
  reserveTokens: number;
  keepRecentTokens: number;
}

export interface PiRetrySetting {
  enabled: boolean;
  maxRetries: number;
}

export interface HostPiSettings {
  transport: PiTransportSetting;
  steeringMode: PiQueueDeliveryMode;
  followUpMode: PiQueueDeliveryMode;
  compaction: PiCompactionSetting;
  retry: PiRetrySetting;
  modelThinkingLevels: Record<string, ThinkingLevel>;
  shellPath: string | null;
  npmCommand: string[] | null;
  codemodeEnabled: boolean;
}

export interface HostPiSettingsUpdate {
  transport?: PiTransportSetting;
  steeringMode?: PiQueueDeliveryMode;
  followUpMode?: PiQueueDeliveryMode;
  compaction?: Partial<PiCompactionSetting>;
  retry?: Partial<PiRetrySetting>;
  modelThinkingLevels?: Record<string, ThinkingLevel | null>;
  shellPath?: string | null;
  npmCommand?: string[] | null;
  codemodeEnabled?: boolean;
}

export interface SessionCreateOptions {
  model?: ModelRef;
  thinkingLevel?: ThinkingLevel;
}

export type WireModelSnapshot = WireModel;
