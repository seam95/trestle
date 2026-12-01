import type { ContextZonePlacement } from '@/lib/workspace/zones';
import { CONTEXT_ZONES, getZoneView, settleZones, withZoneView, zoneOfMode } from '@/lib/workspace/zones';
import { ensureSubagentsSummaryTab } from './contextPanelState';
import {
  buildSubagentSessionTabDedupeKey,
  createContextPanelTab,
  parsePiSubagentTabDedupeKey,
  parseSessionTabDedupeKey,
} from './contextTabs';
import type { ContextPanelDirectoryState, ContextPanelTab } from './types';

export type ContextPanelChildParentResolver = (childSessionId: string) => string | null;

export const migrateContextPanelTabV35 = (
  tab: ContextPanelTab,
  resolveChildParent: ContextPanelChildParentResolver,
): ContextPanelTab => {
  if (tab.mode === 'chat') {
    const pi = parsePiSubagentTabDedupeKey(tab.dedupeKey);
    if (pi) {
      return createContextPanelTab({
        mode: 'subagents',
        dedupeKey: tab.dedupeKey,
        label: tab.label,
        sessionTitleFallback: tab.sessionTitleFallback,
        readOnly: true,
        ownerSessionId: pi.sessionId,
      });
    }

    const childSessionId = parseSessionTabDedupeKey(tab.dedupeKey);
    if (childSessionId && tab.readOnly) {
      const parentSessionId = resolveChildParent(childSessionId);
      if (parentSessionId) {
        return createContextPanelTab({
          mode: 'subagents',
          dedupeKey: buildSubagentSessionTabDedupeKey(childSessionId),
          label: tab.label,
          sessionTitleFallback: tab.sessionTitleFallback,
          readOnly: true,
          targetDirectory: tab.targetDirectory,
          ownerSessionId: parentSessionId,
        });
      }
    }
  }

  return tab;
};

export const migrateContextPanelDirectoryV35 = (
  panel: ContextPanelDirectoryState,
  placement: ContextZonePlacement,
  resolveChildParent: ContextPanelChildParentResolver,
): ContextPanelDirectoryState => {
  const replacements = new Map<string, ContextPanelTab>();
  const seen = new Set<string>();
  const migratedTabs: ContextPanelTab[] = [];

  for (const tab of panel.tabs) {
    const migrated = migrateContextPanelTabV35(tab, resolveChildParent);
    if (seen.has(migrated.id)) {
      const index = migratedTabs.findIndex((candidate) => candidate.id === migrated.id);
      if (index !== -1 && migrated.touchedAt > migratedTabs[index].touchedAt) migratedTabs[index] = migrated;
      replacements.set(tab.id, migratedTabs.find((candidate) => candidate.id === migrated.id) ?? migrated);
      continue;
    }
    seen.add(migrated.id);
    replacements.set(tab.id, migrated);
    migratedTabs.push(migrated);
  }

  const hasSubagentsDetail = migratedTabs.some((tab) => tab.mode === 'subagents' && tab.dedupeKey !== 'subagents');
  const detailOwner = migratedTabs.find((tab) => tab.mode === 'subagents' && tab.dedupeKey !== 'subagents')?.ownerSessionId ?? null;
  const tabs = hasSubagentsDetail ? ensureSubagentsSummaryTab(migratedTabs, detailOwner) : migratedTabs;

  let next: ContextPanelDirectoryState = { ...panel, tabs };
  for (const zone of CONTEXT_ZONES) {
    const view = getZoneView(panel, zone);
    const migrated = view.activeTabId ? replacements.get(view.activeTabId) : undefined;
    if (!migrated) continue;

    const targetZone = zoneOfMode(placement, migrated.mode);
    if (targetZone === zone) {
      next = withZoneView(next, zone, { activeTabId: migrated.id, isOpen: view.isOpen });
      continue;
    }

    const targetView = getZoneView(next, targetZone);
    const targetActive = targetView.activeTabId
      ? next.tabs.find((tab) => tab.id === targetView.activeTabId) ?? null
      : null;
    if (!targetView.isOpen || !targetActive) {
      next = withZoneView(next, targetZone, { activeTabId: migrated.id, isOpen: view.isOpen });
    }
  }

  return settleZones(next, placement);
};

export const migrateContextPanelByDirectoryV35 = (
  panels: Record<string, ContextPanelDirectoryState>,
  placement: ContextZonePlacement,
  resolveChildParent: ContextPanelChildParentResolver,
): Record<string, ContextPanelDirectoryState> => Object.fromEntries(
  Object.entries(panels).map(([directory, panel]) => [
    directory,
    migrateContextPanelDirectoryV35(panel, placement, resolveChildParent),
  ]),
);
