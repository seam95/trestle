import { expect, test } from 'bun:test';
import { sendMessageEdit, shouldSubmitMessageEdit } from './sendMessageEdit';

test('does not submit when Enter confirms an IME candidate', () => {
    expect(shouldSubmitMessageEdit({ key: 'Enter', shiftKey: false, isComposing: false, keyCode: 229 })).toBe(false);
    expect(shouldSubmitMessageEdit({ key: 'Enter', shiftKey: false, isComposing: true, keyCode: 13 })).toBe(false);
    expect(shouldSubmitMessageEdit({ key: 'Enter', shiftKey: false, isComposing: false, keyCode: 13 })).toBe(true);
    expect(shouldSubmitMessageEdit({ key: 'Enter', shiftKey: true, isComposing: false, keyCode: 13 })).toBe(false);
});

const user = { id: 'user', parentId: 'prefix', entryType: 'message', role: 'user', isLeaf: false };
const answer = { id: 'answer', parentId: 'user', entryType: 'message', role: 'assistant', isLeaf: true };
const prefix = { id: 'prefix', parentId: null, entryType: 'message', role: 'assistant', isLeaf: false };

function fixture() {
    let leaf: string | null = 'answer';
    const events: string[] = [];
    return {
        events,
        changeBranch: () => { leaf = 'other'; },
        readTree: async () => ({ tree: [prefix, user, answer], leafId: leaf }),
        navigate: async (id: string) => {
            events.push(`navigate:${id}`);
            leaf = 'prefix';
            return { cancelled: false };
        },
        refresh: async () => { events.push('refresh'); },
        send: async () => { events.push('send'); },
        assertRuntime: () => {},
    };
}

test('reloads the rewound transcript before sending the edit', async () => {
    const host = fixture();
    expect(await sendMessageEdit('user', { status: 'draft' }, host, () => {})).toBe('sent');
    expect(host.events).toEqual(['navigate:user', 'refresh', 'send']);
});

test('keeps the draft when a tree hook cancels navigation', async () => {
    const host = fixture();
    const result = await sendMessageEdit('user', { status: 'draft' }, {
        ...host, navigate: async () => ({ cancelled: true }),
    }, () => {});
    expect(result).toBe('cancelled');
    expect(host.events).toEqual([]);
});

test('retries a failed send at the same branch point without rewinding twice', async () => {
    const host = fixture();
    const landed: Array<{ status: 'rewound'; leafId: string | null }> = [];
    await expect(sendMessageEdit('user', { status: 'draft' }, {
        ...host, send: async () => { throw new Error('Send failed'); },
    }, (state) => landed.push(state))).rejects.toThrow('Send failed');
    expect(landed).toEqual([{ status: 'rewound', leafId: 'prefix' }]);
    expect(await sendMessageEdit('user', landed[0]!, host, () => {})).toBe('sent');
    expect(host.events).toEqual(['navigate:user', 'refresh', 'refresh', 'send']);
});

test('retries after a failed send added a model change', async () => {
    const host = fixture();
    const metadata = { id: 'model', parentId: 'prefix', entryType: 'model_change', isLeaf: true };
    const result = await sendMessageEdit('user', { status: 'rewound', leafId: 'prefix' }, {
        ...host, readTree: async () => ({ tree: [prefix, user, answer, metadata], leafId: 'model' }),
    }, () => {});
    expect(result).toBe('sent');
    expect(host.events).toEqual(['refresh', 'send']);
});

test('does not send if loading the rewound transcript fails', async () => {
    const host = fixture();
    const landed: Array<{ status: 'rewound'; leafId: string | null }> = [];
    await expect(sendMessageEdit('user', { status: 'draft' }, {
        ...host, refresh: async () => { throw new Error('History unavailable'); },
    }, (state) => landed.push(state))).rejects.toThrow('History unavailable');
    expect(landed).toEqual([{ status: 'rewound', leafId: 'prefix' }]);
    expect(host.events).toEqual(['navigate:user']);
});

test('rejects an edit if the active branch no longer contains its message', async () => {
    const host = fixture();
    host.changeBranch();
    expect(await sendMessageEdit('user', { status: 'draft' }, host, () => {})).toBe('stale');
    expect(host.events).toEqual([]);
});
