import { type ConfigSlice } from './types';
import { resolveInitialDirectoryKey } from './directories';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { type ModelMetadata } from '@/types';

export const createInitialConfigState: ConfigSlice<
    | 'activeDirectoryKey'
    | 'directoryScoped'
    | 'configRuntimeKey'
    | 'catalogReloadRevision'
    | 'providers'
    | 'providersLoaded'
    | 'currentProviderId'
    | 'currentModelId'
    | 'currentVariant'
    | 'currentVariantSelection'
    | 'selectedProviderId'
    | 'defaultProviders'
    | 'selectionSource'
    | 'isConnected'
    | 'hasEverConnected'
    | 'connectionPhase'
    | 'lastDisconnectReason'
    | 'lastInitFailure'
    | 'projectConfigErrors'
    | 'settingsOnlyProviders'
    | 'isInitialized'
    | 'modelsMetadata'
    | 'settingsDefaultModel'
    | 'settingsDefaultsLoaded'
    | 'settingsDefaultsUnavailable'
    | 'settingsDefaultVariant'
    | 'hostDefaultModel'
    | 'settingsAutoCreateWorktree'

    | 'settingsZenModel'
> = () => ({
    activeDirectoryKey: resolveInitialDirectoryKey(),
    directoryScoped: {},
    configRuntimeKey: getRuntimeKey(),
    catalogReloadRevision: 0,

    providers: [],
    providersLoaded: false,
    currentProviderId: "",
    currentModelId: "",
    currentVariant: undefined,
    currentVariantSelection: { override: undefined, inherited: undefined },
    selectedProviderId: "",
    defaultProviders: {},
    selectionSource: "auto",
    isConnected: false,
    hasEverConnected: false,
    connectionPhase: "connecting",
    lastDisconnectReason: null,
    lastInitFailure: null,
    projectConfigErrors: {},
    settingsOnlyProviders: {},
    isInitialized: false,
    modelsMetadata: new Map<string, ModelMetadata>(),
    settingsDefaultModel: undefined,
    settingsDefaultsLoaded: false,
    settingsDefaultsUnavailable: false,
    settingsDefaultVariant: undefined,
    hostDefaultModel: undefined,
    settingsAutoCreateWorktree: false,

    settingsZenModel: undefined,
});
