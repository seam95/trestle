import { findImageBlock, type ImageSource } from './image-store.js';
import type { SessionLifecycle } from './session-lifecycle.js';
import type { SubagentImageFallback } from './subagent-image-fallback.js';

const HASH = /^[0-9a-f]{64}$/;

export const createSessionImageSource = (
  lifecycle: SessionLifecycle,
  subagentImageFallback?: SubagentImageFallback,
): ImageSource => ({
  isServable: (sessionId) => lifecycle.get(sessionId) !== undefined,
  find: (sessionId, hash) => {
    if (!HASH.test(hash)) return null;
    const entry = lifecycle.get(sessionId);
    if (!entry) return null;
    const messages = [
      ...entry.session.messages,
      ...entry.session.sessionManager
        .getEntries()
        .flatMap((candidate) => (candidate.type === 'message' ? [candidate.message] : [])),
    ];
    for (const message of messages) {
      const content = 'content' in message ? message.content : undefined;
      if (!Array.isArray(content)) continue;
      const found = findImageBlock<unknown>(content, hash);
      if (found) return found;
    }
    return subagentImageFallback?.find(sessionId, hash) ?? null;
  },
});
