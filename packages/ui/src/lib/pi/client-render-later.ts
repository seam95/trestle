import type { LaterRenderPage, RenderLaterChangedPush, WireJson, WsPush } from '@pialo/contracts'
import { WS_CHANNELS, WS_METHODS } from '@pialo/contracts'

import type { PiWsClient } from './ws-client'

export interface RenderLaterAnswerRequest {
  sessionId: string
  callId: string
  summary?: string
  data?: WireJson
  declined?: boolean
  notDrawn?: { errors: string[] }
}

export interface RenderLaterClientHost {
  connect: () => PiWsClient
  subscribePushes: (listener: (push: WsPush) => void) => () => void
}

export interface RenderLaterClient {
  listLaterRenderPages: (sessionId?: string) => Promise<LaterRenderPage[]>
  answerLaterRenderPage: (input: RenderLaterAnswerRequest) => Promise<{ page: LaterRenderPage; delivered: boolean }>
  subscribeRenderLaterChanged: (listener: (payload: RenderLaterChangedPush) => void) => () => void
}

export function createRenderLaterClient(host: RenderLaterClientHost): RenderLaterClient {
  return {
    listLaterRenderPages: async (sessionId) => {
      const result = await host.connect().request(WS_METHODS.renderLaterList, sessionId ? { sessionId } : {})
      return result.pages
    },
    answerLaterRenderPage: (input) => host.connect().request(WS_METHODS.renderLaterAnswer, input),
    subscribeRenderLaterChanged: (listener) => host.subscribePushes((push) => {
      if (push.channel !== WS_CHANNELS.renderLaterChanged) return
      // SAFETY: the WebSocket client validates every push against its channel schema before forwarding it.
      listener(push.data as RenderLaterChangedPush)
    }),
  }
}
