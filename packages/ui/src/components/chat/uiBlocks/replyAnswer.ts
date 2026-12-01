import * as React from 'react'

import { piClient } from '@/lib/pi/client'
import type { Message } from '@/lib/pi/model'
import { getRuntimeKey } from '@/lib/runtime-switch'
import { useSessionMessagesSelector } from '@/sync/session-message-hooks'
import type { State } from '@/sync/types'
import {
  UI_BLOCK_ANSWER_MARKER_PREFIX,
  readUiBlockAnswerMarker,
  uiBlockAnswerMarker,
  type UiBlockReplyAnswerData,
} from './answer'

export interface ReplyBlockTarget {
  sessionId: string
  directory: string
  messageId: string
  block: string
}

export async function sendUiBlockReplyAnswer(
  target: ReplyBlockTarget,
  answer: UiBlockReplyAnswerData,
  text: string,
): Promise<void> {
  await piClient.sendMessage({
    runtimeKey: getRuntimeKey(),
    id: target.sessionId,
    providerID: '',
    text: `${text}\n\n${uiBlockAnswerMarker({ messageId: target.messageId, block: target.block, answer })}`,
    directory: target.directory,
  })
}

const findAnswer = (state: State, target: ReplyBlockTarget): UiBlockReplyAnswerData | null => {
  for (const message of state.message[target.sessionId] ?? []) {
    for (const part of state.part[message.id] ?? []) {
      const record = part.type === 'text' && part.text.includes(UI_BLOCK_ANSWER_MARKER_PREFIX)
        ? readUiBlockAnswerMarker(part.text)
        : null
      if (record && record.messageId === target.messageId && record.block === target.block) return record.answer
    }
  }
  return null
}

const sameAnswer = (left: UiBlockReplyAnswerData | null, right: UiBlockReplyAnswerData | null) => (
  left === right || (left !== null && right !== null && JSON.stringify(left) === JSON.stringify(right))
)

export function useUiBlockReplyAnswer(target: ReplyBlockTarget | null): UiBlockReplyAnswerData | null {
  const select = React.useCallback(
    (_messages: Message[], state: State) => (target ? findAnswer(state, target) : null),
    [target],
  )
  return useSessionMessagesSelector(target?.sessionId ?? '', target?.directory, select, sameAnswer, true)
}
