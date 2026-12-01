import { useUIStore } from '@/stores/useUIStore';
import { applySettingsTab } from '@/stores/settingsTabsStore';

export const openRemoteInstancesSettings = (): void => {
  applySettingsTab('remote-access', 'instances');
  useUIStore.getState().setSettingsPage('remote-access');
  useUIStore.getState().setSettingsDialogOpen(true);
};
