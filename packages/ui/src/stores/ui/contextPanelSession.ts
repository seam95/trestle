import { getRuntimeKey } from '@/lib/runtime-switch';
import {
  getZoneView,
  resolveZoneActiveTabId,
  settleZones,
  withZoneView,
  zoneOfMode,
} from '@/lib/workspace/zones';
import type { ContextZone, ContextZonePlacement } from '@/lib/workspace/zones';
import {
  buildContextPanelOwnerKey,
  filterContextPanelTabsForOwner,
  isContextPanelSummaryTab,
  parseBtwTabDedupeKey,
  parseSessionTabDedupeKey,
} from './contextTabs';
import type { ContextPanelDirectoryState, ContextPanelOwnerView, ContextPanelTab } from './types';

export type ContextPanelSessionMode = 'chat' | 'subagents';

export type ContextPanelSessionScope = {
  ownerSessionId: string | null;
  ownerKey: string;
};

let ownerScopeForActions: ContextPanelSessionScope = { ownerSessionId: null, ownerKey: '' };

export const setContextPanelOwnerScope = (scope: ContextPanelSessionScope): void => {
  ownerScopeForActions = scope;
};

export const setContextPanelOwnerSessionId = (sessionId: string | null): void => {
  setContextPanelOwnerScope({
    ownerSessionId: sessionId,
    ownerKey: buildContextPanelOwnerKey(getRuntimeKey(), sessionId),
  });
};

export const contextPanelOwnerSessionScope = (): ContextPanelSessionScope => ownerScopeForActions;

export const contextPanelOwnerKey = (runtimeKey: string, sessionId: string | null): string =>
  buildContextPanelOwnerKey(runtimeKey, sessionId);

export const contextPanelSessionScope = (runtimeKey: string, sessionId: string | null): ContextPanelSessionScope => ({
  ownerSessionId: sessionId,
  ownerKey: contextPanelOwnerKey(runtimeKey, sessionId),
});

export const contextPanelSessionTabs = (
  panel: ContextPanelDirectoryState | undefined,
  ownerSessionId: string | null,
  ownerKey?: string | null,
): ContextPanelTab[] => (panel ? filterContextPanelTabsForOwner(panel.tabs, ownerSessionId, ownerKey) : []);

export const pickContextPanelChatTab = (
  tabs: readonly ContextPanelTab[],
): ContextPanelTab | null => {
  const chatTabs = tabs.filter((tab) => tab.mode === 'chat');
  const btw = chatTabs
    .filter((tab) => parseBtwTabDedupeKey(tab.dedupeKey) !== null)
    .reduce<ContextPanelTab | null>((best, tab) => (!best || tab.touchedAt >= best.touchedAt ? tab : best), null);
  if (btw) return btw;
  return chatTabs
    .filter((tab) => parseSessionTabDedupeKey(tab.dedupeKey) !== null)
    .reduce<ContextPanelTab | null>((best, tab) => (!best || tab.touchedAt >= best.touchedAt ? tab : best), null);
};

export const pickContextPanelSubagentsTab = (
  tabs: readonly ContextPanelTab[],
): ContextPanelTab | null => tabs.find((tab) => tab.mode === 'subagents' && isContextPanelSummaryTab(tab))
  ?? tabs
    .filter((tab) => tab.mode === 'subagents')
    .reduce<ContextPanelTab | null>((best, tab) => (!best || tab.touchedAt >= best.touchedAt ? tab : best), null);

export const pickContextPanelDefaultSessionTab = (
  tabs: readonly ContextPanelTab[],
  mode: ContextPanelSessionMode,
): ContextPanelTab | null => {
  if (mode === 'chat') {
    return tabs
      .filter((tab) => tab.mode === 'chat' && parseBtwTabDedupeKey(tab.dedupeKey) !== null)
      .reduce<ContextPanelTab | null>((best, tab) => (!best || tab.touchedAt >= best.touchedAt ? tab : best), null);
  }
  return tabs.find((tab) => tab.mode === 'subagents' && isContextPanelSummaryTab(tab)) ?? null;
};

const isSessionTab = (tab: ContextPanelTab | null): boolean => tab !== null
  && (tab.mode === 'chat' || tab.mode === 'subagents');

