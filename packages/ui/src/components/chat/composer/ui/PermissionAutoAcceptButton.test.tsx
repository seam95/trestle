import React, { act } from 'react';
import { describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';

type PermissionButtonRun = (input: {
    trigger: HTMLButtonElement;
    selected: string[];
}) => Promise<void>;

type RenderOptions = {
    isMobile?: boolean;
};

/**
 * Installs the DOM globals React and Base UI capture at import time, then
 * renders the footer control the way the composer does.
 */
const renderPermissionButton = async (run: PermissionButtonRun, options: RenderOptions = {}) => {
    const dom = new Window({ url: 'http://localhost' });
    const originals = new Map<string, PropertyDescriptor | undefined>();
    const globals = {
        window: dom,
        document: dom.document,
        navigator: dom.navigator,
        location: dom.location,
        localStorage: dom.localStorage,
        Element: dom.Element,
        HTMLElement: dom.HTMLElement,
        HTMLButtonElement: dom.HTMLButtonElement,
        Node: dom.Node,
        Event: dom.Event,
        KeyboardEvent: dom.KeyboardEvent,
        MouseEvent: dom.MouseEvent,
        PointerEvent: dom.PointerEvent,
        MutationObserver: dom.MutationObserver,
        ResizeObserver: dom.ResizeObserver,
        getComputedStyle: dom.getComputedStyle.bind(dom),
        requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
        cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
        IS_REACT_ACT_ENVIRONMENT: true,
    };
    for (const [name, value] of Object.entries(globals)) {
        originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
        Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    }

    const { createRoot } = await import('react-dom/client');
    const { I18nProvider } = await import('@/lib/i18n');
    const { PermissionAutoAcceptButton } = await import('./PermissionAutoAcceptButton');
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const selected: string[] = [];

    try {
        await act(async () => root.render(
            <I18nProvider>
                <PermissionAutoAcceptButton
                    triggerClassName="h-6"
                    isMobile={options.isMobile ?? false}
                    isInteractive
                    permissionMode="ask"
                    onSelectPermissionMode={(mode) => selected.push(mode)}
                />
            </I18nProvider>,
        ));
        const trigger = container.querySelector<HTMLButtonElement>('button');
        if (!trigger) throw new Error('Missing permission trigger');
        await run({ trigger, selected });
    } finally {
        await act(async () => root.unmount());
        await dom.happyDOM.abort();
        for (const [name, descriptor] of originals) {
            if (descriptor) Object.defineProperty(globalThis, name, descriptor);
            else Reflect.deleteProperty(globalThis, name);
        }
    }
};

const press = (target: EventTarget, event: 'mousedown' | 'mouseup' | 'click') => {
    target.dispatchEvent(new MouseEvent(event, { bubbles: true, cancelable: true, button: 0 }));
};

const openMenu = async (trigger: HTMLButtonElement) => {
    await act(async () => {
        const pointerInit: PointerEventInit = { bubbles: true, cancelable: true, button: 0, pointerId: 1, pointerType: 'mouse' };
        trigger.dispatchEvent(new PointerEvent('pointerdown', pointerInit));
        press(trigger, 'mousedown');
        trigger.dispatchEvent(new PointerEvent('pointerup', pointerInit));
        press(trigger, 'mouseup');
        press(trigger, 'click');
    });
};

describe('PermissionAutoAcceptButton', () => {
    test('shows the current mode by name and marks it in the menu', async () => {
        await renderPermissionButton(async ({ trigger }) => {
            expect(trigger.textContent).toBe('Ask every time');
            expect(trigger.getAttribute('aria-label')).toBe('Permissions: ask every time');

            await openMenu(trigger);

            const items = [...document.querySelectorAll<HTMLElement>('[data-slot="dropdown-menu-radio-item"]')];
            expect(items.map((item) => item.textContent)).toEqual(['Ask every time', 'Accept everything']);
            expect(items.map((item) => item.getAttribute('aria-checked'))).toEqual(['true', 'false']);
        });
    });

    test('choosing Accept everything hands the mode to the composer', async () => {
        await renderPermissionButton(async ({ trigger, selected }) => {
            await openMenu(trigger);

            const auto = [...document.querySelectorAll<HTMLElement>('[data-slot="dropdown-menu-radio-item"]')]
                .find((item) => item.textContent === 'Accept everything');
            if (!auto) throw new Error('Missing the accept-everything item');

            await act(async () => {
                press(auto, 'mousedown');
                press(auto, 'mouseup');
                press(auto, 'click');
            });

            expect(selected).toEqual(['auto']);
        });
    });

    test('on a phone the control opens a sheet and applies the picked mode', async () => {
        await renderPermissionButton(async ({ trigger, selected }) => {
            await act(async () => trigger.click());

            const sheet = document.querySelector<HTMLElement>('[role="dialog"]');
            expect(sheet?.textContent).toContain('Ask every time');
            expect(sheet?.textContent).toContain('Accept everything');

            const auto = [...(sheet?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
                .find((item) => item.textContent === 'Accept everything');
            if (!auto) throw new Error('Missing the accept-everything row');

            await act(async () => auto.click());

            expect(selected).toEqual(['auto']);
        }, { isMobile: true });
    });
});
