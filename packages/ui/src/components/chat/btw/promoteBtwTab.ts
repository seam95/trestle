import { promoteBtwSession, type BtwSessionRef } from '@/lib/btw';
import { useUIStore } from '@/stores/useUIStore';
import { buildBtwTabDedupeKey, buildContextPanelTabID } from '@/stores/ui/contextTabs';

type PromoteTabDependencies = {
  promote: (ref: BtwSessionRef) => Promise<void>;
  closeTab: (directory: string, tabID: string) => void;
};

const defaultDependencies: PromoteTabDependencies = {
  promote: promoteBtwSession,
  closeTab: (directory, tabID) => useUIStore.getState().closeContextPanelTab(directory, tabID),
};

export async function promoteBtwTab(ref: BtwSessionRef, deps: PromoteTabDependencies = defaultDependencies): Promise<void> {
  await deps.promote(ref);
  deps.closeTab(ref.directory, buildContextPanelTabID('chat', buildBtwTabDedupeKey(ref.parentSessionId)));
}
