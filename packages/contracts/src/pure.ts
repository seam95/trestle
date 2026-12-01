import type {
  RefImage,
  SessionState,
  WireImage,
  WireModel,
} from "./piProtocol.js";

const NON_EXECUTABLE_TOOL_CALL_STOP_REASONS: ReadonlySet<string> = new Set([
  "error",
  "aborted",
  "length",
  "deferred",
]);

export const SESSION_TITLE_MAX_LENGTH = 80;

export const SKILL_IMPORT_SLUG_MAX_LENGTH = 64;

export function skillImportSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .replace(/-+$/, "")
    .slice(0, SKILL_IMPORT_SLUG_MAX_LENGTH);
}

const FORK_TITLE_SUFFIX = " (fork)";

export function resolveForkTitle(
  explicitTitle?: string,
  sourceTitle?: string,
): string | undefined {
  const explicit = explicitTitle?.trim();
  if (explicit) return explicit;
  const source = sourceTitle?.trim();
  if (!source) return undefined;
  return source.endsWith(FORK_TITLE_SUFFIX) ? source : `${source}${FORK_TITLE_SUFFIX}`;
}

export function sameModel(
  left: Pick<WireModel, "provider" | "id"> | null | undefined,
  right: Pick<WireModel, "provider" | "id"> | null | undefined,
): boolean {
  return !!left && !!right && left.provider === right.provider && left.id === right.id;
}

export function isRefImage(image: WireImage): image is RefImage {
  return "ref" in image;
}

export function isSessionWorking(state: SessionState): boolean {
  return state.execution === "running" || state.backgroundWork;
}

export function canMarkCompletionUnread(state: SessionState): boolean {
  return (
    !isSessionWorking(state) &&
    state.needsInput === null &&
    state.completion !== null &&
    state.completion.outcome !== "cancelled" &&
    !state.completionUnread
  );
}

export function assistantToolCallsAreExecutable(stopReason: string | undefined): boolean {
  return stopReason === undefined || !NON_EXECUTABLE_TOOL_CALL_STOP_REASONS.has(stopReason);
}

export function normalizeSessionTitle(title: string): string | null {
  const normalized = title.replace(/[\r\n]+/g, " ").trim();
  return normalized.length > 0 && normalized.length <= SESSION_TITLE_MAX_LENGTH ? normalized : null;
}

export function isRetriedAttempt(
  messages: readonly { role: string; stopReason?: string }[],
  index: number,
): boolean {
  const message = messages[index];
  if (message?.role !== "assistant" || message.stopReason !== "error") return false;
  return messages[index + 1]?.role === "assistant";
}

export function base64EncodedLength(byteLength: number): number {
  return Math.ceil(byteLength / 3) * 4;
}
