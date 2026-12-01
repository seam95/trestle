import { expect, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Window } from 'happy-dom';
import { I18nProvider } from '@/lib/i18n';
import type { Model, Session } from '@/lib/pi/model';
import { useConfigStore } from '@/stores/useConfigStore';
import { ChildStoreManager } from '@/sync/child-store';
import { SessionMessageLoader } from '@/sync/session-message-loader';
import { useSelectionStore } from '@/sync/selection-store';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { SyncRuntimeContext } from '@/sync/sync-runtime-context';
import { ModelControls } from './ModelControls';
import { StatusRowContainer } from './StatusRowContainer';
import { useComposerSelection } from './composer/input/useComposerSelection';

const directory = '/session-model-test';
const providerId = 'fixture';

const model = (id: string, name: string, variants: string[]): Model => ({
    id, name, modelID: id, providerID: providerId,
    cost: [], capabilities: { input: ['text'], output: ['text'], tools: true },
    limit: { context: 1000, output: 100 }, time: { released: 0 }, enabled: true, status: 'active',
    variants: variants.map((id) => ({ id, settings: {} })),
});
const alpha = model('a', 'Fixture Alpha', ['low', 'high']);
const beta = model('b', 'Fixture Beta', ['max']);
const provider = { id: providerId, name: 'Fixture', models: [alpha, beta] };
const session = (id: string, modelId: string, variant: string): Session => ({
    id, title: id, directory, projectID: 'test', time: { created: 1, updated: 1 },
    model: { providerID: providerId, id: modelId, variant },
    cost: 0, tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
});

