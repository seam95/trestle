import { create } from 'zustand';

import {
  isKnownChatSettingsTab,
  isKnownGeneralSettingsTab,
  isKnownRemoteAccessSettingsTab,
  isTabbedSettingsPage,
  settingsEntryTab,
  settingsTabForAnchor,
  type ChatSettingsTab,
  type GeneralSettingsTab,
  type RemoteAccessSettingsTab,
  type SettingsTabId,
  type TabbedSettingsPage,
} from '@/lib/settings/pageTabs';
import type { SettingsPageSlug } from '@/lib/settings/metadata';

interface SettingsTabsState {
  general: GeneralSettingsTab;
  chat: ChatSettingsTab;
  remoteAccess: RemoteAccessSettingsTab;
  setGeneralTab: (tab: GeneralSettingsTab) => void;
  setChatTab: (tab: ChatSettingsTab) => void;
  setRemoteAccessTab: (tab: RemoteAccessSettingsTab) => void;
}

export const useSettingsTabsStore = create<SettingsTabsState>((set) => ({
  general: 'regular',
  chat: 'messages',
  remoteAccess: 'instances',
  setGeneralTab: (general) => set({ general }),
  setChatTab: (chat) => set({ chat }),
  setRemoteAccessTab: (remoteAccess) => set({ remoteAccess }),
}));

export const applySettingsTab = (page: TabbedSettingsPage, tab: SettingsTabId): void => {
  const state = useSettingsTabsStore.getState();
  switch (page) {
    case 'general':
      if (isKnownGeneralSettingsTab(tab)) state.setGeneralTab(tab);
      return;
    case 'chat':
      if (isKnownChatSettingsTab(tab)) state.setChatTab(tab);
      return;
    case 'remote-access':
      if (isKnownRemoteAccessSettingsTab(tab)) state.setRemoteAccessTab(tab);
      return;
  }
};

export const applySettingsEntryTab = (rawSlug: string | null | undefined): void => {
  const entry = settingsEntryTab(rawSlug);
  if (entry) applySettingsTab(entry.page, entry.tab);
};

export const applySettingsTabForSearchTarget = (itemId: string, page: SettingsPageSlug): void => {
  if (!isTabbedSettingsPage(page)) return;
  applySettingsTab(page, settingsTabForAnchor(page, itemId));
};
