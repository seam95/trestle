import { isInvisibleText } from '@/lib/invisibleText';
import { getLastConversationRecord, type AssistantMessage } from '@/lib/pi/model';
import type { ChatMessageEntry, TurnRecord } from './types';

export function getTurnsWithLaterAssistant(turns: readonly TurnRecord[]): Set<string> {
    const retired = new Set<string>();
    let hasLaterAssistant = false;
    for (let index = turns.length - 1; index >= 0; index--) {
        const turn = turns[index];
        if (hasLaterAssistant) retired.add(turn.turnId);
        hasLaterAssistant ||= turn.assistantMessages.length > 0;
    }
    return retired;
}

const isRetryError = (error: AssistantMessage['error']): boolean => (
    error !== undefined && (error.name === 'SessionRetry' || error.type === 'SessionRetry')
);

export function isInterruptedTurnOutcome(
    outcome: TurnRecord['outcome'],
    lastAssistant: AssistantMessage | undefined,
): boolean {
    return outcome === 'failed' || outcome === 'interrupted' || (!outcome && lastAssistant !== undefined && (
        (lastAssistant.error !== undefined && !isRetryError(lastAssistant.error))
        || lastAssistant.finish === 'error'
        || lastAssistant.finish === 'length'
        || (lastAssistant.finish === 'unknown' && lastAssistant.time.completed !== undefined)
    ));
}

export function getLiveFinalMessage(messages: readonly ChatMessageEntry[]): ChatMessageEntry | undefined {
    const last = getLastConversationRecord(messages);
    return last?.info.role === 'assistant' && last.info.finish === 'stop'
        && last.parts.some((part) => part.type === 'text' && !isInvisibleText(part.text))
        ? last : undefined;
}

export function hasFoldableTurnContent(
    turn: TurnRecord,
    showReasoning: boolean,
    finalMessage: ChatMessageEntry | undefined,
): boolean {
    for (const message of turn.assistantMessages) {
        const isFinalMessage = message === finalMessage;
        for (const part of message.parts) {
            if (part.type === 'tool') return true;
            if (part.type === 'reasoning' && showReasoning && !isInvisibleText(part.text)) return true;
            if (isFinalMessage) continue;
            if (part.type === 'text' && !isInvisibleText(part.text)) return true;
            if (part.type === 'file') return true;
        }
    }
    return false;
}
