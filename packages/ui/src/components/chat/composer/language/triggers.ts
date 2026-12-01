
import {
    getFileMentionAutocompleteQuery,
    type FileMentionAutocompleteInputSource,
} from '../../fileMentionAutocompleteState';
import { matchEmojiTrigger } from '@/lib/emoji/shortcodes';

export type AutocompleteKind = 'command' | 'snippet' | 'mention' | 'emoji';

export interface AutocompleteTrigger {
    kind: AutocompleteKind;
    query: string;
    inline?: boolean;
}

export interface SlashCompletionMatch {
    start: number;
    end: number;
    query: string;
}

export interface TriggerContext {
    inputMode: 'normal' | 'shell';
    mentionsEnabled?: boolean;
    inputSource?: FileMentionAutocompleteInputSource;
    insertedText?: string;
    mentionContinuesPastSpace?: (query: string) => boolean;
    mentionIsCompleted?: (start: number) => boolean;
}

const isWhitespace = (character: string | undefined): boolean => (
    character === undefined || /\s/.test(character)
);

export function matchSlashCompletion(
    value: string,
    cursorPosition: number,
): SlashCompletionMatch | null {
    if (cursorPosition <= 0 || cursorPosition > value.length) return null;

    const slashIndex = value.lastIndexOf('/', cursorPosition - 1);
    if (slashIndex === -1) return null;
    if (!isWhitespace(value[slashIndex - 1])) return null;

    const query = value.slice(slashIndex + 1, cursorPosition);
    if (/\s/.test(query)) return null;

    const atMessageStart = slashIndex === 0;
    if (!atMessageStart && !value.startsWith('/skill:', slashIndex)) return null;

    let end = cursorPosition;
    while (end < value.length && !isWhitespace(value[end])) end += 1;

    return { start: slashIndex, end, query };
}

export function resolveAutocompleteTrigger(
    value: string,
    cursorPosition: number,
    context: TriggerContext,
): AutocompleteTrigger | null {
    if (context.inputMode === 'shell') return null;

    const slash = matchSlashCompletion(value, cursorPosition);
    if (slash) {
        const trigger: AutocompleteTrigger = { kind: 'command', query: slash.query };
        if (slash.start > 0) trigger.inline = true;
        return trigger;
    }

    return matchMention(value, cursorPosition, context)
        ?? matchEmoji(value, cursorPosition, context);
}

function matchEmoji(value: string, cursorPosition: number, context: TriggerContext): AutocompleteTrigger | null {
    if (context.inputSource === 'paste') return null;
    const query = matchEmojiTrigger(value, cursorPosition);
    return query === null ? null : { kind: 'emoji', query };
}

function matchMention(
    value: string,
    cursorPosition: number,
    context: TriggerContext,
): AutocompleteTrigger | null {
    if (context.mentionsEnabled === false) return null;
    const query = getFileMentionAutocompleteQuery({
        value,
        cursorPosition,
        inputSource: context.inputSource,
        insertedText: context.insertedText,
        continuesPastSpace: context.mentionContinuesPastSpace,
        isCompleted: context.mentionIsCompleted,
    });
    return query === null ? null : { kind: 'mention', query };
}
