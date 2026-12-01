import { describe, expect, test } from 'vitest';

import {
  MAX_OUTBOUND_BYTES,
  sendOrQuarantine,
  settleSlowConsumer,
  type SendTarget,
  type SlowConsumerError,
} from './socket-send.js';

function target(overrides: Partial<SendTarget> = {}) {
  const sent: string[] = [];
  const calls = { closed: 0, terminated: 0 };
  const base: SendTarget = {
    readyState: 1,
    bufferedAmount: 0,
    slowSince: undefined,
    send: (frame) => sent.push(frame),
    close: () => {
      calls.closed += 1;
    },
    terminate: () => {
      calls.terminated += 1;
    },
    ...overrides,
  };
  return { target: base, sent, calls };
}

const warnings: SlowConsumerError[] = [];
const warn = (_message: string, error: SlowConsumerError) => {
  warnings.push(error);
};

describe('sendOrQuarantine', () => {
  test('delivers while the socket has room', () => {
    const fake = target();
    expect(sendOrQuarantine(fake.target, 'frame', 'push', warn, 0)).toBe('delivered');
    expect(fake.sent).toEqual(['frame']);
  });

  test('drops a closed socket and closes it', () => {
    const fake = target({ readyState: 3 });
    expect(sendOrQuarantine(fake.target, 'frame', 'push', warn, 0)).toBe('dropped');
    expect(fake.calls.closed).toBe(1);
  });

  test('quarantines a full buffer and refuses later frames', () => {
    warnings.length = 0;
    const fake = target({ bufferedAmount: MAX_OUTBOUND_BYTES });
    expect(sendOrQuarantine(fake.target, 'frame', 'push', warn, 0)).toBe('dropped');
    expect(fake.target.slowSince).toBe(0);
    expect(warnings).toHaveLength(1);
    expect(sendOrQuarantine(fake.target, 'frame', 'push', warn, 1)).toBe('dropped');
    expect(fake.sent).toEqual([]);
  });

  test('a send that throws closes the socket', () => {
    const fake = target({
      send: () => {
        throw new Error('broken');
      },
    });
    expect(sendOrQuarantine(fake.target, 'frame', 'push', warn, 0)).toBe('dropped');
    expect(fake.calls.closed).toBe(1);
  });
});

describe('settleSlowConsumer', () => {
  test('a healthy socket stays open', () => {
    const fake = target();
    expect(settleSlowConsumer(fake.target, 0)).toBe('healthy');
  });

  test('a drained quarantined socket closes gracefully', () => {
    const fake = target({ slowSince: 0, bufferedAmount: 0 });
    expect(settleSlowConsumer(fake.target, 1)).toBe('closed');
    expect(fake.calls.closed).toBe(1);
  });

  test('a socket that never drains is terminated after the deadline', () => {
    const fake = target({ slowSince: 0, bufferedAmount: 10 });
    expect(settleSlowConsumer(fake.target, 1000)).toBe('draining');
    expect(settleSlowConsumer(fake.target, 30_001)).toBe('closed');
    expect(fake.calls.terminated).toBe(1);
  });
});
