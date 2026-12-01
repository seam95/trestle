import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import type { Config } from '@/lib/pi/model';
import type { ModelMetadata } from '@/types';
import type { DesktopSettings } from '@/lib/desktop';
import { subscribeRuntimeEndpointChanged, switchRuntimeEndpoint } from '@/lib/runtime-switch';
import { directoryEnvironment } from './test-support/directoryEnvironment';
import { flushDeferredStorage } from './utils/safeStorage';

const environment = directoryEnvironment({ home: '/workspace', fakeTimers: false });

const DIRECTORY = '/workspace/project';
const OTHER_DIRECTORY = '/workspace/other';
const STORAGE_KEY = 'config-store';

let storage = new Map<string, string>();
let liveProviderId = 'live';
let liveProviderIdsByDirectory = new Map<string, string>();
let liveProviderVariants: string[] | undefined;
let getProvidersCalls = 0;
let getConfigCalls = 0;
let configByDirectory = new Map<string, Config>();
let getProvidersForConfigImpl: ((directory?: string | null) => Promise<TestProviderResponse>) | null = null;
let persistedPialoSettings: DesktopSettings | null = {};
let settingsLoadCalls = 0;
let checkHealthImpl = async () => true;
let probeHealthImpl: (() => Promise<'healthy' | 'unhealthy' | 'unreachable'>) | null = null;
let probeHealthOptions: Array<{ waitMs?: number } | undefined> = [];
let loadSettingsImpl: (() => Promise<DesktopSettings | null>) | null = null;
let projectsState: {
  activeProjectId: string | null;
  projects: Array<{ id: string; path: string; label: string; defaultModel?: string; defaultVariant?: string }>;
} = {
  activeProjectId: 'project',
  projects: [
    { id: 'project', path: DIRECTORY, label: 'Project' },
    { id: 'other', path: OTHER_DIRECTORY, label: 'Other' },
  ],
};

const makeStorage = (): Storage => ({
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => {
    storage.set(key, value);
  },
  removeItem: (key: string) => {
    storage.delete(key);
  },
  clear: () => {
    storage.clear();
  },
  key: (index: number) => Array.from(storage.keys())[index] ?? null,
  get length() {
    return storage.size;
  },
}) as Storage;
const seedConfig = (value: string) => {
  flushDeferredStorage();
  storage.set(STORAGE_KEY, value);
};
const persistedConfig = () => {
  flushDeferredStorage();
  return storage.get(STORAGE_KEY) ?? '{}';
};

const model = (providerId: string, modelId: string, variantIds?: string[]) => ({
  id: `${providerId}/${modelId}`,
  modelID: modelId,
  providerID: providerId,
  name: modelId,
  capabilities: { tools: true, input: ['text'], output: ['text'] },
  variants: (variantIds ?? []).map((id) => ({ id })),
  time: { released: 0 },
  cost: [{ input: 0, output: 0, cache: { read: 0, write: 0 } }],
  status: 'active' as const,
  enabled: true,
  limit: { context: 0, output: 0 },
});

const providerInfo = (id: string) => ({
  id,
  name: id,
  activation: 'enabled' as const,
  package: id,
});

/** A provider as the store keeps it: catalog models regrouped under it. */
const provider = (id: string, modelId = `${id}-model`, variantIds?: string[]) => ({
  ...providerInfo(id),
  models: [model(id, modelId, variantIds)],
});

/** A whole `getProvidersForConfig` answer: two flat lists plus one default. */
const providerResponse = (id: string, modelId = `${id}-model`, variantIds?: string[]) => ({
  providers: [providerInfo(id)],
  models: [model(id, modelId, variantIds)],
  default: { providerID: id, id: modelId },
});

type TestProviderResponse = ReturnType<typeof providerResponse>;

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const directoryAvailability: 'available' | 'missing' | 'unknown' = 'available';
let trustPendingDirectories = new Set<string>();
const providerReads = new Map<string, { promise: Promise<TestProviderResponse>; remaining: number }>();
environment.respondSettings(async (_url, init) => {
  if (init?.method === 'PUT' || init?.method === 'PATCH') {
    persistedPialoSettings = { ...persistedPialoSettings, ...JSON.parse(String(init.body)) };
    return Response.json(persistedPialoSettings);
  }
  settingsLoadCalls += 1;
  const settings = loadSettingsImpl ? await loadSettingsImpl() : persistedPialoSettings;
  return settings === null ? Response.json({}, { status: 500 }) : Response.json(settings);
});
environment.respond(async (url, init) => {
  const directory = decodeURIComponent(new Headers(init?.headers).get('x-pialo-directory') ?? '') || url.searchParams.get('directory') || DIRECTORY;
  const providerKey = `${url.origin}:${directory}`;
  if (['/api/model', '/api/model/default', '/api/provider'].includes(url.pathname)) {
    let read = providerReads.get(providerKey);
    if (!read) {
      getProvidersCalls += 1;
      const id = liveProviderIdsByDirectory.get(directory) ?? liveProviderId;
      read = { promise: getProvidersForConfigImpl ? getProvidersForConfigImpl(directory) : Promise.resolve(providerResponse(id, `${id}-model`, liveProviderVariants)), remaining: 3 };
      providerReads.set(providerKey, read);
    }
    try {
      const catalog = await read.promise;
      if (url.pathname === '/api/model') return Response.json({ data: catalog.models });
      if (url.pathname === '/api/provider') return Response.json({ data: catalog.providers });
      return Response.json({ data: catalog.default ? { providerID: catalog.default.providerID, modelID: catalog.default.id } : null });
    } finally {
      read.remaining -= 1;
      if (!read.remaining && providerReads.get(providerKey) === read) providerReads.delete(providerKey);
    }
  }
  if (url.pathname === '/api/config') {
    getConfigCalls += 1;
    return Response.json([{ type: 'document', path: null, info: configByDirectory.get(directory) ?? {} }]);
  }
  if (url.pathname === '/api/host/health') {
    probeHealthOptions.push({ waitMs: Number(url.searchParams.get('wait')) || undefined });
    const health = probeHealthImpl ? await probeHealthImpl() : await checkHealthImpl() ? 'healthy' : 'unhealthy';
    if (health === 'unreachable') throw new Error('offline');
    return Response.json({ healthy: health === 'healthy' });
  }
  if (url.pathname === '/api/fs/home') return Response.json({ home: '/workspace', chatsRoot: '/workspace/.config/pialo/chats' });
  if (url.pathname === '/api/fs/directory-stat') {
    const path = url.searchParams.get('path') ?? '';
    if (String(directoryAvailability) === 'missing') return Response.json({ path, reason: 'not-found' }, { status: 404 });
    return Response.json({ path, isDirectory: directoryAvailability === 'available' });
  }
  if (url.pathname === '/api/fs/directory-stats') {
    const { paths } = JSON.parse(String(init?.body));
    return Response.json({ results: paths.map((path: string) => ({ path, availability: directoryAvailability })) });
  }
  if (url.pathname === '/api/host/trust') return Response.json({ directory, trusted: !trustPendingDirectories.has(directory), fingerprint: null, items: [] });
  if (url.pathname === '/api/location' || url.pathname === '/api/session') return Response.json({}, { status: 401 });
  return Response.json({});
});
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: makeStorage() });
Object.defineProperty(window, 'localStorage', { configurable: true, value: makeStorage() });
const { useProjectsStore } = await import('./useProjectsStore');
const { piClient } = await import('@/lib/pi/client');
const { invalidatePialoDefaultsCache } = await import('./config/defaults');
let hostDefault: Awaited<ReturnType<typeof piClient.getDefaultModelSetting>>;
let hostDefaultsUnavailable = false;
piClient.getDefaultModelSetting = async () => {
  if (hostDefaultsUnavailable) throw new Error('Pi settings unavailable');
  return hostDefault;
};
piClient.getProvidersForConfig = async (directory?: string | null) => {
  getProvidersCalls += 1;
  if (getProvidersForConfigImpl) return getProvidersForConfigImpl(directory);
  const id = liveProviderIdsByDirectory.get(directory ?? '') ?? liveProviderId;
  return providerResponse(id, `${id}-model`, liveProviderVariants);
};
piClient.getConfig = async (directory?: string | null) => {
  getConfigCalls += 1;
  return (configByDirectory.get(directory ?? '') ?? {}) as never;
};
piClient.checkHealth = async () => checkHealthImpl();
piClient.probeHealth = async (options?: { waitMs?: number }) => {
  probeHealthOptions.push(options);
  const health = probeHealthImpl ? await probeHealthImpl() : await checkHealthImpl() ? 'healthy' : 'unhealthy';
  if (health === 'unreachable') throw new Error('offline');
  return health;
};
environment.cleanup(subscribeRuntimeEndpointChanged(() => piClient.reconnectToRuntimeBaseUrl()));
const { emitConfigChange } = await import('@/lib/configSync');
const { invalidateSettingsCache } = await import('@/lib/persistence');

const {
  useConfigStore,
  selectProvidersForDirectory,
  selectSettingsOnlyProvidersForDirectory,
  markConfigCatalogStale,
  invalidateConfigCatalogsForReload,
} = await import('./useConfigStore');
const { emitSyncConfigChanged, setSyncRefs } = await import('@/sync/sync-refs');
const { useSelectionStore } = await import('@/sync/selection-store');
const { useSessionUIStore } = await import('@/sync/session-ui-store');
const { useUIStore } = await import('@/stores/useUIStore');
let testRuntime = 0;

test('configuration subscriptions stay singleton when setup is called again', async () => {
  const { subscribeConfigRuntimeChanges, subscribeConfigStoreChanges } = await import('./config/subscriptions');
  const { configRuntime } = await import('./config/runtime');
  const { useDirectoryStore } = await import('./useDirectoryStore');
  const configSync = await import('@/lib/configSync');
  const syncRefs = await import('@/sync/sync-refs');
  const subscriptions = [
    spyOn(configSync, 'subscribeToConfigChanges'),
    spyOn(syncRefs, 'subscribeToSyncConfigChanges'),
    spyOn(useDirectoryStore, 'subscribe'),
    spyOn(useUIStore, 'subscribe'),
    spyOn(useConfigStore, 'subscribe'),
  ];
  try {
    const registrationCounts = subscriptions.map((subscription) => subscription.mock.calls.length);
    subscribeConfigStoreChanges();
    subscribeConfigStoreChanges();
    for (const [index, subscription] of subscriptions.entries()) {
      expect(subscription.mock.calls.length).toBe(registrationCounts[index]);
    }
  } finally {
    for (const subscription of subscriptions) subscription.mockRestore();
  }
  subscribeConfigRuntimeChanges();
  subscribeConfigRuntimeChanges();
  const generation = configRuntime.generation;
  switchRuntimeEndpoint({ apiBaseUrl: 'https://singleton.example', runtimeKey: 'singleton' });
  expect(configRuntime.generation).toBe(generation + 1);
});

