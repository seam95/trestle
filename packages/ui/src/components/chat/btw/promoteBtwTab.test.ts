import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { openBtwTab } from './openBtwTab';
import { promoteBtwTab } from './promoteBtwTab';
import { useUIStore } from '@/stores/useUIStore';
import { buildBtwTabDedupeKey, buildContextPanelTabID } from '@/stores/ui/contextTabs';

const ref = { parentSessionId: 'parent-1', btwSessionId: 'fork-1', directory: '/project' };
const calls: string[] = [];
const closeTab = (directory: string, tabID: string) => { calls.push(`close ${directory} ${tabID}`); };
const promote = async () => { calls.push('promote'); };

describe('promoteBtwTab', () => {
  beforeEach(() => {
    calls.length = 0;
    useUIStore.setState({ contextPanelByDirectory: {} });
  });

  afterEach(() => {
    useUIStore.setState({ contextPanelByDirectory: {} });
  });

  // The side tab is the panel's, not the fork's: clearing the btw state alone leaves it open as an empty draft.
  test('closes the side tab under the parent once the fork is promoted', async () => {
    openBtwTab('/project', 'parent-1');
    const open = useUIStore.getState().contextPanelByDirectory['/project']?.tabs.map((tab) => tab.id) ?? [];

    await promoteBtwTab(ref, { promote, closeTab });

    expect(calls).toEqual(['promote', `close /project ${buildContextPanelTabID('chat', buildBtwTabDedupeKey('parent-1'))}`]);
    expect(open).toContain(buildContextPanelTabID('chat', buildBtwTabDedupeKey('parent-1')));
  });

  test('leaves the side tab alone when the promote fails', async () => {
    await expect(promoteBtwTab(ref, { promote: async () => { throw new Error('unlink failed'); }, closeTab })).rejects.toThrow('unlink failed');

    expect(calls).toEqual([]);
  });
});
