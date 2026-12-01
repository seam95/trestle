import { isInvisibleText } from '@/lib/invisibleText';
import { isSessionNoticePart } from '@/lib/chat/session-notices';
import type { Part } from '@/lib/pi/model';
import { filterVisibleParts } from '../../message/partUtils';
import { isShownInPlace } from '@/lib/pi/tools';
import { isStandaloneTool } from '../../message/parts/toolRenderUtils';
import { isToolRowShown } from './activityRows';
import { summarizeLiveActivity, type LiveActivitySummary } from './liveActivitySummary';
import { FOLDED_FILES_DIVIDER_PART_ID, isReplyOnlyVisiblePart } from './replyOnlyParts';
import type { ChatMessageEntry, TurnRecord } from './types';

export { FOLDED_FILES_DIVIDER_PART_ID } from './replyOnlyParts';

export const foldedDividerKey = (messageId: string, partId: string): string => `${messageId}:${partId}`;

const isFoldedActivityPart = (part: Part, showReasoningTraces: boolean): boolean => {
    if (part.type === 'tool') {
        return !isStandaloneTool(part.tool) && !isSessionNoticePart(part) && !isShownInPlace(part.tool, part.state) && isToolRowShown(part);
    }
    return showReasoningTraces && part.type === 'reasoning' && !isInvisibleText(part.text);
};

export type FoldedActivityGroup = {
    summary: LiveActivitySummary;
    messages: readonly ChatMessageEntry[];
};

export type VisibleContentAnchor = {
    messageId: string;
    partId: string;
};

export type FoldedReplyGroups = {
    beforeReplies: ReadonlyMap<string, FoldedActivityGroup>;
    leading: FoldedActivityGroup | undefined;
    trailing: FoldedActivityGroup | undefined;
    lastVisibleContent: VisibleContentAnchor | null;
};

const computeFoldedReplyGroups = (
    assistantMessages: readonly ChatMessageEntry[],
    showReasoningTraces: boolean,
): FoldedReplyGroups => {
    const beforeReplies = new Map<string, FoldedActivityGroup>();
    const pendingByMessage = new Map<string, ChatMessageEntry>();
    let leading: FoldedActivityGroup | undefined;
    let hasSeenVisibleReply = false;
    let lastVisibleContent: VisibleContentAnchor | null = null;

    const takePending = (): FoldedActivityGroup | undefined => {
        if (pendingByMessage.size === 0) return undefined;
        const messages = [...pendingByMessage.values()];
        pendingByMessage.clear();
        let summary: LiveActivitySummary | undefined;
        return {
            messages,
            get summary() { return summary ??= summarizeLiveActivity(messages); },
        };
    };

    const encounterReply = (messageId: string, partId: string) => {
        const group = takePending();
        lastVisibleContent = { messageId, partId };
        if (hasSeenVisibleReply) {
            if (group) beforeReplies.set(foldedDividerKey(messageId, partId), group);
        } else {
            leading = group;
            hasSeenVisibleReply = true;
        }
    };

    for (const message of assistantMessages) {
        const parts = filterVisibleParts(message.parts, { includeReasoning: showReasoningTraces });

        for (const part of parts) {
            if (part.type === 'file') {
                encounterReply(message.info.id, FOLDED_FILES_DIVIDER_PART_ID);
                continue;
            }
            if (isReplyOnlyVisiblePart(part)) {
                encounterReply(message.info.id, part.id);
                continue;
            }
            if (!isFoldedActivityPart(part, showReasoningTraces)) continue;
            let bucket = pendingByMessage.get(message.info.id);
            if (!bucket) {
                bucket = { info: message.info, parts: [] };
                pendingByMessage.set(message.info.id, bucket);
            }
            bucket.parts.push(part);
        }
    }

    const trailing = takePending();
    return hasSeenVisibleReply
        ? { beforeReplies, leading, trailing, lastVisibleContent }
        : { beforeReplies, leading: trailing, trailing: undefined, lastVisibleContent };
};

const cacheWithReasoning = new WeakMap<readonly ChatMessageEntry[], FoldedReplyGroups>();
const cacheWithoutReasoning = new WeakMap<readonly ChatMessageEntry[], FoldedReplyGroups>();

export const getFoldedReplyGroups = (
    turn: Pick<TurnRecord, 'assistantMessages'>,
    showReasoningTraces: boolean,
): FoldedReplyGroups => {
    const cache = showReasoningTraces ? cacheWithReasoning : cacheWithoutReasoning;
    const cached = cache.get(turn.assistantMessages);
    if (cached) return cached;
    const result = computeFoldedReplyGroups(turn.assistantMessages, showReasoningTraces);
    cache.set(turn.assistantMessages, result);
    return result;
};
