import fs from 'node:fs';

import type { TranscriptMessage } from '@pialo/contracts';

import { displayTranscriptOf, type SessionDisk } from './session-disk.js';
import type { PiSessionEntry, SessionLifecycle } from './session-lifecycle.js';

export interface LiveTranscriptProjection {
  messages: TranscriptMessage[];
  version: string;
}

export function liveTranscriptProjection(entry: PiSessionEntry | undefined): LiveTranscriptProjection | null {
  if (!entry) return null;
  const manager = entry.session.sessionManager;
  return {
    messages: displayTranscriptOf(manager),
    version: `${manager.getLeafId() ?? ''}:${manager.getEntries().length}`,
  };
}

export async function readSessionTranscript(
  dependencies: { lifecycle: SessionLifecycle; disk: SessionDisk },
  directory: string,
  sessionId: string,
): Promise<LiveTranscriptProjection | null> {
  const live = dependencies.lifecycle.get(sessionId);
  try {
    const normalized = await dependencies.disk.normalizeDirectory(directory);
    if (live) return live.directory === normalized ? liveTranscriptProjection(live) : null;
    const opened = await dependencies.disk.openManager(sessionId, normalized);
    const file = opened.manager.getSessionFile();
    const stats = file === undefined ? null : await fs.promises.stat(file);
    return {
      messages: displayTranscriptOf(opened.manager),
      version: stats === null
        ? `${opened.manager.getLeafId() ?? ''}:${opened.manager.getEntries().length}`
        : `${stats.mtimeMs}:${stats.size}:${stats.ino}`,
    };
  } catch {
    return null;
  }
}
