import type { SessionTodoScope, SessionTodosChangedPush, SessionTodosSnapshot, WsPush } from '@pialo/contracts'
import { WS_CHANNELS, WS_METHODS } from '@pialo/contracts'

import type { PiWsClient } from './ws-client'

export interface SessionTodosClientHost {
  connect: () => PiWsClient
  subscribePushes: (listener: (push: WsPush) => void) => () => void
}

export interface SessionTodosClient {
  getSessionTodos: (scope: SessionTodoScope) => Promise<SessionTodosSnapshot>
  subscribeSessionTodosChanged: (listener: (payload: SessionTodosChangedPush) => void) => () => void
  subscribeSessionDeleted: (listener: (sessionId: string) => void) => () => void
}

export function createSessionTodosClient(host: SessionTodosClientHost): SessionTodosClient {
  return {
    getSessionTodos: (scope) => host.connect().request(WS_METHODS.sessionTodosGet, scope),
    subscribeSessionTodosChanged: (listener) => host.subscribePushes((push) => {
      if (push.channel !== WS_CHANNELS.sessionTodosChanged) return
      // SAFETY: the WebSocket client validates every push against its channel schema before forwarding it.
      listener(push.data as SessionTodosChangedPush)
    }),
    subscribeSessionDeleted: (listener) => host.subscribePushes((push) => {
      if (push.channel !== WS_CHANNELS.sessionDeleted) return
      // SAFETY: the WebSocket client validates every push against its channel schema before forwarding it.
      listener((push.data as { sessionId: string }).sessionId)
    }),
  }
}
