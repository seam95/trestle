import React from 'react';

import { parsePiSubagentTabDedupeKey } from '@/components/chat/subagents/panel';
import {
  arePiSubagentTabMetaMapsEqual,
  buildPiSubagentTabMetaMap,
  EMPTY_PI_SUBAGENT_TAB_META_MAP,
  type PiSubagentTabMeta,
} from '@/components/layout/contextPanelSessionTitles';
import { usePiSubagentsStore } from '@/stores/usePiSubagentsStore';

export function usePiSubagentTabMetaMap(
  tabs: readonly { dedupeKey: string }[],
  enabled: boolean,
): ReadonlyMap<string, PiSubagentTabMeta> {
  const snapshotRef = React.useRef<ReadonlyMap<string, PiSubagentTabMeta>>(EMPTY_PI_SUBAGENT_TAB_META_MAP);
  const tabsRef = React.useRef(tabs);
  tabsRef.current = tabs;

  const piSubagentTabs = React.useMemo(
    () => (enabled ? tabs.filter((tab) => parsePiSubagentTabDedupeKey(tab.dedupeKey) !== null) : []),
    [enabled, tabs],
  );
  const wanted = piSubagentTabs.length > 0;

  React.useEffect(() => {
    for (const tab of piSubagentTabs) {
      const ref = parsePiSubagentTabDedupeKey(tab.dedupeKey);
      if (ref) usePiSubagentsStore.getState().ensureLoaded(ref.sessionId);
    }
  }, [piSubagentTabs]);

  return React.useSyncExternalStore(
    React.useCallback((notify: () => void) => (wanted ? usePiSubagentsStore.subscribe(notify) : () => undefined), [wanted]),
    React.useCallback(() => {
      const next = buildPiSubagentTabMetaMap(tabsRef.current, usePiSubagentsStore.getState().bySession);
      if (arePiSubagentTabMetaMapsEqual(snapshotRef.current, next)) {
        return snapshotRef.current;
      }
      snapshotRef.current = next;
      return next;
    }, []),
    () => EMPTY_PI_SUBAGENT_TAB_META_MAP,
  );
}
