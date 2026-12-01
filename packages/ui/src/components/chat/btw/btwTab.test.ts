import { beforeEach, describe, expect, test } from 'bun:test';

import { useBtwStore } from '@/stores/useBtwStore';

import { openBtwTab } from './openBtwTab';

describe('openBtwTab', () => {
  beforeEach(() => {
    useBtwStore.setState({ byParent: {} });
  });

  test('reopening a tab does not disturb a creation already under way', () => {
    useBtwStore.getState().setPanelState('parent-1', { creating: true, cancelRequested: true });

    openBtwTab('/repo', 'parent-1', { pending: true });

    expect(useBtwStore.getState().byParent['parent-1']).toMatchObject({
      creating: true,
      cancelRequested: true,
      pending: true,
      collapsed: false,
    });
  });
});
