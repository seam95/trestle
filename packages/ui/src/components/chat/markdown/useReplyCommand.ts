import React from 'react';
import { findReplyCommandRun, type ReplyCommandRun } from '@/lib/chat/reply-command';
import type { Message } from '@/lib/pi/model';
import { useSessionMessagesSelector } from '@/sync/sync-context';

type Reply = { sessionId: string; messageId: string };

const sameRun = (left: ReplyCommandRun | null, right: ReplyCommandRun | null): boolean => (
  left === right || (
    left !== null && right !== null
    && left.shell === right.shell
    && left.completion?.shellID === right.completion?.shellID
  )
);

export function useReplyCommand(reply: Reply, directory: string, command: string): ReplyCommandRun | null {
  const { sessionId, messageId } = reply;
  const select = React.useCallback(
    (messages: Message[]) => findReplyCommandRun(messages, messageId, command),
    [command, messageId],
  );
  return useSessionMessagesSelector(sessionId, directory, select, sameRun);
}
