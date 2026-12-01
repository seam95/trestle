import fs from 'node:fs';
import path from 'node:path';

import { SessionManager } from '@earendil-works/pi-coding-agent';

import { findImageBlock, type ImageBlock } from './image-store.js';

const HASH = /^[0-9a-f]{64}$/;
const SESSION_SEGMENT = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,198}[A-Za-z0-9])?$/;

export interface SubagentImageFallback {
  find: (parentSessionId: string, hash: string) => ImageBlock | null;
}

export function createSubagentImageFallback(dataDir: string): SubagentImageFallback {
  const root = path.join(dataDir, 'subagents');
  return {
    find: (parentSessionId, hash) => {
      if (!SESSION_SEGMENT.test(parentSessionId) || !HASH.test(hash)) return null;
      const directory = path.join(root, parentSessionId);
      let files: string[];
      try {
        if (!fs.lstatSync(root).isDirectory() || !fs.lstatSync(directory).isDirectory()) return null;
        files = fs.readdirSync(directory, { withFileTypes: true })
          .filter((file) => file.isFile() && file.name.endsWith('.jsonl')).map((file) => file.name);
      } catch {
        return null;
      }
      for (const file of files) {
        try {
          const entries = SessionManager.open(path.join(directory, file)).getEntries();
          for (const entry of entries) {
            if (entry.type !== 'message') continue;
            // SAFETY: every AgentMessage variant except system exposes content; the view guards it below.
            const message: { content?: unknown } = entry.message as { content?: unknown };
            const content = message.content;
            if (!Array.isArray(content)) continue;
            const found = findImageBlock<unknown>(content, hash);
            if (found) return found;
          }
        } catch {
          continue;
        }
      }
      return null;
    },
  };
}
