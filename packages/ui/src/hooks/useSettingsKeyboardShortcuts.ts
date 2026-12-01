import { useUIStore } from '@/stores/useUIStore';

export const handleSettingsShortcut = (): boolean | void => {
  const state = useUIStore.getState();
  state.setSettingsDialogOpen(!state.isSettingsDialogOpen);
};
