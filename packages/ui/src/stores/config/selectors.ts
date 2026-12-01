import { type ProviderWithModelList, type ConfigStore, type ProviderModel, type ConfigSlice } from './types';
import { toConfigDirectoryKey } from './directories';
import { findCatalogModel } from '@/lib/pi/model';
import { isMissingFromCatalog } from './selectionResolution';
import { hasLiveCatalog } from './directorySnapshots';
import { resolveModelMetadata } from './metadata';

export const selectProvidersForDirectory = (
    state: Pick<ConfigStore, "providers" | "directoryScoped" | "activeDirectoryKey">,
    directory?: string | null,
): ProviderWithModelList[] => {
    if (directory == null) return state.providers;
    const directoryKey = toConfigDirectoryKey(directory);
    if (directoryKey === state.activeDirectoryKey) {
        return state.providers;
    }
    return state.directoryScoped[directoryKey]?.providers ?? EMPTY_PROVIDERS;
};

export const EMPTY_PROVIDERS: ProviderWithModelList[] = [];

export const selectIsModelMissingFromCatalog = (
    state: Pick<ConfigStore, "providers" | "directoryScoped" | "activeDirectoryKey">,
    directory: string | null | undefined,
    providerId: string,
    modelId: string,
): boolean => {
    if (!providerId || !modelId) return false;
    const directoryKey = directory == null ? state.activeDirectoryKey : toConfigDirectoryKey(directory);
    return isMissingFromCatalog(
        selectProvidersForDirectory(state, directory),
        hasLiveCatalog(state, directoryKey),
        providerId,
        modelId,
    );
};

export const selectSettingsOnlyProvidersForDirectory = (
    state: Pick<ConfigStore, "settingsOnlyProviders" | "activeDirectoryKey">,
    directory?: string | null,
): ProviderWithModelList[] => {
    const directoryKey = directory == null ? state.activeDirectoryKey : toConfigDirectoryKey(directory);
    return state.settingsOnlyProviders[directoryKey] ?? EMPTY_PROVIDERS;
};

export const selectKnownCatalogModel = (
    state: Pick<ConfigStore, 'providers' | 'directoryScoped'>,
    providerId: string,
    modelId: string,
): ProviderModel | undefined => {
    if (!providerId || !modelId) return undefined;
    const fromProviders = (providers: ProviderWithModelList[]) =>
        findCatalogModel(providers.find((provider) => provider.id === providerId)?.models, modelId);
    const active = fromProviders(state.providers);
    if (active) return active;
    for (const snapshot of Object.values(state.directoryScoped)) {
        const known = fromProviders(snapshot.providers);
        if (known) return known;
    }
    return undefined;
};


export const createConfigGetters: ConfigSlice<
    | 'getCurrentProvider'
    | 'getCurrentModel'
    | 'getModelMetadata'
> = (set, get) => ({
    getCurrentProvider: () => {
        const { providers, currentProviderId } = get();
        return providers.find((p) => p.id === currentProviderId);
    },

    getCurrentModel: () => {
        const provider = get().getCurrentProvider();
        const { currentModelId } = get();
        if (!provider) {
            return undefined;
        }
        return findCatalogModel(provider.models, currentModelId);
    },

    getModelMetadata: (providerId: string, modelId: string) => {
        const { modelsMetadata, providers } = get();
        return resolveModelMetadata(modelsMetadata, providers, providerId, modelId);
    },
});
