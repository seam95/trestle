import type { SessionStateRecord } from "@pialo/contracts"

import { toast } from "@/components/ui"
import { formatMessage, useI18nStore } from "@/lib/i18n"
import type { FormRequest } from "@/lib/pi/model"
import {
  clearAllPiPendingQuestions,
  clearPiPendingQuestions,
  replacePiPendingQuestions,
  setPiPendingQuestions,
  useGlobalBlockingRequestsStore,
  type BlockingPiQuestion,
} from "./global-blocking-requests"
import { isUiFocused } from "./surface-notifications"
import { getFormToastKey, notifyFormCreated, pendingFormToastIds } from "./sync-request-notifications"

const MAX_REMEMBERED_TITLES = 512
const rememberedTitles = new Map<string, string>()

const titleKey = (sessionId: string, toolCallId: string): string => `${sessionId}\n${toolCallId}`

const rememberTitle = (sessionId: string, toolCallId: string, title: string): void => {
  const trimmed = title.trim()
  if (trimmed.length === 0) return
  rememberedTitles.delete(titleKey(sessionId, toolCallId))
  rememberedTitles.set(titleKey(sessionId, toolCallId), trimmed)
  while (rememberedTitles.size > MAX_REMEMBERED_TITLES) {
    const oldest = rememberedTitles.keys().next()
    if (oldest.done) break
    rememberedTitles.delete(oldest.value)
  }
}

const titleOf = (sessionId: string, toolCallId: string): string => (
  rememberedTitles.get(titleKey(sessionId, toolCallId)) ?? ""
)

const forgetTitle = (sessionId: string, toolCallId: string): void => {
  rememberedTitles.delete(titleKey(sessionId, toolCallId))
}

const forgetSessionTitles = (sessionId: string): void => {
  const prefix = `${sessionId}\n`
  for (const key of rememberedTitles.keys()) {
    if (key.startsWith(prefix)) rememberedTitles.delete(key)
  }
}

const fallbackTitle = (): string => formatMessage(useI18nStore.getState().dictionary, "chat.formCard.inputNeeded")

const dismissQuestionToast = (sessionId: string, toolCallId: string): void => {
  const key = getFormToastKey(sessionId, toolCallId)
  if (!key || !pendingFormToastIds.delete(key)) return
  toast.dismiss(`form-${key}`)
}

export const forgetPiQuestionToast = (sessionId: string, toolCallId: string): void => {
  dismissQuestionToast(sessionId, toolCallId)
  forgetTitle(sessionId, toolCallId)
}

const notifyQuestion = (question: BlockingPiQuestion, directory: string): void => {
  if (!isUiFocused()) return
  const form: FormRequest = {
    id: question.id,
    sessionID: question.sessionID,
    title: question.title || fallbackTitle(),
    fields: [],
  }
  notifyFormCreated(form, directory)
}

const questionsOf = (record: SessionStateRecord): BlockingPiQuestion[] => {
  const input = record.state.needsInput
  if (!input || input.kind !== "tool-response") return []
  return [{
    id: input.toolCallId,
    sessionID: record.sessionId,
    title: titleOf(record.sessionId, input.toolCallId),
  }]
}

export const applyPiPendingQuestionState = (record: SessionStateRecord): readonly BlockingPiQuestion[] => {
  const next = questionsOf(record)
  const previous = setPiPendingQuestions(record.sessionId, record.directory, next)
  for (const question of next) {
    if (previous.some((entry) => entry.id === question.id)) continue
    notifyQuestion(question, record.directory)
  }
  const removed = previous.filter((question) => !next.some((entry) => entry.id === question.id))
  for (const question of removed) forgetPiQuestionToast(record.sessionId, question.id)
  return removed
}

export const applyPiPendingQuestionSnapshot = (
  records: readonly SessionStateRecord[],
  protectedSessionIds: ReadonlySet<string> = new Set(),
): readonly { sessionId: string; question: BlockingPiQuestion }[] => {
  const entries = records.map((record) => ({
    sessionId: record.sessionId,
    directory: record.directory,
    questions: questionsOf(record),
  }))
  const removed = replacePiPendingQuestions(entries, protectedSessionIds)
  for (const { sessionId, question } of removed) forgetPiQuestionToast(sessionId, question.id)
  return removed
}

export const rememberPiQuestionTitle = (sessionId: string, toolCallId: string, title: string): void => {
  rememberTitle(sessionId, toolCallId, title)
  const pending = useGlobalBlockingRequestsStore.getState().bySession.get(sessionId)
  const question = pending?.questions.find((entry) => entry.id === toolCallId)
  const trimmed = title.trim()
  if (!pending || !question || trimmed.length === 0 || question.title === trimmed) return
  setPiPendingQuestions(sessionId, pending.directory, pending.questions.map((entry) => (
    entry.id === toolCallId ? { ...entry, title: trimmed } : entry
  )))
}

export const forgetPiPendingQuestions = (sessionId: string): readonly BlockingPiQuestion[] => {
  const removed = clearPiPendingQuestions(sessionId)
  for (const question of removed) forgetPiQuestionToast(sessionId, question.id)
  forgetSessionTitles(sessionId)
  return removed
}

export const resetPiPendingQuestionsState = (): void => {
  for (const { sessionId, question } of clearAllPiPendingQuestions()) {
    dismissQuestionToast(sessionId, question.id)
  }
  rememberedTitles.clear()
}
