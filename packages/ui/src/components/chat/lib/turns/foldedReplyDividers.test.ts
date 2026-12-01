import { describe, expect, test } from 'bun:test';
import type { AssistantMessage, Part, TextPart, ToolPart } from '@/lib/pi/model';
import {
    FOLDED_FILES_DIVIDER_PART_ID,
    foldedDividerKey,
    getFoldedReplyGroups,
} from './foldedReplyDividers';
import type { ChatMessageEntry } from './types';

const textPart = (id: string, text: string): TextPart => ({
    type: 'text', id, text, sessionID: 'session', messageID: 'message', time: { start: 1, end: 2 },
});

const readPart = (id: string): ToolPart => ({
    type: 'tool', tool: 'read', id, callID: id, sessionID: 'session', messageID: 'message',
    state: { status: 'completed', input: {}, output: '', metadata: {}, time: { start: 1, end: 2 } },
});

const filePart = (id: string): Part => ({
    type: 'file', id, sessionID: 'session', messageID: 'message',
    mime: 'text/plain', filename: `${id}.txt`, url: `file:///${id}.txt`,
});

const assistant = (id: string, parts: Part[]): ChatMessageEntry => {
    const info: AssistantMessage = {
        id, sessionID: 'session', role: 'assistant', time: { created: 2, completed: 3 },
        modelID: 'model', providerID: 'provider', agent: 'build',
        cost: 0, tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }, finish: 'tool-calls',
    };
    return { info, parts };
};

const groupsOf = (messages: ChatMessageEntry[]) => getFoldedReplyGroups({ assistantMessages: messages }, true);

const partIds = (group: { messages: readonly ChatMessageEntry[] } | undefined): string[] => (
    group?.messages.flatMap((message) => message.parts.map((part) => part.id)) ?? []
);

describe('getFoldedReplyGroups', () => {
    test('keeps every step in leading when the turn has no visible content', () => {
        const groups = groupsOf([assistant('m0', [readPart('read0')]), assistant('m1', [readPart('read1')])]);
        expect(groups.lastVisibleContent).toBeNull();
        expect(groups.trailing).toBeUndefined();
        expect(groups.beforeReplies.size).toBe(0);
        expect(partIds(groups.leading)).toEqual(['read0', 'read1']);
    });

    test('splits steps across messages at each visible content anchor', () => {
        const groups = groupsOf([
            assistant('m0', [readPart('read0')]),
            assistant('m1', [textPart('a', 'A'), readPart('read1')]),
            assistant('m2', [textPart('b', 'B'), readPart('read2')]),
        ]);
        expect(groups.lastVisibleContent).toEqual({ messageId: 'm2', partId: 'b' });
        expect(partIds(groups.leading)).toEqual(['read0']);
        expect(partIds(groups.beforeReplies.get(foldedDividerKey('m2', 'b')))).toEqual(['read1']);
        expect(partIds(groups.trailing)).toEqual(['read2']);
    });

    test('splits multiple contents inside one message', () => {
        const groups = groupsOf([assistant('m', [
            textPart('a', 'A'), readPart('read1'), textPart('b', 'B'), readPart('read2'),
        ])]);
        expect(groups.leading).toBeUndefined();
        expect(groups.lastVisibleContent).toEqual({ messageId: 'm', partId: 'b' });
        expect(partIds(groups.beforeReplies.get(foldedDividerKey('m', 'b')))).toEqual(['read1']);
        expect(partIds(groups.trailing)).toEqual(['read2']);
    });

    test('uses the file attachment as a visible content anchor', () => {
        const groups = groupsOf([
            assistant('m0', [readPart('read0'), filePart('f0')]),
            assistant('m1', [filePart('f1')]),
        ]);
        expect(groups.lastVisibleContent).toEqual({ messageId: 'm1', partId: FOLDED_FILES_DIVIDER_PART_ID });
        expect(partIds(groups.leading)).toEqual(['read0']);
        expect(groups.beforeReplies.size).toBe(0);
        expect(groups.trailing).toBeUndefined();
    });

    test('keeps steps after a content anchor as the trailing group', () => {
        const groups = groupsOf([assistant('m', [textPart('a', 'A'), readPart('read1')])]);
        expect(groups.lastVisibleContent).toEqual({ messageId: 'm', partId: 'a' });
        expect(groups.leading).toBeUndefined();
        expect(partIds(groups.trailing)).toEqual(['read1']);
    });

    test('anchors a file at its own position so a later text owns its segment', () => {
        const groups = groupsOf([assistant('m', [filePart('f'), readPart('read1'), textPart('a', 'A')])]);
        expect(groups.lastVisibleContent).toEqual({ messageId: 'm', partId: 'a' });
        expect(groups.leading).toBeUndefined();
        expect(partIds(groups.beforeReplies.get(foldedDividerKey('m', 'a')))).toEqual(['read1']);
        expect(groups.trailing).toBeUndefined();
    });

    test('keeps steps after a file in the trailing group', () => {
        const groups = groupsOf([assistant('m', [
            textPart('a', 'A'), readPart('read1'), filePart('f'), readPart('read2'),
        ])]);
        expect(groups.lastVisibleContent).toEqual({ messageId: 'm', partId: FOLDED_FILES_DIVIDER_PART_ID });
        expect(partIds(groups.beforeReplies.get(foldedDividerKey('m', FOLDED_FILES_DIVIDER_PART_ID)))).toEqual(['read1']);
        expect(partIds(groups.trailing)).toEqual(['read2']);
    });
});
