import { describe, expect, test } from 'vitest';

import {
  RequestReplayCache,
  RequestReplayConflictError,
  RequestReplayOverflowError,
  RequestReplayUnretainedError,
} from './request-replay-cache.js';

describe('request replay cache', () => {
  test('a repeated request id returns the first execution', async () => {
    const cache = new RequestReplayCache<string>();
    let calls = 0;
    const execute = async () => {
      calls += 1;
      return 'answer';
    };
    const first = cache.run('client', 'r1', 'fingerprint', execute, 'session.list');
    const second = cache.run('client', 'r1', 'fingerprint', execute, 'session.list');
    await expect(first).resolves.toBe('answer');
    await expect(second).resolves.toBe('answer');
    expect(calls).toBe(1);
  });

  test('the same id with another payload is a conflict', () => {
    const cache = new RequestReplayCache<string>();
    cache.run('client', 'r1', 'one', async () => 'x');
    expect(() => cache.run('client', 'r1', 'two', async () => 'y')).toThrow(
      RequestReplayConflictError,
    );
  });

  test('the live request budget overflows and recovers after an acknowledgement', async () => {
    const cache = new RequestReplayCache<string>({ maxRequestsPerClient: 2 });
    const pending = () => new Promise<string>(() => {});
    cache.run('client', 'r1', 'a', pending);
    cache.run('client', 'r2', 'b', pending);
    expect(() => cache.run('client', 'r3', 'c', async () => 'x')).toThrow(
      RequestReplayOverflowError,
    );
    cache.acknowledge('client', ['r1']);
    const settled = cache.run('client', 'r4', 'd', async () => 'settled');
    await settled;
    cache.acknowledge('client', ['r4']);
    expect(() => cache.run('client', 'r5', 'e', async () => 'ok')).not.toThrow();
  });

  test('a result above the retention budget is unretained', async () => {
    const cache = new RequestReplayCache<string>({ maxWeightPerClient: 4 });
    await cache.run('client', 'r1', 'a', async () => 'too long');
    expect(() => cache.run('client', 'r1', 'a', async () => 'too long')).toThrow(
      RequestReplayUnretainedError,
    );
  });

  test('retain abandons everything the client did not list', async () => {
    const cache = new RequestReplayCache<string>();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    cache.run('client', 'kept', 'a', async () => 'kept');
    cache.run('client', 'dropped', 'b', async () => {
      await gate;
      return 'dropped';
    });
    const abandoned = cache.retain('client', ['kept']);
    expect(abandoned).toEqual(['unknown method']);
    release();
  });

  test('clearClient waits for in-flight requests', async () => {
    const cache = new RequestReplayCache<string>();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const running = cache.run('client', 'r1', 'a', async () => {
      await gate;
      return 'x';
    });
    expect(cache.clearClient('client')).toBe(false);
    release();
    await running;
    await Promise.resolve();
    expect(cache.clearClient('client')).toBe(true);
    expect(cache.clientCount).toBe(0);
  });

  test('a client cap evicts an idle namespace and refuses a live one', async () => {
    const cache = new RequestReplayCache<string>({ maxClients: 1 });
    await cache.run('idle', 'r1', 'a', async () => 'x');
    expect(() => cache.run('second', 'r1', 'a', async () => 'y')).not.toThrow();
    const cacheWithLive = new RequestReplayCache<string>({ maxClients: 1 });
    cacheWithLive.run('live', 'r1', 'a', () => new Promise<string>(() => {}));
    expect(() => cacheWithLive.run('second', 'r1', 'a', async () => 'y')).toThrow(
      RequestReplayOverflowError,
    );
  });

  test('the global weight cap evicts settled results from another client', async () => {
    const cache = new RequestReplayCache<string>({ maxWeightTotal: 10 });
    await cache.run('first', 'r1', 'a', async () => 'x'.repeat(10));
    await cache.run('second', 'r1', 'a', async () => 'y'.repeat(10));
    expect(cache.weight).toBeLessThanOrEqual(10);
    expect(() => cache.run('first', 'r1', 'a', async () => 'x'.repeat(10))).toThrow(
      RequestReplayUnretainedError,
    );
  });
});
