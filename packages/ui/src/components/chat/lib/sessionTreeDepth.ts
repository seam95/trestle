import type { WireSessionTreeNode } from '@pialo/contracts';

export interface SessionBranchRow {
    node: WireSessionTreeNode;
    depth: number;
    active: boolean;
    current: boolean;
    branch: boolean;
    last: boolean;
    guides: boolean[];
}

export function projectSessionTree(tree: readonly WireSessionTreeNode[], leafId: string | null, showDetails = false): SessionBranchRow[] {
    const nodes = new Map(tree.map((node) => [node.id, node]));
    const children = new Map<string | null, WireSessionTreeNode[]>();
    for (const node of tree) {
        const parent = node.parentId && nodes.has(node.parentId) ? node.parentId : null;
        const siblings = children.get(parent) ?? [];
        siblings.push(node);
        children.set(parent, siblings);
    }
    const active = new Set<string>();
    let cursor = leafId;
    while (cursor && !active.has(cursor)) {
        active.add(cursor);
        cursor = nodes.get(cursor)?.parentId ?? null;
    }
    const visibleChildren = new Map<string | null, WireSessionTreeNode[]>();
    const stack: Array<{ node: WireSessionTreeNode; parent: string | null }> = (children.get(null) ?? [])
        .map((node) => ({ node, parent: null })).reverse();
    while (stack.length) {
        const item = stack.pop();
        if (!item) break;
        const descendants = children.get(item.node.id) ?? [];
        const visible = showDetails || (item.node.entryType === 'message' && (item.node.role === 'user' || (item.node.role === 'assistant' && Boolean(item.node.preview))))
            || descendants.length > 1;
        const parent = visible ? item.node.id : item.parent;
        if (visible) {
            const siblings = visibleChildren.get(item.parent) ?? [];
            siblings.push(item.node);
            visibleChildren.set(item.parent, siblings);
        }
        for (let i = descendants.length - 1; i >= 0; i--) {
            const node = descendants[i];
            if (node) stack.push({ node, parent });
        }
    }
    const visibleIds = new Set([...visibleChildren.values()].flat().map((node) => node.id));
    let currentId = leafId;
    while (currentId && !visibleIds.has(currentId)) currentId = nodes.get(currentId)?.parentId ?? null;
    const rows: SessionBranchRow[] = [];
    const roots = visibleChildren.get(null) ?? [];
    const pending: Array<Omit<SessionBranchRow, 'active' | 'current'>> = roots
        .map((node, index) => ({ node, depth: 0, branch: roots.length > 1, last: index === roots.length - 1, guides: [] })).reverse();
    while (pending.length) {
        const item = pending.pop();
        if (!item) break;
        rows.push({ ...item, active: active.has(item.node.id), current: item.node.id === currentId });
        const descendants = visibleChildren.get(item.node.id) ?? [];
        const split = descendants.length > 1;
        for (let i = descendants.length - 1; i >= 0; i--) {
            const node = descendants[i];
            if (!node) continue;
            pending.push({ node, depth: item.depth + Number(split), branch: split, last: i === descendants.length - 1,
                guides: split ? [...item.guides, !item.last && item.branch] : item.guides });
        }
    }
    return rows;
}