describe('useConfigStore provider persistence', () => {
  beforeEach(async () => {
    switchRuntimeEndpoint({ apiBaseUrl: 'https://config-tests.example', runtimeKey: `config-test-${++testRuntime}` });
    await environment.settle();
    flushDeferredStorage();
    invalidateSettingsCache();
    storage = new Map<string, string>();
    projectsState = {
      activeProjectId: 'project',
      projects: [
        { id: 'project', path: DIRECTORY, label: 'Project' },
        { id: 'other', path: OTHER_DIRECTORY, label: 'Other' },
      ],
    };
    useProjectsStore.setState(projectsState);
    providerReads.clear();
    piClient.clearProviderCatalogRequests();
    piClient.clearConfigCache();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: makeStorage(),
    });
    liveProviderId = 'live';
    liveProviderIdsByDirectory = new Map<string, string>();
    liveProviderVariants = undefined;
    getProvidersCalls = 0;
    getConfigCalls = 0;
    configByDirectory = new Map<string, Config>();
    getProvidersForConfigImpl = null;
    trustPendingDirectories = new Set<string>();
    piClient.setDirectory(DIRECTORY);
    persistedPialoSettings = {};
    settingsLoadCalls = 0;
    checkHealthImpl = async () => true;
    probeHealthImpl = null;
    probeHealthOptions = [];
    loadSettingsImpl = null;
    setSyncRefs({} as never, { children: new Map(), getState: () => undefined } as never, DIRECTORY);
    useSelectionStore.setState({
      sessionModelSelections: new Map(),
      sessionPickedModels: new Map(),
      lastUsedProvider: null,
    });
    useSessionUIStore.setState({ currentSessionId: null, availableWorktreesByProject: new Map() });
    useUIStore.setState({ hiddenModels: [], lastSelectedModel: undefined, lastUsedEfforts: {} });
    useConfigStore.setState({
      activeDirectoryKey: DIRECTORY,
      directoryScoped: {},
      providers: [],
      providersLoaded: false,
      defaultProviders: {},
      currentProviderId: '',
      currentModelId: '',
      currentVariant: undefined,
      currentVariantSelection: { override: undefined, inherited: undefined },
      selectedProviderId: '',
      settingsDefaultModel: undefined,
      settingsDefaultVariant: undefined,
      hostDefaultModel: undefined,
      settingsDefaultsLoaded: true,
      selectionSource: 'auto',
      isConnected: true,
      isInitialized: false,
      projectConfigErrors: {},
      lastInitFailure: null,
    });
    hostDefault = { configured: false, model: null, thinkingLevel: null };
    hostDefaultsUnavailable = false;
    useConfigStore.setState({ settingsDefaultsUnavailable: false });
    invalidatePialoDefaultsCache();
  });

  test('the Pi default overrides a legacy profile model and can clear it', async () => {
    persistedPialoSettings = { defaultModel: 'legacy/model', defaultVariant: 'low' };
    invalidateSettingsCache();
    hostDefault = { configured: true, model: { provider: 'magpie-pialo', id: 'vendor/model' }, thinkingLevel: 'high' };
    const store = useConfigStore.getState();
    expect(await store.loadSessionDefaults()).toBe(true);
    expect(useConfigStore.getState()).toMatchObject({ settingsDefaultModel: 'magpie-pialo/vendor/model', settingsDefaultVariant: 'high' });

    hostDefault = { configured: true, model: null, thinkingLevel: null };
    invalidatePialoDefaultsCache();
    expect(await store.loadSessionDefaults()).toBe(true);
    expect(useConfigStore.getState().settingsDefaultModel).toBeUndefined();
  });

  test('a Pi settings read failure preserves the last model while Pialo preferences still load', async () => {
    useConfigStore.setState({ settingsDefaultModel: 'previous/model' });
    persistedPialoSettings = { defaultModel: 'legacy/model', autoCreateWorktree: true };
    invalidateSettingsCache();
    hostDefaultsUnavailable = true;
    expect(await useConfigStore.getState().loadSessionDefaults()).toBe(false);
    expect(useConfigStore.getState()).toMatchObject({
      settingsDefaultModel: 'previous/model',
      settingsAutoCreateWorktree: true,
      settingsDefaultsUnavailable: true,
    });
  });

  test('a legacy preferences read failure does not block saving and reading the Pi default', async () => {
    const preferences = spyOn(await import('@/lib/persistence'), 'loadDesktopSettings')
      .mockRejectedValue(new Error('Legacy preferences unavailable'));
    const save = spyOn(piClient, 'setDefaultModelSetting').mockImplementation(async (update) => {
      hostDefault = { configured: true, model: update.model ?? null, thinkingLevel: 'high' };
      return hostDefault;
    });
    try {
      await useConfigStore.getState().saveSessionDefaults({ model: { provider: 'pi', id: 'model' } });
      expect(useConfigStore.getState()).toMatchObject({
        settingsDefaultModel: 'pi/model',
        settingsDefaultVariant: 'high',
        settingsDefaultsUnavailable: false,
      });
    } finally {
      save.mockRestore();
      preferences.mockRestore();
    }
  });



  for (const cached of [false, true]) for (const override of ['high', null]) {
    test(`manual draft model and ${override ?? 'Default'} thinking survive switching to a ${cached ? 'cached' : 'new'} worktree`, async () => {
      const worktree = '/workspace/manual-model-worktree';
      useSessionUIStore.setState({
        availableWorktreesByProject: new Map([[DIRECTORY, [{
          path: worktree,
          projectDirectory: DIRECTORY,
          branch: 'manual',
          label: 'manual',
        }]]]),
      });
      getProvidersForConfigImpl = async () => ({
        providers: [providerInfo('shared')],
        models: [model('shared', 'A', ['low']), model('shared', 'B', ['low', 'high'])],
        default: { providerID: 'shared', id: 'A' },
      });

      if (cached) {
        await useConfigStore.getState().activateDirectory(worktree);
        expect(useConfigStore.getState().currentModelId).toBe('A');
        useConfigStore.getState().setCurrentVariantOverride('low', 'low');
      }
      await useConfigStore.getState().activateDirectory(DIRECTORY);
      useConfigStore.getState().setModel('B');
      useConfigStore.getState().setCurrentVariantOverride(override, 'high');
      expect(useConfigStore.getState().selectionSource).toBe('manual');

      await useConfigStore.getState().activateDirectory(worktree, { preserveManualModel: true });
      const state = useConfigStore.getState();
      expect(state.activeDirectoryKey).toBe(worktree);
      expect(state.providers[0]?.models.map((entry) => entry.modelID)).toEqual(['A', 'B']);
      expect(state.currentModelId).toBe('B');
      expect(state.selectionSource).toBe('manual');
      expect(state.directoryScoped[worktree]?.currentModelId).toBe('B');
      expect(state.currentVariant).toBe(override ?? undefined);
      expect(state.currentVariantSelection).toEqual({ override, inherited: 'high' });
      expect(state.directoryScoped[worktree]?.currentVariant).toBe(override ?? undefined);
      expect(state.directoryScoped[worktree]?.currentVariantSelection).toEqual({ override, inherited: 'high' });
    });
  }

  for (const cached of [false, true]) for (const starting of [false, true]) {
    test(`thinking picked with the automatic model survives switching to a ${cached ? 'cached' : 'new'} ${starting ? 'starting' : 'ready'} worktree`, async () => {
      const worktree = '/workspace/effort-worktree';
      persistedPialoSettings = { defaultModel: 'shared/B', defaultVariant: 'low' };
      await useConfigStore.getState().loadSessionDefaults();
      const fullCatalog = {
        providers: [providerInfo('shared')],
        models: [model('shared', 'B', ['low', 'high'])],
        default: { providerID: 'shared', id: 'B' },
      };
      let worktreeStarting = false;
      getProvidersForConfigImpl = async (directory) => (
        directory === worktree && worktreeStarting
          ? { providers: [], models: [], default: { providerID: 'shared', id: 'B' } }
          : fullCatalog
      );

      if (cached) await useConfigStore.getState().activateDirectory(worktree);
      await useConfigStore.getState().activateDirectory(DIRECTORY);
      expect(useConfigStore.getState()).toMatchObject({ currentModelId: 'B', selectionSource: 'auto' });
      useConfigStore.getState().setCurrentVariantOverride('high', 'low');

      worktreeStarting = starting;
      if (cached) markConfigCatalogStale('provider', worktree);
      await useConfigStore.getState().activateDirectory(worktree, { preserveManualModel: true });
      await useConfigStore.getState().loadProviders({ directory: worktree, source: 'test:effort' });

      const state = useConfigStore.getState();
      expect(state.activeDirectoryKey).toBe(worktree);
      expect(state.currentModelId).toBe('B');
      expect(state.currentVariantSelection.override).toBe('high');
      // The send reads `currentVariant`; it must be the pick, not the settings default.
      expect(state.currentVariant).toBe('high');
    });
  }


  test('a directory absent from project discovery still loads its own catalog', async () => {
    const directory = '/workspace/new-worktree';
    getProvidersForConfigImpl = async (requested) => {
      expect(requested).toBe(directory);
      return providerResponse('new', 'new-model');
    };
    await useConfigStore.getState().activateDirectory(directory);
    expect(useConfigStore.getState().activeDirectoryKey).toBe(directory);
    expect(useConfigStore.getState().providers[0]?.models[0]?.modelID).toBe('new-model');
  });


  test('image models stay out of the chat catalog, and an image-only provider is kept for Settings', async () => {
    const imageModel = (providerId: string, modelId: string) => Object.assign(model(providerId, modelId), { type: 'image' });
    getProvidersForConfigImpl = async () => ({
      providers: [providerInfo('chat'), providerInfo('mixed'), providerInfo('wawa')],
      models: [model('chat', 'talk'), model('mixed', 'talk'), imageModel('mixed', 'draw'), imageModel('wawa', 'flare')],
      default: { providerID: 'chat', id: 'talk' },
    });
    await useConfigStore.getState().activateDirectory(DIRECTORY);

    const state = useConfigStore.getState();
    expect(state.providers.map((entry) => [entry.id, entry.models.map((item) => item.modelID)])).toEqual([
      ['chat', ['talk']],
      ['mixed', ['talk']],
    ]);
    expect(selectSettingsOnlyProvidersForDirectory(state, DIRECTORY).map((entry) => [entry.id, entry.models.map((item) => item.modelID)])).toEqual([
      ['wawa', ['flare']],
    ]);
    expect(selectSettingsOnlyProvidersForDirectory(state, OTHER_DIRECTORY)).toEqual([]);

    useConfigStore.getState().invalidateProviderCache(DIRECTORY);
    expect(selectSettingsOnlyProvidersForDirectory(useConfigStore.getState(), DIRECTORY)).toEqual([]);
  });

  test('a provider with no model at all is kept for Settings and stays out of the chat catalog', async () => {
    // What a Copilot Free or Student sign-in leaves: the host lists the provider
    // and answers no model for it.
    getProvidersForConfigImpl = async () => ({
      providers: [providerInfo('chat'), providerInfo('github-copilot')],
      models: [model('chat', 'talk')],
      default: { providerID: 'chat', id: 'talk' },
    });
    await useConfigStore.getState().activateDirectory(DIRECTORY);

    const state = useConfigStore.getState();
    expect(state.providers.map((entry) => entry.id)).toEqual(['chat']);
    expect(selectSettingsOnlyProvidersForDirectory(state, DIRECTORY).map((entry) => [entry.id, entry.models])).toEqual([
      ['github-copilot', []],
    ]);
  });

  test('Settings without a project reads the active catalog', () => {
    // No project added: Settings has no directory, and the only catalog
    // loaded is the one for the directory the app is on.
    useConfigStore.setState({ providers: [provider('host-go')], directoryScoped: {}, activeDirectoryKey: '/home/user' });
    const state = useConfigStore.getState();
    const providers = state.providers;
    expect(selectProvidersForDirectory(state, null)).toBe(providers);
    expect(selectProvidersForDirectory(state, undefined)).toBe(providers);
    expect(selectProvidersForDirectory(state, OTHER_DIRECTORY)).toEqual([]);
  });





  test('provider config events refresh all known directory provider caches immediately', async () => {
    useConfigStore.setState({
      activeDirectoryKey: DIRECTORY,
      providers: [provider('active-stale')],
      defaultProviders: { default: 'active-stale' },
      currentProviderId: 'active-stale',
      currentModelId: 'active-stale-model',
      selectedProviderId: 'active-stale',
      directoryScoped: {
        [DIRECTORY]: {
          providers: [provider('active-stale')],
          currentProviderId: 'active-stale',
          currentModelId: 'active-stale-model',
          selectedProviderId: 'active-stale',
          defaultProviders: { default: 'active-stale' },
        },
        [OTHER_DIRECTORY]: {
          providers: [provider('inactive-cached')],
          currentProviderId: 'inactive-cached',
          currentModelId: 'inactive-cached-model',
          selectedProviderId: 'inactive-cached',
          defaultProviders: { default: 'inactive-cached' },
        },
      },
    });

    liveProviderIdsByDirectory = new Map([
      [DIRECTORY, 'active-live'],
      [OTHER_DIRECTORY, 'inactive-live'],
    ]);
    emitConfigChange('providers');
    await environment.settle();

    const state = useConfigStore.getState();
    expect(getProvidersCalls).toBe(2);
    expect(state.directoryScoped[DIRECTORY]?.providers.map((entry) => entry.id)).toEqual(['active-live']);
    expect(state.directoryScoped[OTHER_DIRECTORY]?.providers.map((entry) => entry.id)).toEqual(['inactive-live']);
    expect(state.directoryScoped[OTHER_DIRECTORY]?.defaultProviders).toEqual({ 'inactive-live': 'inactive-live-model' });
  });

  test('provider reload preserves a valid current variant', async () => {
    useConfigStore.setState({
      activeDirectoryKey: DIRECTORY,
      currentProviderId: 'live',
      currentModelId: 'live-model',
      currentVariant: 'fast',
      selectedProviderId: 'live',
      settingsDefaultVariant: 'slow',
      directoryScoped: {},
    });

    liveProviderId = 'live';
    liveProviderVariants = ['fast', 'slow'];
    await useConfigStore.getState().loadProviders({ source: 'test:variant' });

    const state = useConfigStore.getState();
    expect(state.currentProviderId).toBe('live');
    expect(state.currentModelId).toBe('live-model');
    expect(state.currentVariant).toBe('fast');
  });

  test('the settings provider selection survives a refresh that no longer lists it', async () => {
    // Plugin-registered providers vanish from the list while the host restarts.
    // A refresh in that window used to move the user to another provider while
    // they were reading or editing the one they picked.
    useConfigStore.setState({
      activeDirectoryKey: DIRECTORY,
      currentProviderId: 'live',
      currentModelId: 'live-model',
      selectedProviderId: 'plugin-provider',
      directoryScoped: {},
    });

    liveProviderId = 'live';
    await useConfigStore.getState().loadProviders({ source: 'test:missing-selection' });

    const state = useConfigStore.getState();
    expect(state.providers.map((entry) => entry.id)).toEqual(['live']);
    expect(state.selectedProviderId).toBe('plugin-provider');
    expect(state.directoryScoped[DIRECTORY]?.selectedProviderId).toBe('plugin-provider');
  });

  test('an empty settings provider selection is filled from the refreshed list', async () => {
    useConfigStore.setState({
      activeDirectoryKey: DIRECTORY,
      currentProviderId: '',
      currentModelId: '',
      selectedProviderId: '',
      directoryScoped: {},
    });

    liveProviderId = 'live';
    await useConfigStore.getState().loadProviders({ source: 'test:empty-selection' });

    expect(useConfigStore.getState().selectedProviderId).toBe('live');
  });

  test('changing the chat provider leaves the settings provider selection alone', async () => {
    useConfigStore.setState({
      activeDirectoryKey: DIRECTORY,
      providers: [provider('anthropic'), provider('openai')],
      currentProviderId: 'anthropic',
      currentModelId: 'anthropic-model',
      selectedProviderId: 'openai',
      directoryScoped: {},
    });

    useConfigStore.getState().setProvider('anthropic');

    const state = useConfigStore.getState();
    expect(state.currentProviderId).toBe('anthropic');
    expect(state.selectedProviderId).toBe('openai');
    expect(state.directoryScoped[DIRECTORY]?.selectedProviderId).toBe('openai');
  });

  test('provider reload preserves the add-provider sentinel selection', async () => {
    // The user has opened the "Add provider" form, which sets selectedProviderId
    // to the sentinel. A background provider refresh must not navigate them away
    // (and discard their unsaved input) just because the sentinel is not a real
    // provider id. See issue #1765.
    useConfigStore.setState({
      activeDirectoryKey: DIRECTORY,
      currentProviderId: 'live',
      currentModelId: 'live-model',
      selectedProviderId: '__add_provider__',
      directoryScoped: {},
    });

    liveProviderId = 'live';
    await useConfigStore.getState().loadProviders({ source: 'test:add-provider' });

    expect(useConfigStore.getState().selectedProviderId).toBe('__add_provider__');
  });

  test('add-provider sentinel is not persisted as a stable provider selection', async () => {
    useConfigStore.setState({
      activeDirectoryKey: DIRECTORY,
      currentProviderId: 'live',
      currentModelId: 'live-model',
      selectedProviderId: '__add_provider__',
      directoryScoped: {
        [DIRECTORY]: {
          providers: [provider('live')],
          currentProviderId: 'live',
          currentModelId: 'live-model',
          selectedProviderId: '__add_provider__',
          defaultProviders: { default: 'live' },
        },
      },
    });

    const persisted = JSON.parse(persistedConfig());
    expect(persisted.state.selectedProviderId).toBe('');
    expect(persisted.state.directoryScoped[DIRECTORY].selectedProviderId).toBe('');
  });



  test('a model without a variants list reads as having no thinking levels', () => {
    const withoutVariants = provider('openai', 'gpt-legacy');
    // A stored snapshot or a live catalog can carry a model without `variants`.
    Reflect.deleteProperty(withoutVariants.models[0], 'variants');
    useConfigStore.setState({
      providers: [withoutVariants],
      currentProviderId: 'openai',
      currentModelId: 'gpt-legacy',
      currentVariant: 'high',
      currentVariantSelection: { override: undefined, inherited: 'high' },
      directoryScoped: {},
    });

    expect(useConfigStore.getState().getCurrentModelVariants()).toEqual([]);
    // Cycling reads the same list; it must not throw on the missing field.
    useConfigStore.getState().cycleCurrentVariant();
  });

  test('cycleCurrentVariant reaches Default, low, and medium from inherited high', () => {
    useConfigStore.setState({
      providers: [provider('openai', 'gpt-5.6-sol', ['none', 'low', 'medium', 'high', 'xhigh', 'max'])],
      currentProviderId: 'openai',
      currentModelId: 'gpt-5.6-sol',
      currentVariant: 'high',
      currentVariantSelection: { override: undefined, inherited: 'high' },
      directoryScoped: {},
    });

    const expectedVariants = ['xhigh', 'max', undefined, 'none', 'low', 'medium', 'high'];
    for (const expectedVariant of expectedVariants) {
      expect(useConfigStore.getState().cycleCurrentVariant()).toBe(expectedVariant);
      expect(useConfigStore.getState().currentVariantSelection.override).toBe(expectedVariant ?? null);
    }

    useConfigStore.getState().setCurrentVariantOverride('max', 'high');
    expect(useConfigStore.getState().cycleCurrentVariant()).toBe(undefined);
    // Default is a choice to send no effort, not a way back to the inherited one.
    expect(useConfigStore.getState().currentVariant).toBe(undefined);
    expect(useConfigStore.getState().currentVariantSelection).toEqual({ override: null, inherited: 'high' });
  });

  test('cycleCurrentVariant toggles a single variant with Default', () => {
    useConfigStore.setState({
      providers: [provider('openai', 'single', ['high'])],
      currentProviderId: 'openai',
      currentModelId: 'single',
      currentVariant: 'high',
      currentVariantSelection: { override: null, inherited: 'high' },
      directoryScoped: {},
    });

    expect(useConfigStore.getState().cycleCurrentVariant()).toBe('high');
    expect(useConfigStore.getState().currentVariantSelection.override).toBe('high');
    expect(useConfigStore.getState().cycleCurrentVariant()).toBe(undefined);
    expect(useConfigStore.getState().currentVariantSelection.override).toBeNull();
    expect(useConfigStore.getState().currentVariant).toBe(undefined);
  });

  test('cycleCurrentVariant remembers the chosen level without a send', () => {
    useConfigStore.setState({
      providers: [provider('openai', 'gpt-5.6-sol', ['low', 'high'])],
      currentProviderId: 'openai',
      currentModelId: 'gpt-5.6-sol',
      currentVariant: undefined,
      currentVariantSelection: { override: undefined, inherited: undefined },
      directoryScoped: {},
    });
    useUIStore.setState({ lastUsedEfforts: {} });

    const next = useConfigStore.getState().cycleCurrentVariant();

    expect(next).toBe('low');
    expect(useUIStore.getState().lastUsedEfforts).toEqual({ 'openai/gpt-5.6-sol': 'low' });

    // Cycling all the way to Default stores the explicit Default sentinel.
    useConfigStore.setState({ currentVariant: 'low', currentVariantSelection: { override: 'low', inherited: undefined } });
    expect(useConfigStore.getState().cycleCurrentVariant()).toBe('high');
    expect(useConfigStore.getState().cycleCurrentVariant()).toBeUndefined();
    expect(useUIStore.getState().lastUsedEfforts).toEqual({ 'openai/gpt-5.6-sol': null });
  });

  test('an unavailable explicit variant cycles back to Default', () => {
    useConfigStore.setState({
      providers: [provider('openai', 'changed', ['low', 'high'])],
      currentProviderId: 'openai',
      currentModelId: 'changed',
      currentVariant: 'removed',
      currentVariantSelection: { override: 'removed', inherited: 'low' },
      directoryScoped: {},
    });

    expect(useConfigStore.getState().cycleCurrentVariant()).toBe(undefined);
    expect(useConfigStore.getState().currentVariant).toBe(undefined);
    expect(useConfigStore.getState().currentVariantSelection.override).toBeNull();
  });


  test('an explicit Default effort sends no variant instead of the settings default', () => {
    useConfigStore.setState({
      activeDirectoryKey: DIRECTORY,
      providers: [provider('openai', 'gpt-5.5', ['low', 'high'])],
      currentProviderId: 'openai',
      currentModelId: 'gpt-5.5',
      currentVariant: 'low',
      currentVariantSelection: { override: 'low', inherited: 'low' },
      settingsDefaultVariant: 'low',
      directoryScoped: {},
    });

    useConfigStore.getState().setCurrentVariantOverride(null, 'low');

    expect(useConfigStore.getState().currentVariant).toBe(undefined);
    expect(useConfigStore.getState().currentVariantSelection).toEqual({ override: null, inherited: 'low' });
  });







  test('a new draft starts on the level its model was last sent with', () => {
    useConfigStore.setState({
      activeDirectoryKey: DIRECTORY,
      providers: [provider('openai', 'gpt-5.5', ['low', 'high'])],
      settingsDefaultModel: 'openai/gpt-5.5',
      currentProviderId: '',
      currentModelId: '',
      currentVariant: undefined,
      directoryScoped: {},
    });
    useUIStore.setState({ lastUsedEfforts: { 'openai/gpt-5.5': 'high' } });

    useConfigStore.getState().applyDefaultModelSelection();

    const state = useConfigStore.getState();
    expect(state.currentModelId).toBe('gpt-5.5');
    expect(state.currentVariant).toBe('high');
    expect(state.currentVariantSelection).toEqual({ override: undefined, inherited: 'high' });
    // Remembered is not configured: the model's configured level is still unset.
    expect(state.getDefaultVariantForModel('openai', 'gpt-5.5')).toBeUndefined();
  });

  test('a configured level for the default model wins over the remembered one', () => {
    useConfigStore.setState({
      activeDirectoryKey: DIRECTORY,
      providers: [provider('openai', 'gpt-5.5', ['low', 'high'])],
      settingsDefaultModel: 'openai/gpt-5.5',
      settingsDefaultVariant: 'low',
      currentProviderId: '',
      currentModelId: '',
      currentVariant: undefined,
      directoryScoped: {},
    });
    useUIStore.setState({ lastUsedEfforts: { 'openai/gpt-5.5': 'high' } });

    useConfigStore.getState().applyDefaultModelSelection();

    expect(useConfigStore.getState().currentVariant).toBe('low');
    expect(useConfigStore.getState().currentVariantSelection).toEqual({ override: undefined, inherited: 'low' });
  });


  test('an explicit Default remembered for a model is kept as a choice', () => {
    useConfigStore.setState({
      activeDirectoryKey: DIRECTORY,
      providers: [provider('openai', 'gpt-5.5', ['low', 'high'])],
      settingsDefaultModel: 'openai/gpt-5.5',
      currentProviderId: '',
      currentModelId: '',
      currentVariant: undefined,
      directoryScoped: {},
    });
    useUIStore.setState({ lastUsedEfforts: { 'openai/gpt-5.5': null } });

    useConfigStore.getState().applyDefaultModelSelection();

    const state = useConfigStore.getState();
    expect(state.currentVariant).toBeUndefined();
    expect(state.currentVariantSelection).toEqual({ override: undefined, inherited: null });
  });

  test('a remembered level the model no longer offers is ignored', () => {
    useConfigStore.setState({
      activeDirectoryKey: DIRECTORY,
      providers: [provider('openai', 'gpt-5.5', ['low', 'high'])],
      settingsDefaultModel: 'openai/gpt-5.5',
      currentProviderId: '',
      currentModelId: '',
      currentVariant: undefined,
      directoryScoped: {},
    });
    useUIStore.setState({ lastUsedEfforts: { 'openai/gpt-5.5': 'removed' } });

    useConfigStore.getState().applyDefaultModelSelection();

    const state = useConfigStore.getState();
    expect(state.currentVariant).toBeUndefined();
    // Not lowercased into an explicit Default the user never picked.
    expect(state.currentVariantSelection).toEqual({ override: undefined, inherited: undefined });
  });




  test('[issue-4601] a model switch drops the effort picked for the previous model', () => {
    useConfigStore.setState({
      activeDirectoryKey: DIRECTORY,
      providers: [{
        ...provider('openai', 'model-a', ['low', 'high']),
        models: [
          provider('openai', 'model-a', ['low', 'high']).models[0],
          provider('openai', 'model-b', ['low', 'high']).models[0],
        ],
      }],
      currentProviderId: 'openai',
      currentModelId: 'model-a',
      currentVariant: 'high',
      currentVariantSelection: { override: 'high', inherited: undefined },
      directoryScoped: {},
    });

    useConfigStore.getState().setModel('model-a');
    expect(useConfigStore.getState().currentVariantSelection.override).toBe('high');

    useConfigStore.getState().setModel('model-b');
    const afterPick = useConfigStore.getState();
    expect(afterPick.currentVariant).toBe(undefined);
    expect(afterPick.currentVariantSelection).toEqual({ override: undefined, inherited: undefined });
    expect(afterPick.directoryScoped[DIRECTORY]?.currentVariantSelection).toEqual({ override: undefined, inherited: undefined });

    // An explicit Default is a pick for one model too.
    useConfigStore.getState().setCurrentVariantOverride(null, undefined);
    useConfigStore.getState().setModel('model-a');
    expect(useConfigStore.getState().currentVariantSelection.override).toBe(undefined);
  });


















  test('an unreachable server is recorded as the startup failure', async () => {
    probeHealthImpl = async () => 'unreachable';
    await useConfigStore.getState().initializeApp();

    expect(useConfigStore.getState().isInitialized).toBe(false);
    expect(useConfigStore.getState().lastInitFailure).toEqual({ step: 'serverUnreachable', message: null });
  }, 10_000);

  test('a live server with the host not ready is not reported as unreachable', async () => {
    probeHealthImpl = async () => 'unhealthy';
    await useConfigStore.getState().initializeApp();

    expect(useConfigStore.getState().lastInitFailure).toEqual({ step: 'hostUnavailable', message: null });
  }, 10_000);

  test('startup asks the server to hold the health answer until the host is ready', async () => {
    let probes = 0;
    probeHealthImpl = async () => (++probes < 2 ? 'unhealthy' : 'healthy');
    await useConfigStore.getState().checkConnection();

    expect(useConfigStore.getState().isConnected).toBe(true);
    expect(probeHealthOptions.length).toBe(2);
    expect(probeHealthOptions.every((options) => (options?.waitMs ?? 0) > 0)).toBe(true);
  }, 10_000);
















  test('rejects a persisted config snapshot belonging to another runtime', async () => {
    seedConfig(JSON.stringify({ state: {
      configRuntimeKey: 'some-other-instance',
      settingsDefaultModel: 'foreign/model',
      providers: [provider('foreign')],
    }, version: 0 }));
    await useConfigStore.persist.rehydrate();
    expect(useConfigStore.getState().settingsDefaultModel).toBeUndefined();
    expect(useConfigStore.getState().providers).toEqual([]);
  });





  test('an A to B to A switch still rejects the first A completion', async () => {
    const pending = deferred<TestProviderResponse>();
    switchRuntimeEndpoint({ apiBaseUrl: 'https://roundtrip-a.example', runtimeKey: 'roundtrip-a' });
    getProvidersForConfigImpl = () => pending.promise;
    const firstA = useConfigStore.getState().loadProviders({ directory: DIRECTORY });
    switchRuntimeEndpoint({ apiBaseUrl: 'https://roundtrip-b.example', runtimeKey: 'roundtrip-b' });
    switchRuntimeEndpoint({ apiBaseUrl: 'https://roundtrip-a.example', runtimeKey: 'roundtrip-a' });
    getProvidersForConfigImpl = async () => (providerResponse('fresh'));
    await useConfigStore.getState().loadProviders({ directory: DIRECTORY });
    pending.resolve(providerResponse('obsolete'));
    await firstA;
    expect(useConfigStore.getState().providers[0]?.id).toBe('fresh');
  });

  test('a fresh provider load reads again instead of joining an older read', async () => {
    // Opening a worktree starts a read while the host has not registered its
    // plugin providers yet; `provider.updated` then asks for a fresh read.
    const stale = deferred<TestProviderResponse>();
    let calls = 0;
    getProvidersForConfigImpl = () => ++calls === 1 ? stale.promise : Promise.resolve(providerResponse('plugin'));

    const first = useConfigStore.getState().loadProviders({ directory: DIRECTORY });
    const joined = useConfigStore.getState().loadProviders({ directory: DIRECTORY });
    const fresh = useConfigStore.getState().loadProviders({ directory: DIRECTORY, fresh: true });
    stale.resolve(providerResponse('builtin'));
    await Promise.all([first, joined, fresh]);

    expect(calls).toBe(2);
    expect(useConfigStore.getState().providers.map((entry) => entry.id)).toEqual(['plugin']);
  });


  test('a directory whose providers never loaded is read once more on its own', async () => {
    let calls = 0;
    getProvidersForConfigImpl = async () => {
      calls += 1;
      if (calls <= 3) throw new Error('instance still starting');
      return providerResponse('live');
    };

    await useConfigStore.getState().loadProviders({ directory: DIRECTORY });
    expect(useConfigStore.getState().providersLoaded).toBe(false);

    const deadline = Date.now() + 5000;
    while (!useConfigStore.getState().providersLoaded && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    expect(calls).toBe(4);
    expect(useConfigStore.getState().providersLoaded).toBe(true);
    expect(useConfigStore.getState().providers.map((entry) => entry.id)).toEqual(['live']);
  }, 8000);

  // the host answers a directory it is still starting with the providers it has
  // so far; a plugin provider registers later and is announced by an event.
  // When that event lands while another directory is active, only that one is
  // re-read, so returning must not trust the incomplete snapshot.
  const pluginCatalog = () => ({
    providers: [providerInfo('builtin'), providerInfo('plugin')],
    models: [model('builtin', 'builtin-model'), model('plugin', 'plugin-model')],
    default: { providerID: 'builtin', id: 'builtin-model' },
  });
  const catalogIds = () => useConfigStore.getState().providers.map((entry) => entry.id);
  const waitForProviders = async (ids: string[]) => {
    const deadline = Date.now() + 2000;
    while (JSON.stringify(catalogIds()) !== JSON.stringify(ids) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };

  test('a worktree left while its catalog was incomplete is read again on return', async () => {
    const worktree = '/workspace/starting-worktree';
    let pluginRegistered = false;
    const requested: Array<string | null | undefined> = [];
    getProvidersForConfigImpl = async (directory) => {
      requested.push(directory);
      if (directory === worktree && !pluginRegistered) return providerResponse('builtin', 'builtin-model');
      return pluginCatalog();
    };

    await useConfigStore.getState().activateDirectory(worktree);
    expect(catalogIds()).toEqual(['builtin']);
    await useConfigStore.getState().activateDirectory(DIRECTORY);

    pluginRegistered = true;
    markConfigCatalogStale('provider', worktree);
    await useConfigStore.getState().activateDirectory(worktree);
    await waitForProviders(['builtin', 'plugin']);

    expect(requested.filter((directory) => directory === worktree)).toHaveLength(2);
    expect(catalogIds()).toEqual(['builtin', 'plugin']);
  });

  test('a read that began before the catalog changed does not make the worktree fresh', async () => {
    const worktree = '/workspace/slow-worktree';
    const slowRead = deferred<TestProviderResponse>();
    let reads = 0;
    getProvidersForConfigImpl = async (directory) => {
      if (directory !== worktree) return pluginCatalog();
      reads += 1;
      return reads === 1 ? slowRead.promise : pluginCatalog();
    };

    const activation = useConfigStore.getState().activateDirectory(worktree);
    await new Promise((resolve) => setTimeout(resolve, 0));
    markConfigCatalogStale('provider', worktree);
    slowRead.resolve(providerResponse('builtin', 'builtin-model'));
    await activation;
    await useConfigStore.getState().activateDirectory(DIRECTORY);

    await useConfigStore.getState().activateDirectory(worktree);
    await waitForProviders(['builtin', 'plugin']);

    expect(reads).toBe(2);
    expect(catalogIds()).toEqual(['builtin', 'plugin']);
  });

  test('a configuration reload retires a pre-reload provider read and keeps the loaded snapshot', async () => {
    const other = OTHER_DIRECTORY;
    liveProviderIdsByDirectory.set(DIRECTORY, 'active-catalog');
    liveProviderIdsByDirectory.set(other, 'other-old');
    await useConfigStore.getState().loadProviders({ directory: DIRECTORY });
    await useConfigStore.getState().loadProviders({ directory: other });
    const revision = useConfigStore.getState().catalogReloadRevision;

    const slowRead = deferred<TestProviderResponse>();
    let reads = 0;
    getProvidersForConfigImpl = async () => {
      reads += 1;
      return reads === 1 ? slowRead.promise : providerResponse('other-new');
    };
    const staleLoad = useConfigStore.getState().loadProviders({ directory: other });
    await new Promise((resolve) => setTimeout(resolve, 0));

    invalidateConfigCatalogsForReload();
    slowRead.resolve(providerResponse('other-stale'));
    await staleLoad;

    expect(selectProvidersForDirectory(useConfigStore.getState(), other).map((entry) => entry.id)).toEqual(['other-old']);
    expect(useConfigStore.getState().catalogReloadRevision).toBeGreaterThan(revision);

    await useConfigStore.getState().loadProviders({ directory: other });
    expect(selectProvidersForDirectory(useConfigStore.getState(), other).map((entry) => entry.id)).toEqual(['other-new']);
  });













  test('an effort picked in a draft survives the settings document arriving late', async () => {
    persistedPialoSettings = { defaultModel: 'sidecar/chosen', defaultVariant: 'high' };
    useConfigStore.setState({
      activeDirectoryKey: DIRECTORY,
      providers: [provider('sidecar', 'chosen')],
      currentProviderId: 'sidecar',
      currentModelId: 'chosen',
      selectionSource: 'auto',
      settingsDefaultsLoaded: false,
      directoryScoped: {},
    });

    useConfigStore.getState().setCurrentVariantOverride('low', 'high');
    await useConfigStore.getState().loadSessionDefaults();

    expect(useConfigStore.getState().settingsDefaultVariant).toBe('high');
    expect(useConfigStore.getState().currentVariant).toBe('low');
    expect(useConfigStore.getState().currentVariantSelection.override).toBe('low');
  });



  test('a default model the user set stays selected even when hidden in the picker', () => {
    useUIStore.setState({ hiddenModels: [{ providerID: 'opencode', modelID: 'big-pickle' }] });
    useConfigStore.setState({
      providers: [provider('opencode', 'big-pickle'), provider('deepseek', 'v4-pro')],
      settingsDefaultModel: 'opencode/big-pickle',
    });
    useConfigStore.getState().applyDefaultModelSelection();
    expect(useConfigStore.getState()).toMatchObject({ currentProviderId: 'opencode', currentModelId: 'big-pickle' });
  });







  test('a project default carries its own thinking level', async () => {
    // The project pins a model plus the level to run it at. Before, the level
    // was dropped and only the global settings variant was ever considered —
    // and that one belongs to the global model, not this project's.
    projectsState.projects[0] = {
      ...projectsState.projects[0],
      defaultModel: 'anthropic/claude-opus-5',
      defaultVariant: 'high',
    };
    useProjectsStore.setState(projectsState);
    const projectProvider = provider('anthropic', 'claude-opus-5', ['high', 'low']);
    useConfigStore.setState({
      activeDirectoryKey: DIRECTORY,
      providers: [projectProvider],
      currentProviderId: '',
      currentModelId: '',
      currentVariant: undefined,
      settingsDefaultModel: undefined,
      settingsDefaultVariant: 'low',
      selectionSource: 'auto',
      directoryScoped: {},
    });

    useConfigStore.getState().applyDefaultModelSelection();

    const state = useConfigStore.getState();
    expect(state.currentProviderId).toBe('anthropic');
    expect(state.currentModelId).toBe('claude-opus-5');
    expect(state.currentVariant).toBe('high');
  });



  test('a fresh session applies the settings thinking level instead of the previous override', () => {
    useConfigStore.setState({
      activeDirectoryKey: DIRECTORY,
      providers: [provider('openai', 'gpt-5.5', ['low', 'high'])],
      currentProviderId: 'openai',
      currentModelId: 'gpt-5.5',
      currentVariant: 'low',
      currentVariantSelection: { override: 'low', inherited: 'high' },
      settingsDefaultModel: 'openai/gpt-5.5',
      settingsDefaultVariant: 'high',
      selectionSource: 'manual',
      directoryScoped: {},
    });

    useConfigStore.getState().applyDefaultModelSelection();

    const state = useConfigStore.getState();
    expect(state.currentVariant).toBe('high');
    expect(state.currentVariantSelection).toEqual({ override: undefined, inherited: 'high' });
    expect(state.directoryScoped[DIRECTORY]?.currentVariant).toBe('high');
  });

  test('a thinking level the project model does not offer is ignored', async () => {
    useConfigStore.setState({
      activeDirectoryKey: DIRECTORY,
      providers: [provider('anthropic', 'claude-opus-5')],
      currentProviderId: '',
      currentModelId: '',
      currentVariant: undefined,
      settingsDefaultModel: undefined,
      settingsDefaultVariant: undefined,
      selectionSource: 'auto',
      directoryScoped: {},
    });

    useConfigStore.getState().applyDefaultModelSelection();

    expect(useConfigStore.getState().currentVariant).toBe(undefined);
  });






  test('duplicate sync config event is a no-op when defaults and selection are unchanged', () => {
    useConfigStore.setState({
      activeDirectoryKey: DIRECTORY,
      providers: [provider('openai', 'gpt-5.5')],
      currentProviderId: 'openai',
      currentModelId: 'gpt-5.5',
      selectedProviderId: 'openai',
      hostDefaultModel: 'openai/gpt-5.5',
      selectionSource: 'auto',
      directoryScoped: {
        [DIRECTORY]: {
          providers: [provider('openai', 'gpt-5.5')],
          currentProviderId: 'openai',
          currentModelId: 'gpt-5.5',
          selectedProviderId: 'openai',
          defaultProviders: {},
          hostDefaultModel: 'openai/gpt-5.5',
          selectionSource: 'auto',
        },
      },
    });

    let updates = 0;
    const unsubscribe = useConfigStore.subscribe(() => {
      updates += 1;
    });
    emitSyncConfigChanged(DIRECTORY, { default_agent: 'review', model: 'openai/gpt-5.5' });
    unsubscribe();

    expect(updates).toBe(0);
  });



  test('sync config drops a config variant the catalog does not offer', () => {
    useConfigStore.setState({
      activeDirectoryKey: DIRECTORY,
      providers: [provider('openai', 'gpt-5.5', ['high'])],
      currentProviderId: 'anthropic',
      currentModelId: 'claude',
      selectedProviderId: 'openai',
      selectionSource: 'auto',
    });

    emitSyncConfigChanged(DIRECTORY, {
      model: { providerID: 'openai', model: 'gpt-5.5', variant: 'ultra' },
    });

    const state = useConfigStore.getState();
    expect(state.hostDefaultModel).toBe('openai/gpt-5.5#ultra');
    expect(state.currentProviderId).toBe('openai');
    expect(state.currentModelId).toBe('gpt-5.5');
    expect(state.currentVariant).toBe(undefined);
  });








  // VS Code gives every Pialo webview one origin, so each config-store
  // write reaches every webview in every window as a StorageEvent carrying the
  // old and the new value. Persisting the catalogs made each write ~27 MB.

  // Builds without the slim format read `snapshot.agents.find` straight away;
  // a newer version makes them skip this blob (no migrate) instead of crashing.
  test('persisted config is written as version 1', () => {
    useConfigStore.setState({ activeDirectoryKey: DIRECTORY, currentModelId: 'live-model' });

    const persisted = JSON.parse(persistedConfig());
    expect(persisted.version).toBe(1);
  });


  describe('setters write config-store only when the selection changes', () => {
    afterEach(() => {
      storage = new Map<string, string>();
    });

    class CountingMap extends Map<string, string> {
      private writes = 0;

      get configWrites() { flushDeferredStorage(); return this.writes; }
      set configWrites(value: number) { flushDeferredStorage(); this.writes = value; }

      override set(key: string, value: string) {
        if (key === STORAGE_KEY) this.writes += 1;
        return super.set(key, value);
      }
    }

    const settledSelection = () => {
      useConfigStore.setState({
        activeDirectoryKey: DIRECTORY,
        providers: [provider('live')],
        currentProviderId: 'live',
        currentModelId: 'live-model',
        selectionSource: 'manual',
        directoryScoped: {
          [DIRECTORY]: {
            providers: [provider('live')],
            currentProviderId: 'live',
            currentModelId: 'live-model',
            selectionSource: 'manual',
            selectedProviderId: 'live',
            defaultProviders: {},
          },
        },
      });
      flushDeferredStorage();
      const counting = new CountingMap(storage);
      storage = counting;
      return counting;
    };

    test('setModel with the current model', () => {
      const counting = settledSelection();
      useConfigStore.getState().setModel('live-model');
      expect(counting.configWrites).toBe(0);
    });

    test('setProvider with the current provider and model', () => {
      const counting = settledSelection();
      useConfigStore.getState().setProvider('live');
      expect(counting.configWrites).toBe(0);
    });



    test('setModel with another model writes it', () => {
      const counting = settledSelection();
      useConfigStore.getState().setModel('other-model');
      expect(counting.configWrites).toBe(1);
      expect(useConfigStore.getState().directoryScoped[DIRECTORY]?.currentModelId).toBe('other-model');
    });


    test('a setter writes when the active directory has no snapshot yet, and creates it', () => {
      const counting = settledSelection();
      useConfigStore.setState({ directoryScoped: {} });
      counting.configWrites = 0;
      useConfigStore.getState().setModel('live-model');
      expect(counting.configWrites).toBe(1);
      expect(useConfigStore.getState().directoryScoped[DIRECTORY]?.currentModelId).toBe('live-model');
    });

    test('a setter writes when the snapshot disagrees with the top-level selection', () => {
      const counting = settledSelection();
      useConfigStore.setState((state) => ({
        directoryScoped: { [DIRECTORY]: { ...state.directoryScoped[DIRECTORY], currentModelId: 'old-model' } },
      }));
      counting.configWrites = 0;
      useConfigStore.getState().setModel('live-model');
      expect(counting.configWrites).toBe(1);
      expect(useConfigStore.getState().directoryScoped[DIRECTORY]?.currentModelId).toBe('live-model');
    });

  });


  describe('defaults of a directory that is not active', () => {
    const worktree = `${OTHER_DIRECTORY}/.oc/worktrees/quiet-otter`;

    beforeEach(() => {
      // The composer of the active project holds a pick of its own.
      useConfigStore.setState({
        activeDirectoryKey: DIRECTORY,
        providers: [provider('live', 'chosen')],
        currentProviderId: 'live',
        currentModelId: 'chosen',
        selectionSource: 'manual',
      });
      liveProviderIdsByDirectory.set(worktree, 'wt');
    });


    test('give a model the effort that directory\'s project configures for it', () => {
      projectsState.projects[0] = { ...projectsState.projects[0], defaultModel: 'shared/model', defaultVariant: 'high' };
      projectsState.projects[1] = { ...projectsState.projects[1], defaultModel: 'shared/model', defaultVariant: 'low' };

      const state = useConfigStore.getState();
      expect(state.getDefaultVariantForModel('shared', 'model')).toBe('high');
      expect(state.getDefaultVariantForModel('shared', 'model', worktree)).toBe('low');
    });


  });
});

