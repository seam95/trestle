import { describe, expect, test } from 'bun:test';
import type { Session } from '@/lib/pi/model';

import { resolveChatPromptReadOnly } from './chatPromptReadOnly';
import { metadataAfterTakeOver } from '@/lib/sessionOperatorChild';

const session = (parentID?: string): Session => ({
    id: 'session',
    title: 'Session',
    projectID: 'project',
    directory: '/repo',
    parentID,
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 1, updated: 1 },
});

describe('resolveChatPromptReadOnly', () => {
    test('keeps a subagent session read-only', () => {
        expect(resolveChatPromptReadOnly(session('parent'), false)).toBe(true);
        expect(resolveChatPromptReadOnly(session('parent'), true)).toBe(true);
    });

    test('keeps operator workers read-only until Take over', () => {
        const worker: Session = {
            ...session(),
            metadata: { pialo: { kind: 'operator-child', parentID: 'parent' } },
        };

        expect(resolveChatPromptReadOnly(worker, false)).toBe(true);
        expect(resolveChatPromptReadOnly({ ...worker, parentID: 'parent' }, false)).toBe(true);
        expect(resolveChatPromptReadOnly({
            ...worker,
            metadata: metadataAfterTakeOver(worker.metadata ?? {}, 2),
        }, false)).toBe(false);
    });

    test('lets a subsession take prompts while keeping the surface read-only state', () => {
        const subsession: Session = { ...session('parent'), kind: 'subsession' };

        expect(resolveChatPromptReadOnly(subsession, false)).toBe(false);
        expect(resolveChatPromptReadOnly(subsession, true)).toBe(true);
    });

    test('preserves the surface read-only state for root sessions', () => {
        expect(resolveChatPromptReadOnly(session(), true)).toBe(true);
        expect(resolveChatPromptReadOnly(session(), false)).toBe(false);
    });

    test('keeps a session read through its parent\'s folder read-only', () => {
        expect(resolveChatPromptReadOnly(session('parent'), false, false)).toBe(true);
        expect(resolveChatPromptReadOnly(session(), false, false)).toBe(true);
    });
});