const readModeView = (current: ContextPanelDirectoryState, placement: ContextZonePlacement, mode: ContextPanelSessionMode) => {
  const view = getZoneView(current, zoneOfMode(placement, mode));
  const activeTab = view.activeTabId
    ? current.tabs.find((tab) => tab.id === view.activeTabId) ?? null
    : null;
  if (!isSessionTab(activeTab)) {
    return { activeTabId: null, isOpen: false };
  }
  return { activeTabId: view.activeTabId, isOpen: view.isOpen };
};

export const rememberContextPanelOwnerView = (
  current: ContextPanelDirectoryState,
  ownerKey: string,
  placement: ContextZonePlacement,
): ContextPanelDirectoryState => {
  const view: ContextPanelOwnerView = {
    chat: readModeView(current, placement, 'chat'),
    subagents: readModeView(current, placement, 'subagents'),
    touchedAt: Date.now(),
  };
  const entries = Object.entries({ ...current.ownerViews, [ownerKey]: view })
    .sort((a, b) => b[1].touchedAt - a[1].touchedAt)
    .slice(0, 8);
  return { ...current, ownerViews: Object.fromEntries(entries) };
};

export const restoreContextPanelOwnerView = (
  current: ContextPanelDirectoryState,
  ownerKey: string,
  visibleTabs: readonly ContextPanelTab[],
  placement: ContextZonePlacement,
  modes: readonly ContextPanelSessionMode[] = ['chat', 'subagents'],
): ContextPanelDirectoryState => {
  const remembered = current.ownerViews[ownerKey];
  const zones = [...new Set(modes.map((mode) => zoneOfMode(placement, mode)))];
  let next = current;
  for (const zone of zones) {
    const currentView = getZoneView(next, zone);
    const currentTab = currentView.activeTabId
      ? next.tabs.find((tab) => tab.id === currentView.activeTabId) ?? null
      : null;
    const showsOtherSurface = currentView.isOpen && currentTab !== null && !isSessionTab(currentTab);
    if (showsOtherSurface) continue;

    const zoneTabs = visibleTabs.filter((tab) => zoneOfMode(placement, tab.mode) === zone);
    const sessionTabs = zoneTabs.filter(isSessionTab);
    const rememberedViews = modes
      .filter((mode) => zoneOfMode(placement, mode) === zone)
      .map((mode) => remembered?.[mode])
      .filter((view): view is NonNullable<typeof view> => Boolean(view));
    const savedViews = rememberedViews.filter((view) => {
      if (!view.activeTabId) return true;
      const tab = current.tabs.find((candidate) => candidate.id === view.activeTabId) ?? null;
      return tab === null || isSessionTab(tab);
    });
    const savedTab = savedViews
      .map((view) => (view.activeTabId ? sessionTabs.find((tab) => tab.id === view.activeTabId) ?? null : null))
      .find((tab): tab is ContextPanelTab => tab !== null) ?? null;
    const fallback = pickContextPanelDefaultSessionTab(sessionTabs, 'chat')
      ?? pickContextPanelDefaultSessionTab(sessionTabs, 'subagents');
    const target = savedTab ?? fallback;
    const wantsOpen = rememberedViews.length === 0 || savedViews.some((view) => view.isOpen);
    next = withZoneView(next, zone, {
      isOpen: wantsOpen && target !== null,
      expanded: currentView.expanded && wantsOpen && target !== null,
      activeTabId: target?.id ?? null,
    });
  }
  return settleZones(next, placement);
};

export const resolveVisibleZoneActiveTab = (
  panel: ContextPanelDirectoryState,
  placement: ContextZonePlacement,
  zone: ContextZone,
  ownerSessionId: string | null,
  ownerKey?: string | null,
): ContextPanelTab | null => {
  const visibleTabs = filterContextPanelTabsForOwner(panel.tabs, ownerSessionId, ownerKey);
  const activeTabId = resolveZoneActiveTabId(visibleTabs, placement, zone, getZoneView(panel, zone).activeTabId);
  return activeTabId ? visibleTabs.find((tab) => tab.id === activeTabId) ?? null : null;
};
