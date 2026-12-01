import { afterEach, expect, spyOn, test } from 'bun:test';

import { piClient } from '@/lib/pi/client';

import { usePiSubagentsStore } from './usePiSubagentsStore';

afterEach(() => {
  usePiSubagentsStore.setState({ bySession: {}, order: [] });
});

test('stop sends the execution the card saw and refreshes after a conflict', async () => {
  const stop = spyOn(piClient, 'stopSubagent').mockRejectedValue(new Error('stale execution'));
  const list = spyOn(piClient, 'listSubagents').mockResolvedValue([]);
  usePiSubagentsStore.setState({
    bySession: {
      'session-1': { subagents: [], resources: null, loaded: true, loading: false, error: null },
    },
    order: ['session-1'],
  });

  await expect(usePiSubagentsStore.getState().stop('session-1', 'child-1', 'exec-1'))
    .rejects.toThrow('stale execution');

  expect(stop.mock.calls[0]).toEqual(['session-1', 'child-1', 'exec-1']);
  expect(list.mock.calls[0]).toEqual(['session-1']);
  stop.mockRestore();
  list.mockRestore();
});
