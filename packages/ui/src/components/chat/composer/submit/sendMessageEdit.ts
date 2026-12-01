import type { WireSessionTreeNode } from '@pialo/contracts';
import { isIMECompositionEvent } from '@/lib/ime';

export function shouldSubmitMessageEdit(event: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'isComposing' | 'keyCode'>): boolean {
    return event.key === 'Enter' && !event.shiftKey && !isIMECompositionEvent(event);
}

export type MessageEditPosition = { status: 'draft' } | { status: 'rewound'; leafId: string | null };

interface MessageEditHost {
    readTree: () => Promise<{ tree: WireSessionTreeNode[]; leafId: string | null }>;
    navigate: (entryId: string, expectedLeafId: string | null) => Promise<{ cancelled: boolean }>;
    refresh: () => Promise<void>;
    send: () => Promise<void>;
    assertRuntime: () => void;
}

export async function sendMessageEdit(
    entryId: string,
    position: MessageEditPosition,
    host: MessageEditHost,
    onRewind: (position: Extract<MessageEditPosition, { status: 'rewound' }>) => void,
): Promise<'sent' | 'stale' | 'cancelled'> {
    const { tree, leafId } = await host.readTree();
    host.assertRuntime();
    if (position.status === 'rewound') {
        const byId = new Map(tree.map((entry) => [entry.id, entry]));
        let cursor = leafId;
        while (cursor !== position.leafId) {
            if (cursor === null) return 'stale';
            const node = byId.get(cursor);
            if (!node || (node.entryType !== 'model_change' && node.entryType !== 'thinking_level_change' && node.entryType !== 'session_info')) return 'stale';
            cursor = node.parentId;
        }
    } else {
        const byId = new Map(tree.map((entry) => [entry.id, entry]));
        let cursor = leafId;
        while (cursor && cursor !== entryId) cursor = byId.get(cursor)?.parentId ?? null;
        const entry = byId.get(entryId);
        if (cursor !== entryId || entry?.entryType !== 'message' || entry.role !== 'user') return 'stale';

        const result = await host.navigate(entryId, leafId);
        host.assertRuntime();
        if (result.cancelled) return 'cancelled';
        onRewind({ status: 'rewound', leafId: entry.parentId });
    }

    await host.refresh();
    host.assertRuntime();
    await host.send();
    return 'sent';
}
