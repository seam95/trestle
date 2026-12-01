import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import type { LatestReply, LatestReplyRecord } from '@/lib/messages/latestReply';
import { useAutoReadAloud, type AutoReadAloudOptions } from './useAutoReadAloud';

let root: Root | null = null;
let host: HTMLElement;
const Probe: React.FC<AutoReadAloudOptions> = (props) => {
    useAutoReadAloud(props);
    return null;
};

const reply = (messageId: string, text = `Text of ${messageId}`): LatestReply => ({ messageId, text });

const completedRecord = (id: string, text: string): LatestReplyRecord => ({
    info: {
        id,
        role: 'assistant',
        sessionID: 'ses_1',
        time: { created: 1, completed: 2 },
        agent: 'build',
        providerID: 'anthropic',
        modelID: 'claude-opus-4-1',
        finish: 'stop',
    },
    parts: [{ id: `${id}-part`, sessionID: 'ses_1', messageID: id, type: 'text', text }],
});

const recorder = () => {
    const calls: string[] = [];
    return {
        calls,
        play: async (text: string): Promise<void> => {
            calls.push(text);
        },
    };
};

type MountOptions = Omit<AutoReadAloudOptions, 'history' | 'olderCompletedReplyIds'> & Partial<Pick<AutoReadAloudOptions, 'history' | 'olderCompletedReplyIds'>>;

const mount = (props: MountOptions) => act(async () => root?.render(<Probe history={[]} olderCompletedReplyIds={new Set()} {...props} />));

beforeEach(() => {
    const dom = new Window({ url: 'http://localhost' });
    Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: dom });
    Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: dom.document });
    Object.defineProperty(globalThis, 'navigator', { configurable: true, writable: true, value: dom.navigator });
    Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, writable: true, value: true });
    host = document.createElement('div');
    root = createRoot(host);
});

afterEach(() => {
    act(() => root?.unmount());
    root = null;
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'document');
    Reflect.deleteProperty(globalThis, 'navigator');
});

