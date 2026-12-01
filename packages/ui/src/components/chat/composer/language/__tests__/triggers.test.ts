import { describe, expect, test } from 'bun:test';

import { matchSlashCompletion, resolveAutocompleteTrigger, type TriggerContext } from '../triggers';

const normal: TriggerContext = { inputMode: 'normal' };

/** Resolve with the caret placed at the `|` marker in `text`. */
const at = (text: string, context: TriggerContext = normal) => {
    const cursor = text.indexOf('|');
    if (cursor === -1) throw new Error('caret marker `|` missing');
    return resolveAutocompleteTrigger(text.replace('|', ''), cursor, context);
};

const rangeAt = (text: string) => {
    const cursor = text.indexOf('|');
    if (cursor === -1) throw new Error('caret marker `|` missing');
    return matchSlashCompletion(text.replace('|', ''), cursor);
};

describe('command palette', () => {
    test('a leading slash opens the command palette', () => {
        expect(at('/rev|')).toEqual({ kind: 'command', query: 'rev' });
    });

    test('a bare leading slash opens it with an empty query', () => {
        expect(at('/|')).toEqual({ kind: 'command', query: '' });
    });

    test('a caret after the command word closes it', () => {
        expect(at('/review |')?.kind).not.toBe('command');
        expect(at('/rev|iew now')).toEqual({ kind: 'command', query: 'rev' });
    });

    test('a slash that is not in the first column opens nothing', () => {
        expect(at(' /rev|')).toBeNull();
        expect(at('please run /explo|')).toBeNull();
        expect(at('line\n/pl|')).toBeNull();
    });
});

describe('slash skill search', () => {
    test('a skill prefix at the start of the message searches skills', () => {
        expect(at('/skill:rev|')).toEqual({ kind: 'command', query: 'skill:rev' });
        expect(at('/skill:|')).toEqual({ kind: 'command', query: 'skill:' });
    });

    test('a skill prefix after whitespace searches skills without opening a second picker', () => {
        expect(at('请用 /skill:rev|')).toEqual({ kind: 'command', query: 'skill:rev', inline: true });
        expect(at('请用 /skill:rev| 检查接口')).toEqual({ kind: 'command', query: 'skill:rev', inline: true });
        expect(at('line\n/skill:rev|')).toEqual({ kind: 'command', query: 'skill:rev', inline: true });
    });

    test('a normal path or a bare slash word mid-sentence stays prose', () => {
        expect(at('请看 /src/index.ts|')).toBeNull();
        expect(at('please run /explo|')).toBeNull();
        expect(at('src/skill:rev|')).toBeNull();
    });

    test('the dollar sigils no longer open a completion menu', () => {
        for (const sigil of ['$', '¥', '￥', '＄']) {
            expect(at(`${sigil}rev|`)).toBeNull();
            expect(at(`please run ${sigil}explo|`)).toBeNull();
        }
    });
});

describe('matchSlashCompletion ranges', () => {
    test('a leading command word replaces the whole word', () => {
        expect(matchSlashCompletion('/rev', 0)).toBeNull();
        expect(rangeAt('/rev|')).toEqual({ start: 0, end: 4, query: 'rev' });
        expect(rangeAt('/rev|iew now')).toEqual({ start: 0, end: 7, query: 'rev' });
        expect(rangeAt('/review |')).toBeNull();
    });

    test('an inline skill word keeps the text around it', () => {
        expect(rangeAt('请用 /skill:rev| 检查接口')).toEqual({ start: 3, end: 13, query: 'skill:rev' });
        expect(rangeAt('请用 /skill:rev|iewer 检查接口')).toEqual({ start: 3, end: 18, query: 'skill:rev' });
    });

    test('a bare slash or a non-skill slash word is not a completion', () => {
        expect(rangeAt('please run /explo|')).toBeNull();
        expect(rangeAt('请用 /skillly:rev|')).toBeNull();
    });
});

