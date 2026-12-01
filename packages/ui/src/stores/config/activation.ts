import { type ConfigSlice } from './types';
import { captureConfigRuntimeContext, isConfigRuntimeContextCurrent } from './runtime';
import { normalizeConfigPath as resolveConfigDirectory, toDirectoryKey, fromDirectoryKey } from './directories';
import { markStartupTrace } from '@/lib/startupTrace';
import { isConfigFresh, _providersLoadedAt } from './catalogLifecycle';

export const createDirectoryActivation: ConfigSlice<'activateDirectory'> = (set, get) => ({
    activateDirectory: async (directory, options) => {
        const runtimeContext = captureConfigRuntimeContext();
        const configDirectory = resolveConfigDirectory(directory);
        if (!configDirectory) {
            markStartupTrace('activateDirectory:skippedUnknownDirectory', { directory });
            return;
        }
        const directoryKey = toDirectoryKey(configDirectory);
        let snapshotHadProviders = false;

        set((state) => {
            const snapshot = state.directoryScoped[directoryKey];
            const carryManualModel = options?.preserveManualModel && state.activeDirectoryKey !== directoryKey
                && state.selectionSource === 'manual' && Boolean(state.currentProviderId && state.currentModelId);
            const manualModel = carryManualModel ? {
                currentProviderId: state.currentProviderId,
                currentModelId: state.currentModelId,
                currentVariant: state.currentVariant,
                currentVariantSelection: state.currentVariantSelection,
                selectionSource: 'manual' as const,
            } : null;
            const carriedOverride = !manualModel && options?.preserveManualModel
                && state.activeDirectoryKey !== directoryKey
                ? state.currentVariantSelection.override
                : undefined;
            const carriedVariant = carriedOverride === undefined ? null : {
                currentVariant: carriedOverride ?? undefined,
                currentVariantSelection: {
                    override: carriedOverride,
                    inherited: snapshot?.currentVariantSelection?.inherited !== undefined
                        ? snapshot.currentVariantSelection.inherited
                        : snapshot?.currentVariant,
                },
            };
            const carried = manualModel ?? carriedVariant;
            if (snapshot) {
                snapshotHadProviders = snapshot.providers.length > 0;
                return {
                    activeDirectoryKey: directoryKey,
                    directoryScoped: carried ? {
                        ...state.directoryScoped,
                        [directoryKey]: { ...snapshot, ...carried },
                    } : state.directoryScoped,
                    providers: snapshot.providers,
                    providersLoaded: snapshot.providersLoaded ?? snapshot.providers.length > 0,
                    currentProviderId: manualModel?.currentProviderId ?? snapshot.currentProviderId,
                    currentModelId: manualModel?.currentModelId ?? snapshot.currentModelId,
                    currentVariant: carried ? carried.currentVariant : snapshot.currentVariant,
                    currentVariantSelection: carried?.currentVariantSelection ?? snapshot.currentVariantSelection ?? { override: undefined, inherited: snapshot.currentVariant },
                    selectedProviderId: snapshot.selectedProviderId,
                    defaultProviders: snapshot.defaultProviders,
                    hostDefaultModel: snapshot.hostDefaultModel,
                    selectionSource: manualModel?.selectionSource ?? snapshot.selectionSource ?? "auto",
                };
            }

            return {
                activeDirectoryKey: directoryKey,
                directoryScoped: carried ? {
                    ...state.directoryScoped,
                    [directoryKey]: {
                        providers: [], defaultProviders: {},
                        selectedProviderId: '',
                        currentProviderId: '', currentModelId: '', ...carried,
                    },
                } : state.directoryScoped,
                providers: [],
                providersLoaded: false,
                currentProviderId: manualModel?.currentProviderId ?? "",
                currentModelId: manualModel?.currentModelId ?? "",
                currentVariant: carried?.currentVariant,
                currentVariantSelection: carried?.currentVariantSelection ?? { override: undefined, inherited: undefined },
                selectedProviderId: "",
                defaultProviders: {},
                hostDefaultModel: undefined,
                selectionSource: manualModel?.selectionSource ?? "auto",
            };
        });

        if (!get().isConnected) {
            return;
        }

        const requiredLoads: Promise<void | boolean>[] = [];
        if (snapshotHadProviders) {
            if (isConfigFresh(_providersLoadedAt, directoryKey)) {
                markStartupTrace('activateDirectory:providersFresh', { directoryKey });
            } else {
                markStartupTrace('activateDirectory:refreshProvidersBackground', { directoryKey });
                void get().loadProviders({ directory: fromDirectoryKey(directoryKey), source: 'activateDirectory:refresh' });
            }
        } else {
            requiredLoads.push(get().loadProviders({ directory: fromDirectoryKey(directoryKey), source: 'activateDirectory' }));
        }

        if (!isConfigRuntimeContextCurrent(runtimeContext)) return;
        await Promise.all(requiredLoads);
    },
});