describe('useAutoReadAloud', () => {
    const setVisible = (visible: boolean) => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: visible ? 'visible' : 'hidden' });
        document.dispatchEvent(new window.Event('visibilitychange'));
    };

    test('web and desktop keep claiming and preparing replies in a hidden document', async () => {
        const claims: string[] = [];
        const guards: Array<() => boolean> = [];
        const claim = async (id: string) => { claims.push(id); return true; };
        const play: AutoReadAloudOptions['play'] = async (_text, options) => {
            if (options?.canStart) guards.push(options.canStart);
        };
        const props = { sessionKey: 'ses_1', ready: true, sessionIsActive: true, reply: null, enabled: true, play, claim };
        await mount(props);
        setVisible(false);
        await mount({ ...props, reply: reply('background') });
        expect(claims).toEqual(['background']);
        expect(guards[0]()).toBe(true);
        setVisible(true);
        setVisible(false);
        expect(guards[0]()).toBe(true);
    });

    test('web and desktop allow a pending claim to finish after a background round trip', async () => {
        const { calls, play } = recorder();
        let resolveClaim: (claimed: boolean) => void = () => {};
        const claim = () => new Promise<boolean>((resolve) => { resolveClaim = resolve; });
        const props = { sessionKey: 'ses_1', ready: true, sessionIsActive: true, reply: null, enabled: true, play, claim };
        await mount(props);
        await mount({ ...props, reply: reply('pending') });
        setVisible(false);
        setVisible(true);
        await act(async () => resolveClaim(true));
        expect(calls).toEqual(['Text of pending']);
    });

    test('session changes and disabling auto-read invalidate preparation', async () => {
        const guards: Array<() => boolean> = [];
        const play: AutoReadAloudOptions['play'] = async (_text, options) => {
            if (options?.canStart) guards.push(options.canStart);
        };
        const props = { sessionKey: 'ses_1', ready: true, sessionIsActive: true, reply: null, enabled: true, play };
        await mount(props);
        await mount({ ...props, reply: reply('preparing') });
        await mount({ ...props, reply: reply('preparing'), enabled: false });
        await mount({ ...props, reply: reply('preparing'), enabled: true });
        expect(guards[0]()).toBe(false);
        await mount({ ...props, reply: reply('next') });
        await mount({ ...props, sessionKey: 'ses_2' });
        await mount({ ...props, reply: reply('next') });
        expect(guards[1]()).toBe(false);
    });
    test('a reply already present at mount is the baseline, not speech', async () => {
        const { calls, play } = recorder();

        await mount({ sessionKey: 'ses_1', ready: true, sessionIsActive: true, reply: reply('a1'), enabled: true, play });
        expect(calls).toEqual([]);

        await mount({ sessionKey: 'ses_1', ready: true, sessionIsActive: true, reply: reply('a1'), enabled: true, play });
        expect(calls).toEqual([]);
    });

    test('reads a reply completed after the surface watched the turn run', async () => {
        const { calls, play } = recorder();

        await mount({ sessionKey: 'ses_1', ready: true, sessionIsActive: true, reply: reply('a1'), enabled: true, play });
        await mount({ sessionKey: 'ses_1', ready: true, sessionIsActive: false, reply: reply('a2', 'Second answer'), enabled: true, play });

        expect(calls).toEqual(['Second answer']);
    });

    test('reads the same reply once', async () => {
        const { calls, play } = recorder();

        await mount({ sessionKey: 'ses_1', ready: true, sessionIsActive: true, reply: null, enabled: true, play });
        await mount({ sessionKey: 'ses_1', ready: true, sessionIsActive: false, reply: reply('a1'), enabled: true, play });
        await mount({ sessionKey: 'ses_1', ready: true, sessionIsActive: false, reply: reply('a1'), enabled: true, play });

        expect(calls).toEqual(['Text of a1']);
    });

    test('reverting to an answer that was already read does not read it again', async () => {
        const { calls, play } = recorder();

        await mount({ sessionKey: 'ses_1', ready: true, sessionIsActive: true, reply: null, enabled: true, play });
        await mount({ sessionKey: 'ses_1', ready: true, sessionIsActive: false, reply: reply('a1', 'First answer'), enabled: true, play });
        await mount({ sessionKey: 'ses_1', ready: true, sessionIsActive: true, reply: reply('a1'), enabled: true, play });
        await mount({ sessionKey: 'ses_1', ready: true, sessionIsActive: false, reply: reply('a2', 'Second answer'), enabled: true, play });
        expect(calls).toEqual(['First answer', 'Second answer']);

        // Trimming the later turn makes the earlier answer the latest reply
        // again, with no new turn behind it.
        await mount({ sessionKey: 'ses_1', ready: true, sessionIsActive: false, reply: reply('a1', 'First answer'), enabled: true, play });
        expect(calls).toEqual(['First answer', 'Second answer']);
    });

    test('trimming back to an older answer in history does not read it', async () => {
        const { calls, play } = recorder();
        const history = [completedRecord('a1', 'First answer'), completedRecord('a2', 'Second answer')];

        await mount({ sessionKey: 'ses_1', ready: true, sessionIsActive: true, reply: reply('a2', 'Second answer'), history, enabled: true, play });
        await mount({ sessionKey: 'ses_1', ready: true, sessionIsActive: false, reply: reply('a1', 'First answer'), history: history.slice(0, 1), enabled: true, play });

        expect(calls).toEqual([]);
    });

    test('trimming to an answer from a later history page never claims it or blocks a new answer', async () => {
        const { calls, play } = recorder();
        const claims: string[] = [];
        const claim = async (id: string) => { claims.push(id); return true; };
        const history = [completedRecord('a2', 'Second answer')];
        const props = { sessionKey: 'ses_1', ready: true, enabled: true, play, claim };

        await mount({ ...props, sessionIsActive: false, reply: reply('a2'), history });
        await mount({ ...props, sessionIsActive: true, reply: reply('a2'), history });
        const older = completedRecord('a1', 'Older answer');
        const olderCompletedReplyIds = new Set(['a1']);
        await mount({ ...props, sessionIsActive: true, reply: reply('a2'), history: [older, ...history], olderCompletedReplyIds });
        await mount({ ...props, sessionIsActive: false, reply: reply('a1', 'Older answer'), history: [older], olderCompletedReplyIds });
        expect(claims).toEqual([]);
        expect(calls).toEqual([]);

        await mount({ ...props, sessionIsActive: true, reply: null, history: [older], olderCompletedReplyIds });
        await mount({ ...props, sessionIsActive: false, reply: reply('a3', 'New answer'), history: [older, completedRecord('a3', 'New answer')], olderCompletedReplyIds });
        expect(claims).toEqual(['a3']);
        expect(calls).toEqual(['New answer']);
    });

    test('history in the baseline does not block the next answer', async () => {
        const { calls, play } = recorder();
        const first = [completedRecord('a1', 'First answer')];

        await mount({ sessionKey: 'ses_1', ready: true, sessionIsActive: false, reply: reply('a1', 'First answer'), history: first, enabled: true, play });
        await mount({ sessionKey: 'ses_1', ready: true, sessionIsActive: true, reply: reply('a1', 'First answer'), history: first, enabled: true, play });
        await mount({
            sessionKey: 'ses_1',
            ready: true,
            sessionIsActive: false,
            reply: reply('a2', 'Second answer'),
            history: [...first, completedRecord('a2', 'Second answer')],
            enabled: true,
            play,
        });

        expect(calls).toEqual(['Second answer']);
    });

    test('a reply that arrives while auto-read is off is not spoken when it is turned on', async () => {
        const { calls, play } = recorder();

        await mount({ sessionKey: 'ses_1', ready: true, sessionIsActive: true, reply: reply('a1'), enabled: false, play });
        await mount({ sessionKey: 'ses_1', ready: true, sessionIsActive: false, reply: reply('a2'), enabled: false, play });
        await mount({ sessionKey: 'ses_1', ready: true, sessionIsActive: false, reply: reply('a2'), enabled: true, play });
        expect(calls).toEqual([]);

        await mount({ sessionKey: 'ses_1', ready: true, sessionIsActive: true, reply: reply('a3', 'Third answer'), enabled: true, play });
        expect(calls).toEqual(['Third answer']);
    });

    test('a session that was never seen running does not speak its history', async () => {
        const { calls, play } = recorder();

        await mount({ sessionKey: 'ses_1', ready: true, sessionIsActive: false, reply: reply('a1'), enabled: true, play });
        await mount({ sessionKey: 'ses_1', ready: true, sessionIsActive: false, reply: reply('a2'), enabled: true, play });

        expect(calls).toEqual([]);
    });

    test('a session switch starts a baseline on the new session', async () => {
        const { calls, play } = recorder();

        await mount({ sessionKey: 'ses_1', ready: true, sessionIsActive: true, reply: reply('a1'), enabled: true, play });
        await mount({ sessionKey: 'ses_2', ready: false, sessionIsActive: false, reply: null, enabled: true, play });
        await mount({ sessionKey: 'ses_2', ready: true, sessionIsActive: false, reply: reply('b1'), enabled: true, play });
        expect(calls).toEqual([]);

        await mount({ sessionKey: 'ses_2', ready: true, sessionIsActive: true, reply: reply('b2', 'New session answer'), enabled: true, play });
        expect(calls).toEqual(['New session answer']);

        await mount({ sessionKey: 'ses_1', ready: true, sessionIsActive: false, reply: reply('a1'), enabled: true, play });
        expect(calls).toEqual(['New session answer']);
    });

    test('history is not a baseline until the message load reports ready', async () => {
        const { calls, play } = recorder();

        await mount({ sessionKey: 'ses_1', ready: false, sessionIsActive: true, reply: reply('a1'), enabled: true, play });
        await mount({ sessionKey: 'ses_1', ready: true, sessionIsActive: true, reply: reply('a1'), enabled: true, play });
        expect(calls).toEqual([]);

        await mount({ sessionKey: 'ses_1', ready: true, sessionIsActive: false, reply: reply('a2', 'Loaded answer'), enabled: true, play });
        expect(calls).toEqual(['Loaded answer']);
    });

    test('a mid-turn mount reads the answer that completes later', async () => {
        const { calls, play } = recorder();

        await mount({ sessionKey: 'ses_1', ready: true, sessionIsActive: true, reply: null, enabled: true, play });
        await mount({ sessionKey: 'ses_1', ready: true, sessionIsActive: false, reply: reply('a1', 'Just finished'), enabled: true, play });

        expect(calls).toEqual(['Just finished']);
    });
});
