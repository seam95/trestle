import { cancelBtwOperation, btwPendingComposerKey, destroyBtwSession } from '@/lib/btw';
import { clearChatDraft, createChatDraftIdentity, getChatDraftIdentityKey } from '@/lib/chatDraftPersistence';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { getBtwSessionID } from '@/lib/sessionBtwMetadata';
import { getAllSyncSessionMap } from '@/sync/sync-refs';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { useBtwStore } from '@/stores/useBtwStore';
import { useUIStore } from '@/stores/useUIStore';
import { buildBtwTabDedupeKey, buildContextPanelTabID } from '@/stores/ui/contextTabs';

export async function closeBtwTab(directory: string, parentSessionId: string): Promise<boolean> {
  if (!directory || !parentSessionId) return false;
  const tabID = buildContextPanelTabID('chat', buildBtwTabDedupeKey(parentSessionId));

  const store = useBtwStore.getState();
  const panel = store.byParent[parentSessionId];

  if (panel?.destroying && !panel.destroyFailed) return false;
  if (!useGlobalSessionsStore.getState().entityById.has(parentSessionId)) return false;

  if (panel?.creating) {
    cancelBtwOperation(parentSessionId);
    useUIStore.getState().closeContextPanelTab(directory, tabID);
    return true;
  }

  const forkSessionId = getBtwSessionID(getAllSyncSessionMap().get(parentSessionId));
  if (forkSessionId) {
    const removed = await destroyBtwSession({ parentSessionId, btwSessionId: forkSessionId, directory });
    if (!removed) return false;
    useUIStore.getState().closeContextPanelTab(directory, tabID);
    return true;
  }

  const pendingIdentity = createChatDraftIdentity(getRuntimeKey(), directory, btwPendingComposerKey(parentSessionId));
  if (pendingIdentity && getChatDraftIdentityKey(pendingIdentity)) {
    clearChatDraft(pendingIdentity, true);
  }
  store.clearPanelState(parentSessionId);
  useUIStore.getState().closeContextPanelTab(directory, tabID);
  return true;
}