describe('getModelMetadata limits', () => {
  test('the running the host limits override the models.dev catalog', () => {
    const live = provider('openai', 'gpt-6-astra');
    live.models[0].limit = { context: 400_000, output: 128_000 };
    useConfigStore.setState({
      providers: [live],
      modelsMetadata: new Map([['openai/gpt-6-astra', {
        id: 'gpt-6-astra',
        providerId: 'openai',
        name: 'GPT-6 Astra',
        limit: { context: 1_050_000, output: 128_000 },
      }]]),
    });

    const metadata = useConfigStore.getState().getModelMetadata('openai', 'gpt-6-astra');
    expect(metadata?.name).toBe('GPT-6 Astra');
    expect(metadata?.limit).toEqual({ context: 400_000, output: 128_000 });
  });

  test('keeps the catalog limits when the host reports no window', () => {
    useConfigStore.setState({
      providers: [provider('custom', 'local')],
      modelsMetadata: new Map([['custom/local', { id: 'local', providerId: 'custom', limit: { context: 32_000, output: 4_000 } }]]),
    });

    expect(useConfigStore.getState().getModelMetadata('custom', 'local')?.limit).toEqual({ context: 32_000, output: 4_000 });
  });
});

describe('getModelMetadata release dates', () => {
  test('projects the runtime release date without a metadata catalog', () => {
    const live = provider('agent-openai', 'gpt-6.1-sol');
    live.models[0].time.released = 1790640000000;
    useConfigStore.setState({ providers: [live], modelsMetadata: new Map() });
    expect(useConfigStore.getState()
      .getModelMetadata('agent-openai', 'gpt-6.1-sol')?.release_date)
      .toBe('2026-09-29');
  });

  const invalidReleaseTimes: ReadonlyArray<number | string | null | undefined> = [
    undefined, null, 0, -1, NaN, Infinity, -Infinity,
    '1790640000000', '', Number.MAX_VALUE, 253402300800000,
  ];
  for (const released of invalidReleaseTimes) {
    test(`does not project invalid release time ${String(released)}`, () => {
      const live = provider('custom', 'local');
      Reflect.set(live.models[0].time, 'released', released);
      useConfigStore.setState({ providers: [live], modelsMetadata: new Map() });
      expect(useConfigStore.getState().getModelMetadata('custom', 'local')?.release_date)
        .toBeUndefined();
    });
  }

  test('does not project a release date when the runtime time object is missing', () => {
    const live = provider('custom', 'local');
    Reflect.deleteProperty(live.models[0], 'time');
    useConfigStore.setState({ providers: [live], modelsMetadata: new Map() });
    expect(useConfigStore.getState().getModelMetadata('custom', 'local')?.release_date)
      .toBeUndefined();
  });

  test('does not project a release date when the runtime released field is missing', () => {
    const live = provider('custom', 'local');
    Reflect.deleteProperty(live.models[0].time, 'released');
    useConfigStore.setState({ providers: [live], modelsMetadata: new Map() });
    expect(useConfigStore.getState().getModelMetadata('custom', 'local')?.release_date)
      .toBeUndefined();
  });

  test('projects a UTC midnight timestamp as that calendar day', () => {
    const live = provider('custom', 'local');
    live.models[0].time.released = 1704067200000;
    useConfigStore.setState({ providers: [live], modelsMetadata: new Map() });
    expect(useConfigStore.getState().getModelMetadata('custom', 'local')?.release_date)
      .toBe('2024-01-01');
  });

  test('projects a late UTC day as that calendar day', () => {
    const live = provider('custom', 'local');
    live.models[0].time.released = 1790726399999;
    useConfigStore.setState({ providers: [live], modelsMetadata: new Map() });
    expect(useConfigStore.getState().getModelMetadata('custom', 'local')?.release_date)
      .toBe('2026-09-29');
  });

  test('a valid runtime release date overrides an older exact catalog date when context is zero', () => {
    const live = provider('openai', 'gpt-6-astra');
    live.models[0].time.released = 1790640000000;
    const cached = {
      id: 'gpt-6-astra',
      providerId: 'openai',
      name: 'GPT-6 Astra',
      tool_call: false,
      attachment: true,
      cost: { input: 3, output: 15, cache_read: 0.3, cache_write: 3.75 },
      limit: { context: 32_000, output: 4_000 },
      knowledge: '2025-08',
      release_date: '2025-08-01',
      last_updated: '2025-09-01',
    };
    useConfigStore.setState({
      providers: [live],
      modelsMetadata: new Map([['openai/gpt-6-astra', cached]]),
    });

    const metadata = useConfigStore.getState().getModelMetadata('openai', 'gpt-6-astra');

    expect(metadata?.release_date).toBe('2026-09-29');
    expect(metadata?.limit).toEqual({ context: 32_000, output: 4_000 });
    expect(metadata?.cost).toEqual(cached.cost);
    expect(metadata?.tool_call).toBe(false);
    expect(metadata?.attachment).toBe(true);
    expect(metadata?.knowledge).toBe('2025-08');
    expect(metadata?.name).toBe('GPT-6 Astra');
    expect(cached.release_date).toBe('2025-08-01');
    expect(cached.limit).toEqual({ context: 32_000, output: 4_000 });
  });

  test('a valid runtime release date overrides an older exact catalog date when context is positive', () => {
    const live = provider('openai', 'gpt-6-astra');
    live.models[0].time.released = 1790640000000;
    live.models[0].limit = { context: 400_000, output: 128_000 };
    const cached = {
      id: 'gpt-6-astra',
      providerId: 'openai',
      name: 'GPT-6 Astra',
      tool_call: false,
      attachment: true,
      cost: { input: 3, output: 15, cache_read: 0.3, cache_write: 3.75 },
      limit: { context: 1_050_000, output: 128_000 },
      knowledge: '2025-08',
      release_date: '2025-08-01',
      last_updated: '2025-09-01',
    };
    useConfigStore.setState({
      providers: [live],
      modelsMetadata: new Map([['openai/gpt-6-astra', cached]]),
    });

    const metadata = useConfigStore.getState().getModelMetadata('openai', 'gpt-6-astra');

    expect(metadata?.release_date).toBe('2026-09-29');
    expect(metadata?.limit).toEqual({ context: 400_000, output: 128_000 });
    expect(metadata?.cost).toEqual(cached.cost);
    expect(metadata?.tool_call).toBe(false);
    expect(metadata?.attachment).toBe(true);
    expect(metadata?.knowledge).toBe('2025-08');
    expect(metadata?.last_updated).toBe('2025-09-01');
    expect(metadata?.name).toBe('GPT-6 Astra');
    expect(cached.release_date).toBe('2025-08-01');
    expect(cached.limit).toEqual({ context: 1_050_000, output: 128_000 });
  });

  test('an invalid runtime release time keeps the exact catalog date', () => {
    const live = provider('openai', 'gpt-6-astra');
    live.models[0].time.released = 0;
    live.models[0].limit = { context: 400_000, output: 8_000 };
    useConfigStore.setState({
      providers: [live],
      modelsMetadata: new Map([['openai/gpt-6-astra', {
        id: 'gpt-6-astra',
        providerId: 'openai',
        name: 'GPT-6 Astra',
        cost: { input: 3, output: 15 },
        limit: { context: 1_050_000, output: 128_000 },
        release_date: '2025-08-01',
      }]]),
    });

    const metadata = useConfigStore.getState().getModelMetadata('openai', 'gpt-6-astra');

    expect(metadata?.release_date).toBe('2025-08-01');
    expect(metadata?.limit).toEqual({ context: 400_000, output: 8_000 });
    expect(metadata?.cost).toEqual({ input: 3, output: 15 });
  });

  test('a missing runtime time keeps the exact catalog date', () => {
    const live = provider('custom', 'local');
    Reflect.deleteProperty(live.models[0], 'time');
    useConfigStore.setState({
      providers: [live],
      modelsMetadata: new Map([['custom/local', {
        id: 'local',
        providerId: 'custom',
        limit: { context: 32_000, output: 4_000 },
        release_date: '2024-03-01',
      }]]),
    });

    const metadata = useConfigStore.getState().getModelMetadata('custom', 'local');

    expect(metadata?.release_date).toBe('2024-03-01');
    expect(metadata?.limit).toEqual({ context: 32_000, output: 4_000 });
  });

  test('a missing runtime model keeps the exact catalog entry', () => {
    const cached = {
      id: 'local',
      providerId: 'custom',
      name: 'Local',
      limit: { context: 32_000, output: 4_000 },
      cost: { input: 1, output: 2 },
      knowledge: '2024-01',
      release_date: '2024-03-01',
    };
    useConfigStore.setState({
      providers: [],
      modelsMetadata: new Map([['custom/local', cached]]),
    });

    expect(useConfigStore.getState().getModelMetadata('custom', 'local')).toEqual(cached);
  });
});

