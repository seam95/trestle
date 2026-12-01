export const SLOW_CONSUMER_DRAIN_DEADLINE_MS = 30_000;
export const MAX_OUTBOUND_BYTES = 256 * 1024 * 1024;
const WS_OPEN = 1;

export class SlowConsumerError extends Error {
  readonly code = 'WS_SLOW_CONSUMER';

  constructor() {
    super('a socket fell past the outbound buffer limit and was closed');
    this.name = 'SlowConsumerError';
  }
}

export type SendOutcome = 'delivered' | 'backpressured' | 'dropped';

export interface SendTarget {
  readonly readyState: number;
  readonly bufferedAmount: number;
  slowSince: number | undefined;
  send: (frame: string) => void;
  close: () => void;
  terminate: () => void;
}

export function sendOrQuarantine(
  target: SendTarget,
  frame: string,
  what: string,
  warn: (message: string, error: SlowConsumerError) => void,
  now: number = performance.now(),
): SendOutcome {
  if (target.slowSince !== undefined) return 'dropped';
  if (target.readyState !== WS_OPEN) {
    target.close();
    return 'dropped';
  }
  if (target.bufferedAmount + Buffer.byteLength(frame) > MAX_OUTBOUND_BYTES) {
    target.slowSince = now;
    warn(
      `${what} dropped with ${target.bufferedAmount} bytes buffered; closing the socket once it drains`,
      new SlowConsumerError(),
    );
    return 'dropped';
  }
  try {
    target.send(frame);
    return target.bufferedAmount > 0 ? 'backpressured' : 'delivered';
  } catch {
    target.close();
    return 'dropped';
  }
}

export function settleSlowConsumer(
  target: SendTarget,
  now: number = performance.now(),
): 'healthy' | 'draining' | 'closed' {
  const since = target.slowSince;
  if (since === undefined) return 'healthy';
  if (target.bufferedAmount === 0) {
    target.close();
    return 'closed';
  }
  if (now - since < SLOW_CONSUMER_DRAIN_DEADLINE_MS) return 'draining';
  target.terminate();
  return 'closed';
}

export function isSlowConsumer(target: SendTarget): boolean {
  return target.slowSince !== undefined;
}
