export interface BoundedSettleResult {
  settled: boolean;
  timedOut: boolean;
  failed: number;
}

export function settleAllWithin(
  tasks: readonly Promise<unknown>[],
  timeoutMs: number,
): Promise<BoundedSettleResult> {
  if (tasks.length === 0) return Promise.resolve({ settled: true, timedOut: false, failed: 0 });
  return new Promise<BoundedSettleResult>((resolve) => {
    let finished = false;
    let failed = 0;
    const timer = setTimeout(() => {
      if (finished) return;
      finished = true;
      resolve({ settled: false, timedOut: true, failed });
    }, timeoutMs);
    timer.unref?.();
    void Promise.all(tasks.map((task) => task.catch(() => { failed += 1; }))).then(() => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve({
        settled: true,
        timedOut: false,
        failed,
      });
    });
  });
}
