import React, { act } from 'react';
import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { createRoot, type Root } from 'react-dom/client';

import { BtwTabPromoteAction } from './BtwTabPromoteButton';

describe('BtwTabPromoteAction', () => {
    let windowInstance: Window;
    let host: HTMLDivElement;
    let root: Root;
    let promoted: number;

    const render = async (promoting: boolean) => act(async () => {
        root.render(<BtwTabPromoteAction label="Keep as a separate session" promoting={promoting} onPromote={() => { promoted += 1; }} />);
    });
    const button = () => host.querySelector('button');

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
        promoted = 0;
    });

    afterEach(async () => {
        await act(async () => root.unmount());
        await windowInstance.happyDOM.close();
    });

    test('names the action and runs it on click', async () => {
        await render(false);
        expect(button()?.getAttribute('aria-label')).toBe('Keep as a separate session');

        await act(async () => button()?.click());

        expect(promoted).toBe(1);
    });

    // The button keeps its slot while the host answers, so the header does not shift under the pointer.
    test('keeps its slot and refuses a second click while promoting', async () => {
        await render(true);

        expect(button()?.disabled).toBe(true);
        expect(button()?.querySelector('.animate-spin')).not.toBeNull();

        await act(async () => button()?.click());

        expect(promoted).toBe(0);
    });
});
