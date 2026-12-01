import { type ConfigRuntimeContext, isSameConfigRuntimeContext, isConfigRuntimeContextCurrent, captureConfigRuntimeContext } from './runtime';
import { type DesktopSettings } from '@/lib/desktop';
import { markStartupTrace } from '@/lib/startupTrace';
import { loadDesktopSettings } from '@/lib/persistence';
import { type ConfigSlice, type ConfigStore } from './types';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { fromDirectoryKey } from './directories';
import { getProjectDefaultsForConfigDirectory } from './projectDefaults';
import { resolveGitGenerationModelSelection } from './selectionResolution';
import type { HostDefaultModelSetting } from '@pialo/contracts';
import { piClient } from '@/lib/pi/client';
import { parseModelSelection } from '@/lib/modelIdentifier';
import { z } from 'zod';

interface SessionModelDefaults {
    defaultModel?: string;
    defaultVariant?: string;
}

interface PialoDefaults {
    autoCreateWorktree?: boolean;
    zenModel?: string;
    dictationEnabled?: boolean;
    dictationAutoSend?: boolean;
    sttProvider?: 'local' | 'openai-compatible';
    sttServerUrl?: string;
    sttEndpointPath?: string;
    sttModel?: string;
    sttLocalModel?: string;
    sttLanguage?: string;
}

interface DefaultsSnapshot {
    model: SessionModelDefaults | null;
    preferences: PialoDefaults | null;
}

const PIALO_DEFAULTS_FRESH_MS = 15_000;
const thinkingLevel = z.enum(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);

let pialoDefaultsCache: {
    at: number;
    context: ConfigRuntimeContext;
    request: Promise<DefaultsSnapshot | null>;
} | null = null;
let pialoDefaultsUserRevision = 0;

export const invalidatePialoDefaultsCache = (): void => {
    pialoDefaultsCache = null;
    pialoDefaultsUserRevision += 1;
};

const fetchPialoDefaults = (context: ConfigRuntimeContext): Promise<DefaultsSnapshot | null> => {
    const now = Date.now();
    if (
        pialoDefaultsCache
        && isSameConfigRuntimeContext(pialoDefaultsCache.context, context)
        && now - pialoDefaultsCache.at < PIALO_DEFAULTS_FRESH_MS
    ) {
        return pialoDefaultsCache.request;
    }
    const request = requestPialoDefaults(context);
    const cacheEntry = { at: now, context, request };
    pialoDefaultsCache = cacheEntry;
    void request.then((result) => {
        if ((!result?.model || !result.preferences) && pialoDefaultsCache === cacheEntry) {
            pialoDefaultsCache = null;
        }
    }).catch(() => {
        if (pialoDefaultsCache === cacheEntry) pialoDefaultsCache = null;
    });
    return request;
};

const toSessionModelDefaults = (data: DesktopSettings | null, host: HostDefaultModelSetting | null | undefined): SessionModelDefaults | null => {
    if (host === undefined || (!host?.configured && !data)) return null;
    const defaultModel = host?.configured
        ? (host.model ? `${host.model.provider}/${host.model.id}` : '')
        : data?.defaultModel?.trim();
    const defaultVariant = host?.thinkingLevel ?? (host?.configured ? '' : data?.defaultVariant?.trim());
    return { defaultModel: defaultModel || undefined, defaultVariant: defaultVariant || undefined };
};

const toPialoDefaults = (data: DesktopSettings): PialoDefaults => {
    const zenModel = data.zenModel ?? '';

    return {
        autoCreateWorktree: data.autoCreateWorktree,
        zenModel: zenModel.length > 0 ? zenModel : undefined,
        dictationEnabled: data.dictationEnabled,
        dictationAutoSend: data.dictationAutoSend,
        sttProvider: data.sttProvider,
        sttServerUrl: data.sttServerUrl,
        sttEndpointPath: data.sttEndpointPath,
        sttModel: data.sttModel,
        sttLocalModel: data.sttLocalModel,
        sttLanguage: data.sttLanguage,
    };
};

