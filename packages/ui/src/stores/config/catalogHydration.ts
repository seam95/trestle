import { DIRECTORY_KEY_GLOBAL } from './directories';
import { captureConfigRuntimeContext, isConfigRuntimeContextCurrent } from './runtime';
import { readCachedCatalog } from '../configCatalogCache';
import { useConfigStore } from '../useConfigStore';
import { createEmptyDirectoryScopedConfig } from './directorySnapshots';
import { markStartupTrace } from '@/lib/startupTrace';
import { type DirectoryScopedConfig } from './types';

export const hydrateConfigCatalogFromCache = async (directoryKey: string): Promise<void> => {
    if (directoryKey === DIRECTORY_KEY_GLOBAL) return;
    const context = captureConfigRuntimeContext();
    const cached = await readCachedCatalog(context.runtimeKey, directoryKey);
    if (!cached || !isConfigRuntimeContextCurrent(context)) return;
    useConfigStore.setState((state) => {
        const snapshot = state.directoryScoped[directoryKey] ?? createEmptyDirectoryScopedConfig();
        const isActive = state.activeDirectoryKey === directoryKey;
        const providersLive = snapshot.providersLoaded === true || snapshot.providers.length > 0
            || (isActive && (state.providersLoaded || state.providers.length > 0));
        const providers = !providersLive && cached.providers?.length ? cached.providers : null;
        if (!providers) return state;
        markStartupTrace('configCatalogCache:hydrated', { directoryKey, providers: providers.length });
        const defaultProviders = cached.defaultProviders ? cached.defaultProviders : snapshot.defaultProviders;
        const nextSnapshot: DirectoryScopedConfig = {
            ...snapshot,
            providers,
            defaultProviders,
        };
        return {
            directoryScoped: { ...state.directoryScoped, [directoryKey]: nextSnapshot },
            ...(isActive ? { providers, defaultProviders } : {}),
        };
    });
};
