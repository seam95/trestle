import { describe, expect, test } from 'vitest';

import { createDelegationSlots } from './delegation-slots.js';

/** 等一轮微任务，让已完成的 acquire 把结果交出去 */
const flush = async (): Promise<void> => {
  for (let index = 0; index < 5; index += 1) await Promise.resolve();
};

describe('delegation slots', () => {
  test('four slots are reserved before waking a waiter', async () => {
    const slots = createDelegationSlots(4);
    const leases = await Promise.all([0, 1, 2, 3].map(() => slots.acquire('root')));

    const granted: string[] = [];
    const fifth = slots.acquire('root').then((lease) => {
      granted.push('fifth');
      return lease;
    });
    await flush();
    expect(granted).toEqual([]);

    leases[0]?.();
    expect(granted).toEqual([]);
    await flush();
    expect(granted).toEqual(['fifth']);

    // 第五个已经拿到槽位，第六个仍然排队，活跃数没有超过上限
    const sixth = slots.acquire('root').then((lease) => {
      granted.push('sixth');
      return lease;
    });
    await flush();
    expect(granted).toEqual(['fifth']);

    (await fifth)();
    await flush();
    expect(granted).toEqual(['fifth', 'sixth']);
    (await sixth)();
    leases[1]?.();
    leases[2]?.();
    leases[3]?.();
  });

  test('a cancelled waiter gives its place to the next queued task', async () => {
    const slots = createDelegationSlots(1);
    const held = await slots.acquire('root');
    const controller = new AbortController();
    const cancelled = slots.acquire('root', controller.signal);
    let cancelledGranted = false;
    void cancelled.then(() => {
      cancelledGranted = true;
    }).catch(() => undefined);

    const granted: string[] = [];
    const next = slots.acquire('root').then((lease) => {
      granted.push('next');
      return lease;
    });
    await flush();
    controller.abort();
    await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' });
    expect(cancelledGranted).toBe(false);

    held();
    await flush();
    expect(granted).toEqual(['next']);
    (await next)();
  });

  test('an aborted signal is refused before it takes a free slot', async () => {
    const slots = createDelegationSlots(1);
    const controller = new AbortController();
    controller.abort();
    await expect(slots.acquire('root', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });

  test('separate roots hold separate slots', async () => {
    const slots = createDelegationSlots(1);
    const first = await slots.acquire('parent-a');
    const second = await slots.acquire('parent-b');
    first();
    second();
  });
});
