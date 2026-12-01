import React from 'react';
import { createChatDraftIdentity, hasChatDraftText, subscribeChatDraftChanges } from '@/lib/chatDraftPersistence';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { hasAttachedFilesFor, useInputStore } from '@/sync/input-store';

const NO_DRAFT = () => false;

export const useSessionHasUnsentInput = (directory: string | null | undefined, sessionId: string): boolean => {
  const identity = createChatDraftIdentity(getRuntimeKey(), directory, sessionId);
  const hasText = React.useSyncExternalStore(
    subscribeChatDraftChanges,
    () => hasChatDraftText(identity),
    NO_DRAFT,
  );
  const hasAttachments = useInputStore((state) => identity !== null && hasAttachedFilesFor(state, identity));
  return hasText || hasAttachments;
};
