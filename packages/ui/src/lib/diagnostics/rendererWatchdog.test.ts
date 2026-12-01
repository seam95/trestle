import { describe, expect, test } from 'bun:test';

import { createRendererHeartbeat, type RendererHeartbeatPayload } from './rendererWatchdog';

type HeartbeatTimer = ReturnType<typeof setInterval>;

const createTimer = () => {
  let callback: (() => void) | null = null;
  return {
    setIntervalFn: (fn: () => void): HeartbeatTimer => {
      callback = fn;
      // SAFETY: the test only keeps the callback and never reads the handle.
      return {} as HeartbeatTimer;
    },
    clearIntervalFn: () => {
      callback = null;
    },
    tick: () => callback?.(),
    isRunning: () => callback !== null,
  };
};

type HeartbeatHeap = { usedJSHeapSize: number; jsHeapSizeLimit: number };

const createHeartbeat = ({
  visible = true,
  heap = { usedJSHeapSize: 1024, jsHeapSizeLimit: 2048 },
}: { visible?: boolean; heap?: HeartbeatHeap | null } = {}) => {
  const timer = createTimer();
  const sent: RendererHeartbeatPayload[] = [];
  let reject = false;
  const heartbeat = createRendererHeartbeat({
    send: async (payload) => {
      sent.push(payload);
      if (reject) throw new Error('ipc unavailable');
    },
    readHeap: () => heap,
    isVisible: () => visible,
    setIntervalFn: timer.setIntervalFn,
    clearIntervalFn: timer.clearIntervalFn,
  });
  return { heartbeat, timer, sent, setReject: (value: boolean) => { reject = value; } };
};

describe('renderer diagnostics heartbeat', () => {
  test('sends one fixed payload immediately and then every two seconds', () => {
    const { heartbeat, timer, sent } = createHeartbeat();
    heartbeat.start();
    expect(timer.isRunning()).toBe(true);
    expect(sent).toEqual([{ visible: true, viewType: 'app', usedJSHeapSize: 1024, jsHeapSizeLimit: 2048 }]);
    timer.tick();
    timer.tick();
    expect(sent.length).toBe(3);
    heartbeat.stop();
    expect(timer.isRunning()).toBe(false);
  });

  test('omits the heap fields when the renderer exposes no memory measurement', () => {
    const { heartbeat, sent } = createHeartbeat({ heap: null });
    heartbeat.start();
    expect(sent[0]).toEqual({ visible: true, viewType: 'app' });
    heartbeat.stop();
  });

  test('is idempotent while running and can start again after a stop', () => {
    const { heartbeat, timer, sent } = createHeartbeat();
    heartbeat.start();
    heartbeat.start();
    expect(sent.length).toBe(1);
    heartbeat.stop();
    heartbeat.start();
    expect(timer.isRunning()).toBe(true);
    expect(sent.length).toBe(2);
    heartbeat.stop();
  });

  test('stops after a rejected send and ignores a late rejection from the stopped generation', async () => {
    const { heartbeat, timer, setReject } = createHeartbeat();
    setReject(true);
    heartbeat.start();
    await Promise.resolve();
    await Promise.resolve();
    expect(timer.isRunning()).toBe(false);

    setReject(false);
    heartbeat.start();
    heartbeat.stop();
    await Promise.resolve();
    expect(timer.isRunning()).toBe(false);
  });

  test('sends immediately when asked, for a visibility change', () => {
    const { heartbeat, sent } = createHeartbeat();
    heartbeat.start();
    heartbeat.beatNow();
    expect(sent.length).toBe(2);
    heartbeat.stop();
  });
});
