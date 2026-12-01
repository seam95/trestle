import type { JsonValue, ToolState } from "./model"
import type { ToolName } from "./tool-name"
import {
  renderPageInputSchema,
  spilledCallFields,
  pialoResultSchema,
  type RenderedPageShare,
} from "./tools"

const PIALO_RENDER_TOOL = "pialo_render"

const isRenderTool = (toolName: ToolName): boolean => toolName === PIALO_RENDER_TOOL

export type RenderedPageAsk =
  | { kind: "show" }
  | { kind: "waiting"; later?: true }
  | { kind: "answered"; summary: string; data: JsonValue; undelivered?: true }
  | { kind: "answered-in-chat" }
  | { kind: "chat-sent-earlier" }
  | { kind: "not-drawn"; undelivered?: true }
  | { kind: "declined"; undelivered?: true }
  | { kind: "unanswered" }
  | { kind: "later" }

const TITLE_ENTITIES = { amp: "&", lt: "<", gt: ">", quot: "\"", "#39": "'", apos: "'", nbsp: " " } as const
const RENDER_PAGE_MAX_TITLE_LENGTH = 120
const elementText = (html: string, pattern: RegExp): string => (pattern.exec(html)?.[1] ?? "")
  .replace(/<[^>]*>/g, " ")
  .replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (_, entity: keyof typeof TITLE_ENTITIES) => TITLE_ENTITIES[entity])
  .replace(/\s+/g, " ")
  .trim()
const pageTitleFromHtml = (html: string): string => (
  elementText(html, /<title\b[^>]*>([\s\S]*?)<\/title>/i)
  || elementText(html, /<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i)
).slice(0, RENDER_PAGE_MAX_TITLE_LENGTH).trim()

export function renderedPage(
  toolName: ToolName,
  state: ToolState,
): { html: string; ui?: string; title: string; ask: RenderedPageAsk; share?: RenderedPageShare } | null {
  if (!isRenderTool(toolName)) return null
  const parsed = renderPageInputSchema.parse(state.input ?? {})
  const spilled = spilledCallFields(state.input)
  const html = parsed.parameters?.html ?? parsed.html ?? spilled.html ?? ""
  const ui = parsed.parameters?.ui ?? parsed.ui ?? spilled.ui
  const page = ui?.trim() ? { html: "", ui } : html.trim() ? { html } : null
  if (!page) return null
  const title = (parsed.parameters?.title ?? parsed.title ?? spilled.title)?.trim() || pageTitleFromHtml(html)
  const share = parsed.parameters?.share ?? parsed.share ?? spilled.share
  if (share) {
    if (state.status !== "completed") return null
    const result = pialoResultSchema.parse(state.metadata ?? {}).pialo
    return result?.ok === true ? { ...page, title, ask: { kind: "show" }, share } : null
  }
  if ((parsed.parameters?.awaitAnswer ?? parsed.awaitAnswer ?? spilled.awaitAnswer) === true) {
    if (state.status === "running") return { ...page, title, ask: { kind: "waiting" } }
    if (state.status === "error") return { ...page, title, ask: { kind: "unanswered" } }
  }
  if (state.status !== "completed") return null
  const result = pialoResultSchema.parse(state.metadata ?? {}).pialo
  if (result?.ok !== true) return null
  const answer = result.answer
  if ((parsed.parameters?.answerLater ?? parsed.answerLater ?? spilled.answerLater) === true && !answer) return { ...page, title, ask: { kind: "later" } }
  if (answer?.answered === true) return { ...page, title, ask: { kind: "answered", summary: answer.summary, data: answer.data } }
  if (answer?.answered === false) {
    const kind = answer.reason === "chat-sent-earlier" ? "chat-sent-earlier"
      : answer.reason === "ui-not-drawn" ? "not-drawn"
        : answer.reason === "declined" ? "declined"
          : "answered-in-chat"
    return { ...page, title, ask: { kind } }
  }
  return { ...page, title, ask: { kind: "show" } }
}
