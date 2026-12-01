import { subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';
import { configRuntime } from './runtime';
import { invalidatePialoDefaultsCache } from './defaults';
import {
    _providersLoadedAt,
    _providersStaleAt,
} from './catalogLifecycle';
import { _inFlightProviders } from './catalogRequests';
import { resetConfigInitialization } from './connection';
import { resetModelsMetadataRequest } from './metadata';
import { useConfigStore } from '../useConfigStore';
import { type ModelMetadata } from '@/types';
import { hydrateConfigCatalogFromCache } from './catalogHydration';
import { toDirectoryKey, toConfigDirectoryKey } from './directories';
import { isChatDraftOpen } from './projectDefaults';
import { refreshKnownProviderDirectories } from './providers';
import { subscribeToConfigChanges, scopeMatches } from '@/lib/configSync';
import { piClient } from '@/lib/pi/client';
import { subscribeToSyncConfigChanges } from '@/sync/sync-refs';
import { useDirectoryStore } from '@/stores/useDirectoryStore';
import { markStartupTrace } from '@/lib/startupTrace';


let unsubscribeConfigRuntimeChanges: (() => void) | null = null;
let unsubscribeConfigStoreChanges: (() => void) | null = null;
let unsubscribeConfigStoreDirectoryChanges: (() => void) | null = null;
let unsubscribeConfigStoreSyncConfigChanges: (() => void) | null = null;
let unsubscribeConfigStoreRoutingChanges: (() => void) | null = null;
let unsubscribePiDefaults: (() => void) | null = null;
let configCatalogHydrationSubscribed = false;

export const subscribeConfigRuntimeChanges = (): void => {
    if (unsubscribeConfigRuntimeChanges) return;
    unsubscribeConfigRuntimeChanges = subscribeRuntimeEndpointChanged((detail) => {
        configRuntime.generation += 1;
        invalidatePialoDefaultsCache();
        _providersLoadedAt.clear();
        _providersStaleAt.clear();
        _inFlightProviders.clear();
        resetConfigInitialization();
        resetModelsMetadataRequest();
        if (detail.runtimeKey === detail.previousRuntimeKey) return;
        configRuntime.instanceGeneration += 1;
        useConfigStore.setState({
            configRuntimeKey: detail.runtimeKey,
            modelsMetadata: new Map<string, ModelMetadata>(),
            directoryScoped: {},
            projectConfigErrors: {},
            lastInitFailure: null,
            settingsOnlyProviders: {},
            providers: [],
            providersLoaded: false,
            currentProviderId: '',
            currentModelId: '',
            currentVariant: undefined,
            currentVariantSelection: { override: undefined, inherited: undefined },
            selectedProviderId: '',
            defaultProviders: {},
            hostDefaultModel: undefined,
            settingsDefaultModel: undefined,
            settingsDefaultVariant: undefined,
            settingsDefaultsLoaded: false,
            settingsDefaultsUnavailable: false,
            settingsZenModel: undefined,
            selectionSource: 'auto',
            isInitialized: false,
            isConnected: false,
        });
    });
};

export const subscribeConfigStoreChanges = (): void => {
    if (typeof window !== "undefined") {
        window.__zustand_config_store__ = useConfigStore;
    }

    if (typeof window !== "undefined" && !configCatalogHydrationSubscribed) {
        configCatalogHydrationSubscribed = true;
        const hydrateActiveCatalog = () => void hydrateConfigCatalogFromCache(useConfigStore.getState().activeDirectoryKey);
        if (useConfigStore.persist.hasHydrated()) hydrateActiveCatalog();
        else useConfigStore.persist.onFinishHydration(hydrateActiveCatalog);
    }
    if (!unsubscribeConfigStoreChanges) {
        unsubscribeConfigStoreChanges = subscribeToConfigChanges(async (event) => {
            const tasks: Promise<void>[] = [];

            piClient.clearConfigCache();

            if (scopeMatches(event, "providers")) {
                tasks.push(refreshKnownProviderDirectories('configChange:providers'));
            }

            if (tasks.length > 0) {
                await Promise.all(tasks);
            }
        });
    }

    if (!unsubscribeConfigStoreSyncConfigChanges) {
        unsubscribeConfigStoreSyncConfigChanges = subscribeToSyncConfigChanges((directory, config) => {
            useConfigStore.getState().applyHostConfigDefaults(directory, 'syncConfig', config);
        });
    }

    if (!unsubscribePiDefaults) {
        unsubscribePiDefaults = piClient.subscribePushes((push) => {
            const state = useConfigStore.getState();
            if (push.channel !== 'host.defaultsChanged' && push.channel !== 'server.welcome') return;
            if (push.channel === 'host.defaultsChanged' || state.settingsDefaultsLoaded) invalidatePialoDefaultsCache();
            void state.loadSessionDefaults();
        });
    }

    if (typeof window !== "undefined" && !unsubscribeConfigStoreDirectoryChanges) {
        unsubscribeConfigStoreDirectoryChanges = useDirectoryStore.subscribe((state, prevState) => {
            const nextKey = toDirectoryKey(state.currentDirectory);
            const prevKey = toDirectoryKey(prevState.currentDirectory);
            if (nextKey === prevKey) {
                return;
            }

            markStartupTrace('directoryStore:changed', { previous: prevKey, next: nextKey });
            if (isChatDraftOpen()) return;
            void hydrateConfigCatalogFromCache(toConfigDirectoryKey(state.currentDirectory));
            void useConfigStore.getState().activateDirectory(state.currentDirectory);
        });
    }

    if (typeof window !== "undefined" && !unsubscribeConfigStoreRoutingChanges) {
        const drop = () => useConfigStore.getState().dropStaleAutoSelection();
        const unsubscribeSelf = useConfigStore.subscribe((state, prevState) => {
            if (state.settingsDefaultsLoaded && !prevState.settingsDefaultsLoaded) drop();
        });
        unsubscribeConfigStoreRoutingChanges = () => {
            unsubscribeSelf();
        };
    }
};
