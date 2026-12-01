import { create } from 'zustand';
import type { PackagesCatalogResult } from '@pialo/contracts';
import { SUBAGENTS_PLUGIN_ID, SUBSESSIONS_PLUGIN_ID } from '@pialo/contracts';

import { piClient } from '@/lib/pi/client';

interface BuiltinPluginsStoreState {
  subagentsEnabled: boolean;
  subsessionsEnabled: boolean;
  loaded: boolean;
  refresh: () => Promise<void>;
}

let inFlight: Promise<void> | null = null;

const enabledOf = (catalog: PackagesCatalogResult, id: string): boolean =>
  catalog.extensions.find((entry) => entry.id === id)?.enabled ?? true;

export const useBuiltinPluginsStore = create<BuiltinPluginsStoreState>((set) => ({
  subagentsEnabled: true,
  subsessionsEnabled: true,
  loaded: false,
  refresh: () => {
    if (inFlight) return inFlight;
    inFlight = piClient.listPackages()
      .then((catalog) => {
        set({
          subagentsEnabled: enabledOf(catalog, SUBAGENTS_PLUGIN_ID),
          subsessionsEnabled: enabledOf(catalog, SUBSESSIONS_PLUGIN_ID),
          loaded: true,
        });
      })
      .catch(() => undefined)
      .finally(() => {
        inFlight = null;
      });
    return inFlight;
  },
}));
