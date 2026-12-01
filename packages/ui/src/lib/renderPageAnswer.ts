import type { WireJson } from '@pialo/contracts'

import { piClient } from '@/lib/pi/client'

export interface RenderPageAnswerRequest {
  sessionId: string
  callId: string
  later?: boolean
  summary?: string
  data?: WireJson
  declined?: boolean
  notDrawn?: { errors: string[] }
}

export interface RenderPageAnswerResult {
  ok: boolean
  delivered: boolean
  error?: string
}

export const pageAnswerResponse = (request: RenderPageAnswerRequest) => {
  if (request.notDrawn) return { notDrawn: { errors: request.notDrawn.errors } }
  if (request.declined) return { declined: true }
  return { summary: request.summary ?? '', data: request.data ?? null }
}

export async function answerRenderedPage(request: RenderPageAnswerRequest): Promise<RenderPageAnswerResult> {
  try {
    if (request.later === true) {
      const result = await piClient.answerLaterRenderPage({
        sessionId: request.sessionId,
        callId: request.callId,
        ...(request.summary !== undefined && { summary: request.summary }),
        ...(request.data !== undefined && { data: request.data }),
        ...(request.declined !== undefined && { declined: request.declined }),
        ...(request.notDrawn !== undefined && { notDrawn: request.notDrawn }),
      })
      return { ok: true, delivered: result.delivered }
    }
    const handled = await piClient.respondToTool(request.sessionId, request.callId, pageAnswerResponse(request))
    return handled
      ? { ok: true, delivered: true }
      : { ok: false, delivered: false, error: 'This page is no longer waiting for an answer.' }
  } catch (error) {
    return { ok: false, delivered: false, error: error instanceof Error ? error.message : String(error) }
  }
}