const requestPialoDefaults = async (context: ConfigRuntimeContext): Promise<DefaultsSnapshot | null> => {
    markStartupTrace('config.defaults:start');
    const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const finish = (source: string, result: DefaultsSnapshot | null) => {
        const ended = typeof performance !== 'undefined' ? performance.now() : Date.now();
        markStartupTrace('config.defaults:end', {
            source,
            durationMs: Math.round(ended - started),
            hasDefaultModel: Boolean(result?.model?.defaultModel),
        });
        return result;
    };
    try {
        const [data, host] = await Promise.all([
            loadDesktopSettings().catch(() => null),
            piClient.getDefaultModelSetting().catch((error: unknown) => {
                if (piClient.errorCodeOf(error) === 'UNKNOWN_METHOD') return null;
                return undefined;
            }),
        ]);
        if (!isConfigRuntimeContextCurrent(context)) {
            return finish('stale', null);
        }
        const model = toSessionModelDefaults(data, host);
        const preferences = data ? toPialoDefaults(data) : null;
        return finish('settings', { model, preferences });
    } catch (error) {
        markStartupTrace('config.defaults:error', { error: error instanceof Error ? error.message : String(error) });
        return finish('error', null);
    }
};

export const createSettingsDefaults: ConfigSlice<
    | 'loadSessionDefaults'
    | 'saveSessionDefaults'
    | 'setSettingsAutoCreateWorktree'

    | 'setSettingsZenModel'
    | 'getResolvedGitGenerationModel'
> = (set, get) => ({
    loadSessionDefaults: async () => {
        const runtimeContext = captureConfigRuntimeContext();
        const revision = pialoDefaultsUserRevision;
        const snapshot = await fetchPialoDefaults(runtimeContext);
        if (!isConfigRuntimeContextCurrent(runtimeContext) || revision !== pialoDefaultsUserRevision || !snapshot) return false;

        const { model, preferences } = snapshot;
        set((state) => {
            const next: Partial<ConfigStore> = {
                configRuntimeKey: runtimeContext.runtimeKey,
                settingsDefaultsUnavailable: model === null,
            };
            if (model) Object.assign(next, {
                settingsDefaultsLoaded: true,
                settingsDefaultModel: model.defaultModel,
                settingsDefaultVariant: model.defaultVariant,
            } satisfies Partial<ConfigStore>);
            if (preferences) Object.assign(next, {
                settingsAutoCreateWorktree: preferences.autoCreateWorktree ?? false,
                settingsZenModel: preferences.zenModel,
                dictationEnabled: preferences.dictationEnabled ?? state.dictationEnabled,
                dictationAutoSend: preferences.dictationAutoSend ?? state.dictationAutoSend,
                sttProvider: preferences.sttProvider ?? state.sttProvider,
                sttServerUrl: preferences.sttServerUrl ?? state.sttServerUrl,
                sttModel: preferences.sttModel ?? state.sttModel,
                sttEndpointPath: preferences.sttEndpointPath ?? state.sttEndpointPath,
                sttLocalModel: preferences.sttLocalModel ?? state.sttLocalModel,
                sttLanguage: preferences.sttLanguage ?? state.sttLanguage,
            } satisfies Partial<ConfigStore>);
            return next;
        });
        const state = get();
        const projectDefaults = getProjectDefaultsForConfigDirectory(fromDirectoryKey(state.activeDirectoryKey));
        if (model && !useSessionUIStore.getState().currentSessionId && state.selectionSource === 'auto'
            && state.currentVariantSelection.override === undefined) {
            state.applyDefaultModelSelection(projectDefaults);
        }
        markStartupTrace('config.defaults:published');
        return model !== null;
    },

    saveSessionDefaults: async (update) => {
        const context = captureConfigRuntimeContext();
        const desktop = await loadDesktopSettings().catch(() => null);
        if (!isConfigRuntimeContextCurrent(context)) return;
        const legacyModel = parseModelSelection(desktop?.defaultModel, desktop?.defaultVariant);
        if (!legacyModel) await piClient.setDefaultModelSetting(update);
        else {
            const legacy = { model: { provider: legacyModel.providerID, id: legacyModel.modelID } };
            const level = thinkingLevel.safeParse(legacyModel.variant).data;
            await piClient.setDefaultModelSetting({
                ...update,
                legacy: level === undefined ? legacy : { ...legacy, thinkingLevel: level },
            });
        }
        if (!isConfigRuntimeContextCurrent(context)) return;
        invalidatePialoDefaultsCache();
        await get().loadSessionDefaults();
    },
 
    setSettingsAutoCreateWorktree: (enabled: boolean) => {
        set({ settingsAutoCreateWorktree: enabled });
    },


    setSettingsZenModel: (model: string | undefined) => {
        set({ settingsZenModel: model });
    },

    getResolvedGitGenerationModel: () => {
        const state = get();
        return resolveGitGenerationModelSelection({
            providers: state.providers,
            settingsZenModel: state.settingsZenModel,
        });
    },
});
