import { type ConfigStore, type DirectoryScopedConfig, type ProviderWithModelList } from './types';

export const hasLiveCatalog = (state: Pick<ConfigStore, 'directoryScoped'>, directoryKey: string): boolean => (
    state.directoryScoped[directoryKey]?.providersLoaded === true
);

export const createEmptyDirectoryScopedConfig = (
    providers: ProviderWithModelList[] = [],
): DirectoryScopedConfig => ({
    providers,
    currentProviderId: "",
    currentModelId: "",
    currentVariant: undefined,
    selectedProviderId: "",
    defaultProviders: {},
    hostDefaultModel: undefined,
    selectionSource: "auto",
});
