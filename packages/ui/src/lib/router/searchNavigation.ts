import type { SearchMessageTarget } from '@pialo/contracts';

import { openPiSubagentTab } from '@/components/chat/subagents/panel';
import { usePiSubagentsStore } from '@/stores/usePiSubagentsStore';
import { useUIStore } from '@/stores/useUIStore';

import { openSession } from './openSessionFromRoute';
import { requestSubagentFocus } from './subagentFocus';

export interface SearchNavigationDependencies {
  openSession?: typeof openSession;
  requestSubagentFocus?: typeof requestSubagentFocus;
  openSubagentTab?: (directory: string, ownerSessionId: string, childSessionId: string) => void;
}

export function createSearchNavigator(dependencies: SearchNavigationDependencies = {}) {
  const open = dependencies.openSession ?? openSession;
  const focusSubagent = dependencies.requestSubagentFocus ?? requestSubagentFocus;
  const openSubagentTab = dependencies.openSubagentTab ?? ((directory, ownerSessionId, childSessionId) => {
    openPiSubagentTab(directory, { sessionId: ownerSessionId, childSessionId });
  });

  const openSearchTarget = async (target: SearchMessageTarget, query: string): Promise<void> => {
    const trimmed = query.trim();
    if (target.kind === 'session') {
      await open(target.sessionId, { directory: target.directory, messageId: target.entryId });
      return;
    }
    await open(target.ownerSessionId, { directory: target.ownerDirectory });
    if (target.ownerDirectory) {
      if (useUIStore.getState().isMobile) {
        usePiSubagentsStore.getState().openModal(target.ownerSessionId, target.childSessionId);
      } else {
        openSubagentTab(target.ownerDirectory, target.ownerSessionId, target.childSessionId);
      }
    }
    focusSubagent({
      ownerSessionId: target.ownerSessionId,
      ownerDirectory: target.ownerDirectory,
      childSessionId: target.childSessionId,
      entryId: target.entryId,
      query: trimmed,
    });
  };

  return { openSearchTarget };
}

export const openSearchTarget = createSearchNavigator().openSearchTarget;
