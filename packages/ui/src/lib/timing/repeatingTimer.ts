export type RepeatingTimer = {
  start: () => void;
  stop: () => void;
  isRunning: () => boolean;
};

type TimerHandle = ReturnType<typeof setInterval>;

export const createRepeatingTimer = ({
  onTick,
  intervalMs,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
}: {
  onTick: () => void;
  intervalMs: number;
  setIntervalFn?: (fn: () => void, ms: number) => TimerHandle;
  clearIntervalFn?: (timer: TimerHandle) => void;
}): RepeatingTimer => {
  let timer: TimerHandle | null = null;
  return {
    start: () => {
      if (timer !== null) return;
      timer = setIntervalFn(onTick, intervalMs);
    },
    stop: () => {
      if (timer === null) return;
      clearIntervalFn(timer);
      timer = null;
    },
    isRunning: () => timer !== null,
  };
};
