import React, { act } from 'react';
import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { createRoot, type Root } from 'react-dom/client';

import { useComposerQueueState } from './useComposerQueueState';

type SessionScope = Parameters<typeof useComposerQueueState>[0]['sessionScope'];
type QueueState = ReturnType<typeof useComposerQueueState>;

const parentScope: SessionScope = {
    currentSessionDirectoryForSync: '/repo', currentDirectory: '/repo', currentSessionId: 'ses_parent',
    activeRuntimeKey: 'local', isBtwActive: false, btwSessionId: null, btwDirectory: null,
};

describe('composer queue target', () => {
    let windowInstance: Window;
    let host: HTMLDivElement;
    let root: Root;
    let state: QueueState;

    const render = async (sessionScope: SessionScope) => act(async () => {
        const Host = () => {
            state = useComposerQueueState({ sessionScope });
            return null;
        };
        root.render(<Host />);
    });

    beforeEach(async () => {
        windowInstance = new Window({ url: 'http://localhost' });
        Object.assign(globalThis, {
            window: windowInstance,
            document: windowInstance.document,
            localStorage: windowInstance.localStorage,
            Element: windowInstance.Element,
            IS_REACT_ACT_ENVIRONMENT: true,
        });
        host = document.createElement('div');
        root = createRoot(host);
    });

    afterEach(async () => {
        await act(async () => root.unmount());
        await windowInstance.happyDOM.close();
    });

    test('the main session owns the queue', async () => {
        await render(parentScope);
        expect(state.messageQueueTarget?.sessionId).toBe('ses_parent');
        expect(state.parentMessageQueueTarget?.sessionId).toBe('ses_parent');
    });

    // On mobile the composer stays bound to the parent session while btw is active,
    // so a queue written against the parent would deliver follow-ups to the wrong thread.
    test('an active btw fork owns the queue instead of the parent', async () => {
        await render({ ...parentScope, isBtwActive: true, btwSessionId: 'ses_fork', btwDirectory: '/repo' });
        expect(state.messageQueueTarget?.sessionId).toBe('ses_fork');
        expect(state.parentMessageQueueTarget?.sessionId).toBe('ses_parent');
    });

    // Before the first question creates the fork there is nothing to queue for.
    test('a btw draft without a fork has no queue target', async () => {
        await render({ ...parentScope, isBtwActive: true, btwSessionId: null, btwDirectory: null });
        expect(state.messageQueueTarget).toBeNull();
    });
});
