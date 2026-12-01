export interface DelegationSlots {
  acquire: (rootKey: string, signal?: AbortSignal) => Promise<() => void>;
}

interface Waiter {
  settle: (error?: Error) => void;
  aborted: boolean;
  removeAbortListener: (() => void) | null;
}

interface RootSlots {
  active: number;
  waiters: Waiter[];
}

function abortError(): Error {
  const error = new Error('The delegation was cancelled while it waited for an execution slot');
  error.name = 'AbortError';
  return error;
}

export function createDelegationSlots(limit: number): DelegationSlots {
  if (!Number.isInteger(limit) || limit < 1) throw new Error('The delegation slot limit must be a positive integer');
  const roots = new Map<string, RootSlots>();
  const stateOf = (rootKey: string): RootSlots => {
    const existing = roots.get(rootKey);
    if (existing) return existing;
    const created: RootSlots = { active: 0, waiters: [] };
    roots.set(rootKey, created);
    return created;
  };

  const leaseFor = (rootKey: string, state: RootSlots): (() => void) => {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = state.waiters.shift();
      if (next) {
        next.settle();
        return;
      }
      state.active -= 1;
      if (state.active <= 0) state.active = 0;
      if (state.active === 0 && state.waiters.length === 0) roots.delete(rootKey);
    };
  };

  const acquire = async (rootKey: string, signal?: AbortSignal): Promise<() => void> => {
    if (signal?.aborted) throw abortError();
    const state = stateOf(rootKey);
    if (state.active < limit) {
      state.active += 1;
      return leaseFor(rootKey, state);
    }
    return await new Promise<() => void>((resolve, reject) => {
      const waiter: Waiter = {
        aborted: false,
        removeAbortListener: null,
        settle: (error?: Error) => {
          if (waiter.aborted) return;
          waiter.aborted = true;
          waiter.removeAbortListener?.();
          waiter.removeAbortListener = null;
          if (error) reject(error);
          else resolve(leaseFor(rootKey, state));
        },
      };
      if (signal) {
        const onAbort = () => {
          const index = state.waiters.indexOf(waiter);
          if (index >= 0) state.waiters.splice(index, 1);
          if (state.active === 0 && state.waiters.length === 0) roots.delete(rootKey);
          waiter.settle(abortError());
        };
        signal.addEventListener('abort', onAbort, { once: true });
        waiter.removeAbortListener = () => signal.removeEventListener('abort', onAbort);
      }
      state.waiters.push(waiter);
    });
  };

  return { acquire };
}