describe('mention picker', () => {
    test('an at-sign after whitespace opens the mention picker', () => {
        expect(at('see @src/ap|')).toEqual({ kind: 'mention', query: 'src/ap' });
    });

    test('a bare at-sign opens it with an empty query', () => {
        expect(at('@|')).toEqual({ kind: 'mention', query: '' });
    });

    test('an email address does not open it', () => {
        expect(at('me@example|')).toBeNull();
    });

    test('a space after the sigil closes it', () => {
        expect(at('@build now|')).toBeNull();
    });

    test('a space keeps it open while the query still names a session', () => {
        const sessions: TriggerContext = {
            inputMode: 'normal',
            mentionContinuesPastSpace: (query) => 'release notes'.startsWith(query.toLowerCase()),
        };
        expect(at('see @Release no|', sessions)).toEqual({ kind: 'mention', query: 'Release no' });
        expect(at('@release |', sessions)).toEqual({ kind: 'mention', query: 'release ' });
        expect(at('@release notes are|', sessions)).toBeNull();
        expect(at('@ release|', sessions)).toBeNull();
        expect(at('@release\nnotes|', sessions)).toBeNull();
    });

    test('a pasted at-sign does not open the picker', () => {
        expect(at('@src/app.ts|', {
            inputMode: 'normal',
            inputSource: 'paste',
            insertedText: '@src/app.ts',
        })).toBeNull();
    });

    test('a paste without an at-sign still resolves normally', () => {
        expect(at('@src|', {
            inputMode: 'normal',
            inputSource: 'paste',
            insertedText: 'src',
        })).toEqual({ kind: 'mention', query: 'src' });
    });
});

describe('precedence and disabling', () => {
    test('shell mode disables every picker', () => {
        const shell: TriggerContext = { inputMode: 'shell' };
        expect(at('/rev|', shell)).toBeNull();
        expect(at('/skill:rev|', shell)).toBeNull();
        expect(at('$rev|', shell)).toBeNull();
        expect(at('@src|', shell)).toBeNull();
        expect(at('#sig|', shell)).toBeNull();
    });

    test('a leading slash opens commands only', () => {
        expect(at('/pl|')).toEqual({ kind: 'command', query: 'pl' });
        expect(at('/skill:pl|')).toEqual({ kind: 'command', query: 'skill:pl' });
    });

    test('plain prose triggers nothing', () => {
        expect(at('just typing a sentence|')).toBeNull();
        expect(at('|')).toBeNull();
    });
});


test('BTW leaves file and agent references as text while retaining other pickers', () => {
    const btw: TriggerContext = { inputMode: 'normal', mentionsEnabled: false };
    expect(at('@src/file|', btw)).toBeNull();
    expect(at('@plan|', btw)).toBeNull();
    expect(at('#snippet|', btw)).toBeNull();
    expect(at('@plan|')?.kind).toBe('mention');
});

describe('emoji trigger', () => {
    test('opens on a typed colon and two letters at a word boundary', () => {
        expect(at('shipped :ta|')).toEqual({ kind: 'emoji', query: 'ta' });
        expect(at(':+1|')).toEqual({ kind: 'emoji', query: '+1' });
        expect(at(':Party|')).toEqual({ kind: 'emoji', query: 'party' });
    });

    test('stays shut for times, links, key: value, smileys and finished shortcodes', () => {
        expect(at('at 12:30|')).toBeNull();
        expect(at('http://ex|')).toBeNull();
        expect(at('key: value|')).toBeNull();
        expect(at(':D|')).toBeNull();
        expect(at(':tada:|')).toBeNull();
        expect(at('a :ta|', { inputMode: 'shell' })).toBeNull();
        expect(at('a :ta|', { inputMode: 'normal', inputSource: 'paste' })).toBeNull();
    });

    test('a mention outranks it', () => {
        expect(at('@ab:cd|')?.kind).toBe('mention');
    });
});
