import { describe, expect, test } from 'vitest';

import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { SessionEventPayload } from '@pialo/contracts';

import { HeldSnapshots, snapshotKey, type SnapshotSocket } from './held-snapshots.js';
import type { SendOutcome } from './socket-send.js';

function socket(initialBuffered = 0) {
  const frames: string[] = [];
  // SAFETY: the fixture starts with an empty outcome queue and fills it per test.
  const state = {
    buffered: initialBuffered,
    quarantine: false,
    outcomes: [] as SendOutcome[],
    send: (frame: string): SendOutcome => {
      frames.push(frame);
      return state.outcomes.shift() ?? 'delivered';
    },
    getBufferedAmount: () => state.buffered,
    quarantined: () => state.quarantine,
  };
  const snapshotSocket: SnapshotSocket = state;
  return { state, frames, socket: snapshotSocket };
}

const assistantMessage = (): AssistantMessage => ({
  role: 'assistant',
  content: [],
  api: 'openai-responses',
  provider: 'openai',
  model: 'test-model',
  usage: {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  },
  stopReason: 'pending',
  timestamp: 1,
});

const textUpdate = (sessionId: string, text: string): SessionEventPayload => ({
  sessionId,
  event: {
    type: 'message_update',
    message: assistantMessage(),
    assistantMessageEvent: {
      type: 'text_delta',
      contentIndex: 0,
      delta: text,
      partial: assistantMessage(),
    },
  },
});

describe('snapshot keys', () => {
  test('only snapshot stream events coalesce', () => {
    expect(snapshotKey(textUpdate('s1', 'a'))).toBe('["s1","message"]');
    const tool = {
      sessionId: 's1',
      event: {
        type: 'tool_execution_update',
        toolCallId: 'call',
        toolName: 'read',
        args: {},
        partialResult: {},
      },
    } satisfies SessionEventPayload;
    expect(snapshotKey(tool)).toBe('["s1","tool","call"]');
    const plain = { sessionId: 's1', event: { type: 'agent_start' } } satisfies SessionEventPayload;
    expect(snapshotKey(plain)).toBeUndefined();
  });
});

describe('held snapshots', () => {
  test('a snapshot waits while the socket is buffered and a barrier flushes it', () => {
    const fake = socket(10);
    const held = new HeldSnapshots(fake.socket);
    expect(held.deliver(textUpdate('s1', 'one'), 'frame-one')).toBe('held');
    expect(held.deliver(textUpdate('s1', 'two'), 'frame-two')).toBe('held');
    expect(held.size).toBe(1);
    fake.state.buffered = 0;
    expect(held.barrier('s1')).toBe(true);
    expect(fake.frames).toEqual(['frame-two']);
    expect(held.size).toBe(0);
  });

  test('a non-snapshot message flushes the held snapshot for its session first', () => {
    const fake = socket(10);
    const held = new HeldSnapshots(fake.socket);
    held.deliver(textUpdate('s1', 'one'), 'frame-one');
    fake.state.buffered = 0;
    expect(held.deliver({ sessionId: 's1', event: { type: 'agent_start' } }, 'frame-other')).toBe(
      'delivered',
    );
    expect(fake.frames).toEqual(['frame-one', 'frame-other']);
  });

  test('drain waits for a buffered socket and reports what happened', () => {
    const fake = socket(10);
    const held = new HeldSnapshots(fake.socket);
    held.deliver(textUpdate('s1', 'one'), 'frame-one');
    expect(held.drain()).toBe('waiting');
    fake.state.buffered = 0;
    expect(held.drain()).toBe('flushed');
    expect(held.drain()).toBe('idle');
  });

  test('a quarantined or dropped socket clears the held frames', () => {
    const fake = socket(10);
    const held = new HeldSnapshots(fake.socket);
    held.deliver(textUpdate('s1', 'one'), 'frame-one');
    fake.state.quarantine = true;
    expect(held.deliver(textUpdate('s1', 'two'), 'frame-two')).toBe('dropped');
    expect(held.size).toBe(0);
    fake.state.quarantine = false;
    fake.state.buffered = 0;
    fake.state.outcomes.push('dropped');
    expect(held.deliver({ sessionId: 's1', event: { type: 'agent_start' } }, 'frame')).toBe('dropped');
  });

  test('forgetSession removes only its frames', () => {
    const fake = socket(10);
    const held = new HeldSnapshots(fake.socket);
    held.deliver(textUpdate('s1', 'one'), 'frame-one');
    held.deliver(textUpdate('s2', 'two'), 'frame-two');
    held.forgetSession('s1');
    expect(held.size).toBe(1);
    held.clear();
    expect(held.size).toBe(0);
  });

  test('held frames are accounted in bytes and coalescing releases the old bytes', () => {
    const fake = socket(10);
    const held = new HeldSnapshots(fake.socket);
    held.deliver(textUpdate('s1', 'one'), 'first-frame');
    expect(held.bytes).toBe(Buffer.byteLength('first-frame', 'utf8'));
    held.deliver(textUpdate('s1', 'two'), 'a much longer replacement frame');
    expect(held.size).toBe(1);
    expect(held.bytes).toBe(Buffer.byteLength('a much longer replacement frame', 'utf8'));
    held.clear();
    expect(held.bytes).toBe(0);
  });

  test('exceeding the held byte budget reports overflow and clears the queue', () => {
    const fake = socket(10);
    const held = new HeldSnapshots(fake.socket, { limitBytes: 8 });
    expect(held.deliver(textUpdate('s1', 'one'), 'frame-one')).toBe('overflow');
    expect(held.size).toBe(0);
    expect(held.bytes).toBe(0);
  });
});