describe('getModelMetadata descriptive fallback', () => {
  const catalogEntry = (
    providerId: string,
    fields: Partial<ModelMetadata> = {},
  ): ModelMetadata => ({
    id: 'different-entry-id',
    providerId,
    ...fields,
  });

  test('supplements a Fast alias using actual modelID without replacing gateway data', () => {
    const standard = model('agent-openai', 'gpt-6.1-sol');
    const fast = {
      ...standard,
      id: 'gpt-6.1-sol-fast',
      canonical: 'openai',
      name: 'Gateway Fast',
      cost: [{ input: 9, output: 18, cache: { read: 0, write: 7 } }],
      limit: { context: 123000, output: 5000 },
      capabilities: { tools: false, input: ['text'], output: ['text'] },
      time: { released: 1790640000000 },
    };
    const entry: ModelMetadata = {
      id: 'gpt-6.1-sol', providerId: 'openai', name: 'Standard',
      knowledge: '2026-04-30', release_date: '2026-01-01', last_updated: '2026-10-01',
      cost: { input: 1, output: 2, cache_read: 3, cache_write: 4 },
      limit: { context: 1000000, output: 100000 },
      tool_call: true, attachment: true, reasoning: true, temperature: true,
      structured_output: true, modalities: { input: ['text', 'image'], output: ['image'] },
    };
    useConfigStore.setState({
      providers: [{ ...provider('agent-openai'), models: [standard, fast] }],
      modelsMetadata: new Map([['openai/gpt-6.1-sol', entry]]),
    });
    const result = useConfigStore.getState().getModelMetadata('agent-openai', fast.id);
    expect(result).toMatchObject({
      id: 'gpt-6.1-sol', providerId: 'agent-openai', name: 'Gateway Fast',
      knowledge: '2026-04-30', release_date: '2026-09-29', last_updated: '2026-10-01',
      cost: { input: 9, output: 18, cache_read: 0, cache_write: 7 },
      limit: fast.limit, tool_call: false, attachment: false,
      modalities: { input: ['text'], output: ['text'] },
    });
    expect(result?.reasoning).toBeUndefined();
    expect(result?.temperature).toBeUndefined();
    expect(result?.structured_output).toBeUndefined();
  });

  test('uses provider canonical when the model has none', () => {
    const live = provider('agent-openai', 'gpt-6.1-sol');
    useConfigStore.setState({
      providers: [{ ...live, canonical: 'openai' }],
      modelsMetadata: new Map([[
        'openai/gpt-6.1-sol',
        catalogEntry('openai', { knowledge: '2026-04-30', last_updated: '2026-10-01' }),
      ]]),
    });
    const result = useConfigStore.getState().getModelMetadata('agent-openai', 'gpt-6.1-sol');
    expect(result?.knowledge).toBe('2026-04-30');
    expect(result?.last_updated).toBe('2026-10-01');
    expect(result?.providerId).toBe('agent-openai');
    expect(result?.id).toBe('gpt-6.1-sol');
  });

  test('prefers model canonical over a conflicting provider canonical', () => {
    const live = provider('agent-openai', 'gpt-6.1-sol');
    useConfigStore.setState({
      providers: [{
        ...live,
        canonical: 'other',
        models: [{ ...live.models[0], canonical: 'openai' }],
      }],
      modelsMetadata: new Map([
        ['openai/gpt-6.1-sol', catalogEntry('openai', { knowledge: 'from-model' })],
        ['other/gpt-6.1-sol', catalogEntry('other', { knowledge: 'from-provider' })],
      ]),
    });
    expect(useConfigStore.getState().getModelMetadata('agent-openai', 'gpt-6.1-sol')?.knowledge)
      .toBe('from-model');
  });

  test('does not search elsewhere when the explicit canonical entry is missing', () => {
    const live = provider('agent-openai', 'gpt-6.1-sol');
    useConfigStore.setState({
      providers: [{
        ...live,
        canonical: 'openai',
        models: [{ ...live.models[0], canonical: 'declared-missing' }],
      }],
      modelsMetadata: new Map([
        ['openai/gpt-6.1-sol', catalogEntry('openai', { knowledge: 'from-elsewhere' })],
      ]),
    });
    expect(useConfigStore.getState().getModelMetadata('agent-openai', 'gpt-6.1-sol')?.knowledge)
      .toBeUndefined();
  });

  test('matches a canonical provider id with surrounding whitespace', () => {
    const live = provider('agent-openai', 'gpt-6.1-sol');
    useConfigStore.setState({
      providers: [{
        ...live,
        models: [{ ...live.models[0], canonical: '  OpenAI  ' }],
      }],
      modelsMetadata: new Map([[
        'openai/gpt-6.1-sol',
        catalogEntry('openai', { knowledge: '2026-04-30' }),
      ]]),
    });
    expect(useConfigStore.getState().getModelMetadata('agent-openai', 'gpt-6.1-sol')?.knowledge)
      .toBe('2026-04-30');
  });

  test('a blank canonical does not block a unique modelID match', () => {
    const live = provider('agent-openai', 'gpt-6.1-sol');
    useConfigStore.setState({
      providers: [{
        ...live,
        canonical: '   ',
        models: [{ ...live.models[0], canonical: '   ' }],
      }],
      modelsMetadata: new Map([[
        'openai/gpt-6.1-sol',
        catalogEntry('openai', { knowledge: '2026-04-30' }),
      ]]),
    });
    expect(useConfigStore.getState().getModelMetadata('agent-openai', 'gpt-6.1-sol')?.knowledge)
      .toBe('2026-04-30');
  });

  test('uses the canonical release date when runtime time is invalid', () => {
    const live = provider('agent-openai', 'gpt-6.1-sol');
    useConfigStore.setState({
      providers: [{
        ...live,
        models: [{ ...live.models[0], canonical: 'openai', time: { released: 0 } }],
      }],
      modelsMetadata: new Map([[
        'openai/gpt-6.1-sol',
        catalogEntry('openai', {
          knowledge: '2026-04-30',
          release_date: '2026-01-01',
          last_updated: '2026-10-01',
        }),
      ]]),
    });
    const result = useConfigStore.getState().getModelMetadata('agent-openai', 'gpt-6.1-sol');
    expect(result?.release_date).toBe('2026-01-01');
    expect(result?.knowledge).toBe('2026-04-30');
    expect(result?.last_updated).toBe('2026-10-01');
  });

  test('an exact catalog entry wins over canonical metadata', () => {
    const live = provider('agent-openai', 'gpt-6.1-sol');
    const exact = {
      id: 'gpt-6.1-sol',
      providerId: 'agent-openai',
      name: 'Exact custom',
      knowledge: 'exact-knowledge',
      release_date: '2020-01-01',
      cost: { input: 4, output: 5, cache_read: 6, cache_write: 7 },
      limit: { context: 32_000, output: 4_000 },
    };
    useConfigStore.setState({
      providers: [{
        ...live,
        canonical: 'openai',
        models: [{
          ...live.models[0],
          canonical: 'openai',
          time: { released: 1790640000000 },
          limit: { context: 0, output: 0 },
        }],
      }],
      modelsMetadata: new Map<string, ModelMetadata>([
        ['agent-openai/gpt-6.1-sol', exact],
        ['openai/gpt-6.1-sol', catalogEntry('openai', {
          name: 'Canonical',
          knowledge: 'canonical-knowledge',
          release_date: '2024-06-01',
          cost: { input: 1, output: 2 },
          limit: { context: 1_000_000, output: 100_000 },
        })],
      ]),
    });
    const result = useConfigStore.getState().getModelMetadata('agent-openai', 'gpt-6.1-sol');
    expect(result?.knowledge).toBe('exact-knowledge');
    expect(result?.name).toBe('Exact custom');
    expect(result?.release_date).toBe('2026-09-29');
    expect(result?.cost).toEqual(exact.cost);
    expect(result?.limit).toEqual(exact.limit);
    expect(exact.release_date).toBe('2020-01-01');
  });

  test('keeps explicit zero runtime prices when descriptive metadata matches', () => {
    const live = provider('agent-openai', 'gpt-6.1-sol');
    useConfigStore.setState({
      providers: [{
        ...live,
        models: [{
          ...live.models[0],
          canonical: 'openai',
          cost: [{ input: 0, output: 0, cache: { read: 0, write: 0 } }],
        }],
      }],
      modelsMetadata: new Map([[
        'openai/gpt-6.1-sol',
        catalogEntry('openai', {
          knowledge: '2026-04-30',
          cost: { input: 1, output: 2, cache_read: 3, cache_write: 4 },
        }),
      ]]),
    });
    const result = useConfigStore.getState().getModelMetadata('agent-openai', 'gpt-6.1-sol');
    expect(result?.knowledge).toBe('2026-04-30');
    expect(result?.cost).toEqual({ input: 0, output: 0, cache_read: 0, cache_write: 0 });
  });

  test('leaves runtime cost missing when the runtime cost list is empty', () => {
    const live = provider('agent-openai', 'gpt-6.1-sol');
    useConfigStore.setState({
      providers: [{
        ...live,
        models: [{ ...live.models[0], canonical: 'openai', cost: [] }],
      }],
      modelsMetadata: new Map([[
        'openai/gpt-6.1-sol',
        catalogEntry('openai', {
          knowledge: '2026-04-30',
          cost: { input: 1, output: 2, cache_read: 3, cache_write: 4 },
        }),
      ]]),
    });
    const result = useConfigStore.getState().getModelMetadata('agent-openai', 'gpt-6.1-sol');
    expect(result?.knowledge).toBe('2026-04-30');
    expect(result?.cost).toBeUndefined();
  });

  test('keeps explicit zero runtime limits from another provider catalog', () => {
    const live = provider('agent-openai', 'gpt-6.1-sol');
    useConfigStore.setState({
      providers: [{
        ...live,
        models: [{
          ...live.models[0],
          canonical: 'openai',
          limit: { context: 0, output: 0 },
        }],
      }],
      modelsMetadata: new Map([[
        'openai/gpt-6.1-sol',
        catalogEntry('openai', {
          knowledge: '2026-04-30',
          limit: { context: 1_000_000, output: 100_000 },
        }),
      ]]),
    });
    const result = useConfigStore.getState().getModelMetadata('agent-openai', 'gpt-6.1-sol');
    expect(result?.knowledge).toBe('2026-04-30');
    expect(result?.limit).toEqual({ context: 0, output: 0 });
  });

  const identityCases = [
    { modelID: 'gpt-6.1-sol', keys: ['openai/gpt-6.1-sol'], matched: true },
    { modelID: 'gpt-6.1-sol', keys: ['openai/gpt-6.1-sol', 'other/gpt-6.1-sol'], matched: false },
    { modelID: 'gpt-6.1-sol-fast', keys: ['openai/gpt-6.1-sol'], matched: false },
    { modelID: 'fast-gpt-6.1-sol', keys: ['openai/gpt-6.1-sol'], matched: false },
    { modelID: 'GPT-6.1-SOL', keys: ['openai/gpt-6.1-sol'], matched: false },
    { modelID: 'vendor/model', keys: ['gateway/vendor/model'], matched: true },
    { modelID: 'model', keys: ['gateway/vendor/model'], matched: false },
  ];

  for (const { modelID, keys, matched } of identityCases) {
    test(`uses complete modelID ${modelID} with ${keys.join(',')}`, () => {
      const live = provider('agent-openai', modelID);
      const entries = keys.map((key): [string, ModelMetadata] => [key, {
        id: 'different-entry-id', providerId: key.slice(0, key.indexOf('/')),
        knowledge: '2026-04-30',
      }]);
      useConfigStore.setState({ providers: [live], modelsMetadata: new Map(entries) });
      expect(useConfigStore.getState().getModelMetadata('agent-openai', modelID)?.knowledge)
        .toBe(matched ? '2026-04-30' : undefined);
    });
  }

  test('keeps runtime identity when the catalog entry id differs', () => {
    const live = provider('agent-openai', 'gpt-6.1-sol');
    const gateway = {
      ...live.models[0],
      name: 'Gateway name',
    };
    useConfigStore.setState({
      providers: [{ ...live, models: [gateway] }],
      modelsMetadata: new Map([['openai/gpt-6.1-sol', {
        id: 'different-entry-id',
        providerId: 'openai',
        name: 'Catalog name',
        knowledge: '2026-04-30',
        tool_call: false,
        attachment: true,
        reasoning: true,
        temperature: true,
        structured_output: true,
        cost: { input: 8, output: 9, cache_read: 1, cache_write: 2 },
        limit: { context: 999, output: 999 },
        modalities: { input: ['text', 'image'], output: ['image'] },
      }]]),
    });
    const result = useConfigStore.getState().getModelMetadata('agent-openai', 'gpt-6.1-sol');
    expect(result).toMatchObject({
      id: 'gpt-6.1-sol',
      providerId: 'agent-openai',
      name: 'Gateway name',
      knowledge: '2026-04-30',
      tool_call: true,
      attachment: false,
      modalities: { input: ['text'], output: ['text'] },
    });
    expect(result?.reasoning).toBeUndefined();
    expect(result?.temperature).toBeUndefined();
    expect(result?.structured_output).toBeUndefined();
  });

  test('does not match an unknown alias by display name or family', () => {
    const live = provider('agent-openai', 'private-alias');
    useConfigStore.setState({
      providers: [{
        ...live,
        models: [{
          ...live.models[0],
          name: 'GPT-6.1 Sol',
          family: 'gpt-6.1-sol',
        }],
      }],
      modelsMetadata: new Map([[
        'openai/gpt-6.1-sol',
        catalogEntry('openai', { name: 'GPT-6.1 Sol', knowledge: '2026-04-30' }),
      ]]),
    });
    expect(useConfigStore.getState().getModelMetadata('agent-openai', 'private-alias')?.knowledge)
      .toBeUndefined();
  });

  test('treats duplicate model ids as unknown in either map order', () => {
    const live = provider('agent-openai', 'gpt-6.1-sol');
    const alpha = catalogEntry('alpha', { knowledge: '2026-04-30' });
    const beta = catalogEntry('beta', { knowledge: '2026-04-30' });
    for (const entries of [
      [['alpha/gpt-6.1-sol', alpha], ['beta/gpt-6.1-sol', beta]],
      [['beta/gpt-6.1-sol', beta], ['alpha/gpt-6.1-sol', alpha]],
    ] as const) {
      useConfigStore.setState({
        providers: [live],
        modelsMetadata: new Map(entries),
      });
      expect(useConfigStore.getState().getModelMetadata('agent-openai', 'gpt-6.1-sol')?.knowledge)
        .toBeUndefined();
    }
  });

  test('does not infer a cross-provider identity when the runtime model is missing', () => {
    useConfigStore.setState({
      providers: [],
      modelsMetadata: new Map([[
        'openai/gpt-6.1-sol',
        catalogEntry('openai', { knowledge: '2026-04-30' }),
      ]]),
    });
    expect(useConfigStore.getState().getModelMetadata('agent-openai', 'gpt-6.1-sol'))
      .toBeUndefined();
  });

  test('keeps an exact entry when the runtime model is missing', () => {
    const exact = {
      id: 'gpt-6.1-sol',
      providerId: 'agent-openai',
      name: 'Exact custom',
      knowledge: 'exact-knowledge',
      release_date: '2020-01-01',
    };
    useConfigStore.setState({
      providers: [],
      modelsMetadata: new Map<string, ModelMetadata>([
        ['agent-openai/gpt-6.1-sol', exact],
        ['openai/gpt-6.1-sol', catalogEntry('openai', { knowledge: 'canonical-knowledge' })],
      ]),
    });
    expect(useConfigStore.getState().getModelMetadata('agent-openai', 'gpt-6.1-sol'))
      .toEqual(exact);
  });

  test('projects a runtime date and no borrowed fields from an empty catalog', () => {
    const live = provider('agent-openai', 'gpt-6.1-sol');
    useConfigStore.setState({
      providers: [{
        ...live,
        canonical: 'openai',
        models: [{
          ...live.models[0],
          canonical: 'openai',
          time: { released: 1790640000000 },
        }],
      }],
      modelsMetadata: new Map(),
    });
    const result = useConfigStore.getState().getModelMetadata('agent-openai', 'gpt-6.1-sol');
    expect(result?.release_date).toBe('2026-09-29');
    expect(result?.knowledge).toBeUndefined();
    expect(result?.last_updated).toBeUndefined();
  });

  test('keeps present descriptive text and drops blank descriptive fields', () => {
    const live = provider('agent-openai', 'gpt-6.1-sol');
    useConfigStore.setState({
      providers: [{
        ...live,
        models: [{ ...live.models[0], canonical: 'openai', time: { released: 0 } }],
      }],
      modelsMetadata: new Map([[
        'openai/gpt-6.1-sol',
        catalogEntry('openai', {
          knowledge: '  2026-04-30  ',
          release_date: '   ',
          last_updated: '',
        }),
      ]]),
    });
    const result = useConfigStore.getState().getModelMetadata('agent-openai', 'gpt-6.1-sol');
    expect(result?.knowledge).toBe('2026-04-30');
    expect(result?.release_date).toBeUndefined();
    expect(result?.last_updated).toBeUndefined();
  });

  test('does not match when the runtime modelID is missing', () => {
    const live = provider('agent-openai', 'gpt-6.1-sol');
    useConfigStore.setState({
      providers: [{
        ...live,
        canonical: 'openai',
        models: [{
          ...live.models[0],
          id: 'gpt-6.1-sol',
          modelID: '',
          canonical: 'openai',
          name: 'GPT-6.1 Sol',
          family: 'gpt-6.1-sol',
        }],
      }],
      modelsMetadata: new Map([[
        'openai/gpt-6.1-sol',
        catalogEntry('openai', { knowledge: '2026-04-30' }),
      ]]),
    });
    expect(useConfigStore.getState().getModelMetadata('agent-openai', 'gpt-6.1-sol')?.knowledge)
      .toBeUndefined();
  });

  test('does not parse a canonical value as a provider and model alias', () => {
    const live = provider('agent-openai', 'gpt-6.1-sol');
    useConfigStore.setState({
      providers: [{
        ...live,
        canonical: 'openai',
        models: [{ ...live.models[0], canonical: 'openai/gpt-6.1-sol' }],
      }],
      modelsMetadata: new Map([[
        'openai/gpt-6.1-sol',
        catalogEntry('openai', { knowledge: '2026-04-30' }),
      ]]),
    });
    expect(useConfigStore.getState().getModelMetadata('agent-openai', 'gpt-6.1-sol')?.knowledge)
      .toBeUndefined();
  });

  test('does not keep a previous match after the catalog becomes ambiguous or empty', () => {
    const live = provider('agent-openai', 'gpt-6.1-sol');
    const read = () => useConfigStore.getState().getModelMetadata('agent-openai', 'gpt-6.1-sol')?.knowledge;
    useConfigStore.setState({
      providers: [live],
      modelsMetadata: new Map([[
        'openai/gpt-6.1-sol',
        catalogEntry('openai', { knowledge: '2026-04-30' }),
      ]]),
    });
    expect(read()).toBe('2026-04-30');

    useConfigStore.setState({
      providers: [live],
      modelsMetadata: new Map([
        ['other/gpt-6.1-sol', catalogEntry('other', { knowledge: '2026-05-01' })],
        ['openai/gpt-6.1-sol', catalogEntry('openai', { knowledge: '2026-04-30' })],
      ]),
    });
    expect(read()).toBeUndefined();

    useConfigStore.setState({ providers: [live], modelsMetadata: new Map() });
    expect(read()).toBeUndefined();
  });

  test('leaves runtime and catalog inputs unchanged and does not fetch', () => {
    const exactModel = {
      ...model('openai', 'gpt-6-astra'),
      time: { released: 1790640000000 },
      limit: { context: 400_000, output: 128_000 },
    };
    const exactProvider = { ...provider('openai', 'gpt-6-astra'), models: [exactModel] };
    const exactEntry: ModelMetadata = {
      id: 'gpt-6-astra',
      providerId: 'openai',
      name: 'GPT-6 Astra',
      knowledge: '2025-08',
      release_date: '2025-08-01',
      last_updated: '2025-09-01',
      cost: { input: 3, output: 15, cache_read: 0.3, cache_write: 3.75 },
      limit: { context: 1_050_000, output: 128_000 },
    };
    const crossModel = {
      ...model('agent-openai', 'gpt-6.1-sol'),
      canonical: 'openai',
      name: 'Gateway Fast',
      time: { released: 1790640000000 },
      cost: [{ input: 9, output: 18, cache: { read: 0, write: 7 } }],
      limit: { context: 123_000, output: 5_000 },
    };
    const crossProvider = {
      ...provider('agent-openai'),
      canonical: 'other',
      models: [crossModel],
    };
    const crossEntry = catalogEntry('openai', {
      name: 'Standard',
      knowledge: '2026-04-30',
      release_date: '2026-01-01',
      last_updated: '2026-10-01',
      cost: { input: 1, output: 2, cache_read: 3, cache_write: 4 },
      limit: { context: 1_000_000, output: 100_000 },
    });
    const calls: string[] = [];
    const originalFetch = globalThis.fetch;
    function recordingFetch(input: RequestInfo | URL): Promise<Response> {
      calls.push(String(input));
      return Promise.reject(new Error('metadata lookup must not fetch'));
    }
    globalThis.fetch = recordingFetch;

    try {
      const exactEntryBefore = structuredClone(exactEntry);
      const exactModelBefore = structuredClone(exactModel);
      useConfigStore.setState({
        providers: [exactProvider],
        modelsMetadata: new Map([['openai/gpt-6-astra', exactEntry]]),
      });
      const exactResult = useConfigStore.getState().getModelMetadata('openai', 'gpt-6-astra');
      expect(exactResult?.release_date).toBe('2026-09-29');
      expect(exactResult?.knowledge).toBe('2025-08');
      expect(exactResult?.limit).toEqual({ context: 400_000, output: 128_000 });
      expect(exactEntry).toEqual(exactEntryBefore);
      expect(exactModel).toEqual(exactModelBefore);

      const crossEntryBefore = structuredClone(crossEntry);
      const crossModelBefore = structuredClone(crossModel);
      const crossProviderBefore = structuredClone(crossProvider);
      useConfigStore.setState({
        providers: [crossProvider],
        modelsMetadata: new Map([['openai/gpt-6.1-sol', crossEntry]]),
      });
      const crossResult = useConfigStore.getState().getModelMetadata('agent-openai', 'gpt-6.1-sol');
      expect(crossResult?.knowledge).toBe('2026-04-30');
      expect(crossResult?.release_date).toBe('2026-09-29');
      expect(crossResult?.last_updated).toBe('2026-10-01');
      expect(crossResult?.id).toBe('gpt-6.1-sol');
      expect(crossResult?.providerId).toBe('agent-openai');
      expect(crossResult?.name).toBe('Gateway Fast');
      expect(crossResult?.cost).toEqual({ input: 9, output: 18, cache_read: 0, cache_write: 7 });
      expect(crossEntry).toEqual(crossEntryBefore);
      expect(crossModel).toEqual(crossModelBefore);
      expect(crossProvider).toEqual(crossProviderBefore);
      expect(calls).toEqual([]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('voice endpoint path settings', () => {
  beforeEach(() => {
    storage = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: makeStorage() });
  });

  test('defaults both endpoint paths to empty', () => {
    expect(useConfigStore.getState().openaiCompatibleTtsEndpointPath).toBe('');
    expect(useConfigStore.getState().sttEndpointPath).toBe('');
  });

  test('keeps the tts endpoint path in local storage', () => {
    useConfigStore.getState().setOpenaiCompatibleTtsEndpointPath('/custom/speech');

    expect(useConfigStore.getState().openaiCompatibleTtsEndpointPath).toBe('/custom/speech');
    expect(localStorage.getItem('pialo.openaiCompatibleTtsEndpointPath')).toBe('/custom/speech');
  });

  test('keeps the stt endpoint path in local storage', () => {
    useConfigStore.getState().setSttEndpointPath('/speech_to_text');

    expect(useConfigStore.getState().sttEndpointPath).toBe('/speech_to_text');
    expect(localStorage.getItem('pialo.sttEndpointPath')).toBe('/speech_to_text');
  });
});