test('a streaming session keeps its next-send model through navigation and catalog updates', async () => {
    const browser = new Window({ url: 'http://localhost/' });
    const globals = {
        window: browser, document: browser.document, navigator: browser.navigator,
        localStorage: browser.localStorage, sessionStorage: browser.sessionStorage,
        Node: browser.Node, Element: browser.Element, HTMLElement: browser.HTMLElement,
        SVGElement: browser.SVGElement, Event: browser.Event, MutationObserver: browser.MutationObserver,
        ResizeObserver: browser.ResizeObserver, getComputedStyle: browser.getComputedStyle.bind(browser),
        requestAnimationFrame: browser.requestAnimationFrame.bind(browser),
        cancelAnimationFrame: browser.cancelAnimationFrame.bind(browser), IS_REACT_ACT_ENVIRONMENT: true,
    };
    const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
    Object.assign(globalThis, globals);

    const childStores = new ChildStoreManager();
    const store = childStores.ensureChild(directory, { bootstrap: false });
    store.setState({
        session: [session('session-a', 'a', 'high'), session('session-b', 'b', 'max')],
        message: { 'session-a': [{ id: 'reply-a', role: 'assistant', sessionID: 'session-a', providerID: providerId, modelID: 'a', agent: 'fixture', time: { created: 2 } }] },
        part: { 'reply-a': [{ id: 'part-a', messageID: 'reply-a', sessionID: 'session-a', type: 'reasoning', text: 'Thinking', time: { start: 2 } }] },
    });
    const sdk = { getSessionMessages: async () => ({ items: [], cursor: {} }) };
    const messageLoader = new SessionMessageLoader(childStores, { sdk, runtimeKey: 'test' });
    const runtime = { childStores, messageLoader, sdk, runtimeKey: 'test', currentDirectory: { get: () => directory, subscribe: () => () => undefined } };
    useConfigStore.setState({ activeDirectoryKey: directory, directoryScoped: {}, providers: [provider], providersLoaded: true,
        isConnected: true, settingsDefaultsLoaded: true, currentProviderId: providerId, currentModelId: 'a' });
    useSessionUIStore.setState({ currentSessionId: 'session-a', currentSessionDirectory: directory });

    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const Composer = () => {
        const currentSessionId = useSessionUIStore((state) => state.currentSessionId);
        const composerFormRef = React.useRef<HTMLFormElement>(null);
        const selection = useComposerSelection({
            column: { columnPinned: false }, editorState: { composerFormRef },
            sessionScope: {
                currentSessionId, currentDirectory: directory, currentSessionDirectoryForSync: directory,
                isBtwActive: false, btwComposerSessionId: null, btwModelSelection: null,
            },
        });
        return <><StatusRowContainer /><ModelControls /><output>{selection.currentModelId}/{selection.currentVariant ?? 'default'}</output></>;
    };
    const label = () => container.querySelector('.model-controls__model-trigger')?.textContent;
    const sendSelection = () => container.querySelector('output')?.textContent;
    const select = (id: string) => act(async () => useSessionUIStore.setState({ currentSessionId: id }));
    try {
        await act(async () => root.render(
            <I18nProvider>
                {/* This renderer only reads the runtime kind. */}
                    <SyncRuntimeContext.Provider value={runtime}><Composer /></SyncRuntimeContext.Provider>
            </I18nProvider>,
        ));
        expect(label()).toContain('Fixture Alpha');
        expect(sendSelection()).toBe('a/high');
        await select('session-b');
        expect(label()).toContain('Fixture Beta');
        expect(sendSelection()).toBe('b/max');
        await select('session-a');
        await act(async () => useConfigStore.setState({
            currentModelId: 'b', currentVariant: 'max', providers: [{ ...provider, models: [beta] }],
            directoryScoped: { [directory]: { providersLoaded: true, providers: [{ ...provider, models: [beta] }],
                currentProviderId: providerId, currentModelId: 'b', selectedProviderId: providerId, defaultProviders: {} } },
        }));
        expect(container.textContent).toContain('is thinking');
        expect(label()?.trim()).toBe('A');
        expect(container.querySelector('[aria-label*="isn\'t available anymore"]')).not.toBeNull();
        expect(sendSelection()).toBe('a/high');

        await act(async () => useConfigStore.setState({ providers: [provider] }));
        expect(label()).toContain('Fixture Alpha');
        expect(sendSelection()).toBe('a/high');

        await act(async () => {
            const picks = useSelectionStore.getState();
            picks.saveSessionModelSelection('session-a', providerId, 'b');
            picks.pickSessionModel('session-a', providerId, 'b');
            picks.setSessionModelEffort('session-a', providerId, 'b', null);
        });
        await select('session-b');
        expect(sendSelection()).toBe('b/max');
        await select('session-a');
        expect(label()).toContain('Fixture Beta');
        expect(sendSelection()).toBe('b/default');
        expect(container.textContent).toContain('Fixture Alpha is thinking');

        await act(async () => useSelectionStore.getState().captureSessionModelPickSettlement('session-a', providerId, 'b')());
        expect(sendSelection()).toBe('b/default');
        await act(async () => store.setState({ session: [session('session-a', 'a', 'default'), session('session-b', 'b', 'max')] }));
        expect(sendSelection()).toBe('b/default');
        await act(async () => store.setState({ session: [session('session-a', 'b', 'max'), session('session-b', 'b', 'max')] }));
        await act(async () => store.setState({ session: [session('session-a', 'a', 'high'), session('session-b', 'b', 'max')] }));
        expect(label()).toContain('Fixture Alpha');
        expect(sendSelection()).toBe('a/high');

        await act(async () => useSelectionStore.getState().setSessionModelEffort('session-a', providerId, 'a', 'low'));
        expect(sendSelection()).toBe('a/low');
        await act(async () => store.setState({ session: [session('session-a', 'a', 'low'), session('session-b', 'b', 'max')] }));
        await act(async () => store.setState({ session: [session('session-a', 'a', 'high'), session('session-b', 'b', 'max')] }));
        expect(sendSelection()).toBe('a/high');
    } finally {
        await act(async () => root.unmount());
        await browser.close();
        for (const [key, descriptor] of originals) {
            if (descriptor) Object.defineProperty(globalThis, key, descriptor);
            else Reflect.deleteProperty(globalThis, key);
        }
    }
});
