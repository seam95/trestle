import type { SessionEventPayload } from '@pialo/contracts';

import type { SendOutcome } from './socket-send.js';
import { utf8Bytes } from './wire-frame-budget.js';

export const HELD_SNAPSHOT_LIMIT_BYTES = 32 * 1024 * 1024;

export function snapshotKey({ sessionId, event }: SessionEventPayload): string | undefined {
  if (event.type === 'tool_execution_update') {
    return JSON.stringify([sessionId, 'tool', event.toolCallId]);
  }
  if (event.type === 'message_update' && 'partial' in event.assistantMessageEvent) {
    return JSON.stringify([sessionId, 'message']);
  }
  return undefined;
}

export interface SnapshotSocket {
  quarantined: () => boolean;
  getBufferedAmount: () => number;
  send: (frame: string) => SendOutcome;
}

export type HeldFlush = 'idle' | 'waiting' | 'flushed' | 'backpressured' | 'dropped';

export type HeldDeliverOutcome = SendOutcome | 'held' | 'overflow';

interface HeldEntry {
  sessionId: string;
  frame: string;
  bytes: number;
}

export class HeldSnapshots {
  private readonly held = new Map<string, HeldEntry>();
  private readonly socket: SnapshotSocket;
  private readonly limitBytes: number;
  private heldBytes = 0;

  constructor(socket: SnapshotSocket, options: { limitBytes?: number } = {}) {
    this.socket = socket;
    this.limitBytes = options.limitBytes ?? HELD_SNAPSHOT_LIMIT_BYTES;
  }

  get size(): number {
    return this.held.size;
  }

  get bytes(): number {
    return this.heldBytes;
  }

  private forget(key: string): void {
    const entry = this.held.get(key);
    if (!entry) return;
    this.held.delete(key);
    this.heldBytes = Math.max(0, this.heldBytes - entry.bytes);
  }

  deliver(payload: SessionEventPayload, frame: string): HeldDeliverOutcome {
    if (this.socket.quarantined()) {
      this.clear();
      return 'dropped';
    }
    const key = snapshotKey(payload);
    if (key !== undefined) {
      this.forget(key);
      if (this.socket.getBufferedAmount() > 0) {
        const bytes = utf8Bytes(frame);
        if (this.heldBytes + bytes > this.limitBytes) {
          this.clear();
          return 'overflow';
        }
        this.held.set(key, { sessionId: payload.sessionId, frame, bytes });
        this.heldBytes += bytes;
        return 'held';
      }
    }
    if (!this.barrier(payload.sessionId)) return 'dropped';
    const outcome = this.socket.send(frame);
    if (outcome === 'dropped') this.clear();
    return outcome;
  }

  barrier(sessionId: string): boolean {
    for (const [key, entry] of [...this.held]) {
      if (entry.sessionId !== sessionId) continue;
      this.forget(key);
      if (this.socket.send(entry.frame) === 'dropped') {
        this.clear();
        return false;
      }
    }
    return true;
  }

  drain(): HeldFlush {
    if (this.held.size === 0) return 'idle';
    if (this.socket.getBufferedAmount() > 0) return 'waiting';
    for (const [key, entry] of [...this.held]) {
      this.forget(key);
      const outcome = this.socket.send(entry.frame);
      if (outcome === 'dropped') {
        this.clear();
        return 'dropped';
      }
      if (outcome === 'backpressured') return 'backpressured';
    }
    return 'flushed';
  }

  forgetSession(sessionId: string): void {
    for (const [key, entry] of [...this.held]) {
      if (entry.sessionId === sessionId) this.forget(key);
    }
  }

  clear(): void {
    this.held.clear();
    this.heldBytes = 0;
  }
}
