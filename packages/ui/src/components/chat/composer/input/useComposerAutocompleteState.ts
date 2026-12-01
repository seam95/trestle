import React from 'react';
import type { FileMentionHandle } from '../../FileMentionAutocomplete';
import type { CommandAutocompleteHandle } from '../../CommandAutocomplete';
import type { EmojiAutocompleteHandle } from '@/components/emoji/EmojiAutocomplete';
import { type AutocompleteKind } from '../../composer/language/triggers';
import { MentionCompletionState } from '../../composer/state/mentionCompletion';



export function useComposerAutocompleteState() {
    const [openAutocomplete, setOpenAutocomplete] = React.useState<AutocompleteKind | null>(null);

    const [autocompleteQuery, setAutocompleteQuery] = React.useState('');

    const [autocompleteInline, setAutocompleteInline] = React.useState(false);

    const closeAutocomplete = React.useCallback(() => {
        setOpenAutocomplete(null);
        setAutocompleteInline(false);
    }, []);
    const [mentionCompletion] = React.useState(() => new MentionCompletionState());

    const completingMentionRef = React.useRef(false);
    const mentionRef = React.useRef<FileMentionHandle>(null);

    const commandRef = React.useRef<CommandAutocompleteHandle>(null);

    const emojiRef = React.useRef<EmojiAutocompleteHandle>(null);

    return {
    openAutocomplete, setOpenAutocomplete, autocompleteQuery, setAutocompleteQuery,
    autocompleteInline, setAutocompleteInline,
    closeAutocomplete,
    mentionCompletion, completingMentionRef, mentionRef, commandRef, emojiRef,
    };
}
