import { describe, expect, test } from 'bun:test';
import type { Root, RootContent } from 'mdast';
import remarkParse from 'remark-parse';
import { defaultRemarkPlugins } from 'streamdown';
import { unified } from 'unified';

import { buildSkillHref } from '@/lib/messages/inlineMessageLinks';
import type { Part } from '@/lib/pi/model';
import { projectPiMessage, projectPiTranscript } from '@/lib/pi/projection';
import { CONTEXT_METADATA_KEY } from '@/lib/messages/contextParts';
import { sessionMentionChipsOf } from './sessionMentionChips';
import { prepareUserMarkdownContent } from './userTextPartContent';

describe('prepareUserMarkdownContent', () => {
    test('keeps fenced code < and -> unescaped for the markdown renderer', () => {
        const content = prepareUserMarkdownContent({
            textContent: '```rust\nlet values: Vec<i32> = vec![];\nlet next = old -> new;\n```',
            skillNames: new Set(),
        });

        expect(content).toContain('Vec<i32>');
        expect(content).toContain('old -> new');
        expect(content).not.toContain('&lt;');
        expect(content).not.toContain('-&gt;');
    });

    // The renderer keeps tags and entities as text (`literalText`, tested in
    // streamdownPlugins.test.tsx); entities in the source showed inside code and formulas.
    test('passes the text through without HTML entities', () => {
        const textContent = 'Use <b>bold</b>, `a<b && c` and $USER "quoted"';
        expect(prepareUserMarkdownContent({ textContent, skillNames: new Set() })).toBe(textContent);
    });

    test('links $skill and leaves bare slash words as text', () => {
        const content = prepareUserMarkdownContent({
            textContent: '$review then /review, not $5 or $other',
            skillNames: new Set(['review']),
        });

        expect(content.split(`](${buildSkillHref('review')})`)).toHaveLength(2);
        expect(content).toContain('/review, not $5 or $other');
    });

    test('leaves absolute paths as text', () => {
        const content = prepareUserMarkdownContent({
            textContent: 'run /tmp/review and cd /debug',
            skillNames: new Set(['tmp', 'review', 'debug']),
        });

        expect(content).toBe('run /tmp/review and cd /debug');
    });

    test('links a skill typed with the sigils a CJK IME produces', () => {
        const content = prepareUserMarkdownContent({
            textContent: '¥review ￥review ＄review',
            skillNames: new Set(['review']),
        });

        expect(content.split(`](${buildSkillHref('review')})`)).toHaveLength(4);
    });

    test('links the /skill: form and leaves code examples as text', () => {
        const content = prepareUserMarkdownContent({
            textContent: 'use /skill:review and `$review` and ```\n/skill:review\n```',
            skillNames: new Set(['review']),
        });

        expect(content).toContain('[/skill:review]');
        expect(content.split(`](${buildSkillHref('review')})`)).toHaveLength(2);
        expect(content).toContain('`$review`');
        expect(content).toContain('```\n/skill:review\n```');
    });

    test('adds hard line breaks outside fences but not inside', () => {
        const content = prepareUserMarkdownContent({
            textContent: 'first\nsecond\n```ts\nconst x = 1\nconst y = 2\n```\nthird',
            skillNames: new Set(),
        });

        expect(content).toContain('first  \nsecond  \n```ts\n');
        expect(content).toContain('const x = 1\nconst y = 2\n```  \nthird');
        expect(content).not.toContain('const x = 1  \nconst y = 2');
    });

    test('escapes a message that is only a list marker so the sign shows', () => {
        for (const textContent of ['+', '-', '*', '  +  ', '\n-\n', '*\n']) {
            const content = prepareUserMarkdownContent({ textContent, skillNames: new Set() });
            expect(content).toBe(`\\${textContent.trim()}`);
        }
    });

    test('leaves real lists and longer messages with a lone marker line alone', () => {
        const prepare = (textContent: string) => prepareUserMarkdownContent({ textContent, skillNames: new Set() });

        expect(prepare('- item')).toBe('- item');
        expect(prepare('++')).toBe('++');
        expect(prepare('--')).toBe('--');
        expect(prepare('looks good\n+')).toBe('looks good  \n+');
    });

    test('preserves skill mention conversion', () => {
        const content = prepareUserMarkdownContent({
            textContent: 'hello\n$skill-name',
            skillNames: new Set(['skill-name']),
        });

        expect(content).toContain('[/skill-name](#pialo-skill:skill-name)');
        expect(content).toContain('hello  \n[/skill-name]');
    });

    test('links the selected file path while leaving unknown mentions and inline code as text', () => {
        const name = 'scripts/local file.sh';
        const path = '/project/scripts/local file.sh';
        const content = prepareUserMarkdownContent({
            textContent: 'Check @scripts/local file.sh and @other.sh. `@scripts/local file.sh` [@scripts/local file.sh](https://example.com)',
            skillNames: new Set(),
            fileMentions: { entries: [{ name, path }], links: new Map([[path, { filename: path, iconId: 'shell', openable: true }]]) },
        });
        expect(content).toContain('[local file.sh](#pialo-attachment-open:shell:%2Fproject%2Fscripts%2Flocal%20file.sh)');
        expect(content).toContain('and @other.sh. `@scripts/local file.sh` [@scripts/local file.sh](https://example.com)');
    });

    test('turns citations of the message attachments into attachment links', () => {
        const content = prepareUserMarkdownContent({
            textContent: 'Look at [Pialo_2026@2x.png] and [notes], see [docs](https://example.com)',
            skillNames: new Set(),
            attachments: [{ filename: 'Pialo_2026@2x.png', iconId: 'png' }],
        });

        expect(content).toContain('[Pialo\\_2026@2x.png](#pialo-attachment:png:Pialo_2026%402x.png)');
        expect(content).toContain('[notes]');
        expect(content).toContain('[docs](https://example.com)');
    });

    test('leaves citations inside fenced code untouched', () => {
        const content = prepareUserMarkdownContent({
            textContent: '```\n[shot.png]\n```',
            skillNames: new Set(),
            attachments: [{ filename: 'shot.png', iconId: 'png' }],
        });

        expect(content).toContain('```\n[shot.png]\n```');
    });

    test('a mentioned session link becomes a link labelled with its chip; one not mentioned stays text', () => {
        // SAFETY: the context parts a sent message carries; chips read their metadata only.
        const parts = [
            { id: 'p1', sessionID: 's', messageID: 'm', type: 'text', text: 'ctx', metadata: { [CONTEXT_METADATA_KEY]: { kind: 'session', sessionId: 'ses_a', title: 'Tweet *writing*' } } },
            { id: 'p2', sessionID: 's', messageID: 'm', type: 'text', text: 'ctx', metadata: { [CONTEXT_METADATA_KEY]: { kind: 'session-message', sessionId: 'ses_a', messageId: 'msg_1', sessionTitle: 'T', excerpt: 'Draft three' } } },
        ] as Part[];
        const chips = sessionMentionChipsOf(parts);
        const content = prepareUserMarkdownContent({
            textContent: 'see pialo://session/ses_a and https://pialo.example/?session=ses_a&message=msg_1, not pialo://session/ses_b',
            skillNames: new Set(),
            sessionMentions: { chips, origins: ['https://pialo.example'] },
        });
        expect(content).toBe('see [Tweet \\*writing\\*](<pialo://session/ses_a>) and [Draft three](<https://pialo.example/?session=ses_a&message=msg_1>)\u2060, not pialo://session/ses_b');
    });

    test('saved session and message references render the same chips live and after reopening', () => {
        const text = 'pialo://session/child and pialo://session/child?message=answer';
        const contextParts = [
            { text: 'Read the child session with the pialo tool.', metadata: { pialoContext: { kind: 'session', sessionId: 'child', title: 'Child session' } } },
            { text: 'The full quoted answer from the child session.', metadata: { pialoContext: { kind: 'session-message', sessionId: 'child', messageId: 'answer', sessionTitle: 'Child session', excerpt: 'Quoted answer' } } },
        ];
        const message = {
            role: 'user' as const,
            timestamp: 1,
            content: [...contextParts.map((part) => part.text), text].join('\n\n'),
            inputDisplay: { text, contextParts: contextParts.map(({ metadata }) => ({ metadata })) },
        };
        const live = projectPiMessage(message, 'parent');
        const [history] = projectPiTranscript([{ ...message, entryId: 'entry' }], 'parent');
        expect(live?.parts).toEqual(history.parts);
        const body = history.parts.flatMap((part) => part.type === 'text' && part.text ? [part.text] : []).join('\n');
        expect(body).toBe(text);
        expect(prepareUserMarkdownContent({
            textContent: body,
            skillNames: new Set(),
            sessionMentions: { chips: sessionMentionChipsOf(history.parts), origins: [] },
        })).toBe('[Child session](<pialo://session/child>) and [Quoted answer](<pialo://session/child?message=answer>)');
    });

    test('a mentioned link the user already linked, or put in code, is left as written; a backslash cannot break out', () => {
        // SAFETY: a context part a sent message carries; chips read its metadata only.
        const parts = [{ id: 'p1', sessionID: 's', messageID: 'm', type: 'text', text: 'ctx', metadata: { [CONTEXT_METADATA_KEY]: { kind: 'session', sessionId: 'ses_a', title: 'A' } } }] as Part[];
        const sessionMentions = { chips: sessionMentionChipsOf(parts), origins: ['https://own.example'] };
        const content = prepareUserMarkdownContent({
            textContent: '[this](https://own.example/?session=ses_a) and `pialo://session/ses_a` and https://own.example/?session=ses_a&x=a\\',
            skillNames: new Set(),
            sessionMentions,
        });
        expect(content).toBe('[this](https://own.example/?session=ses_a) and `pialo://session/ses_a` and [A](<https://own.example/?session=ses_a&x=a%5C>)');
    });

    test('a chip and the punctuation after it are joined, so the line never breaks between them', () => {
        // SAFETY: a context part a sent message carries; chips read its metadata only.
        const parts = [{ id: 'p1', sessionID: 's', messageID: 'm', type: 'text', text: 'ctx', metadata: { [CONTEXT_METADATA_KEY]: { kind: 'session', sessionId: 'ses_a', title: 'A' } } }] as Part[];
        const content = prepareUserMarkdownContent({
            textContent: 'see pialo://session/ses_a, then pialo://session/ses_a next',
            skillNames: new Set(),
            sessionMentions: { chips: sessionMentionChipsOf(parts), origins: [] },
        });
        expect(content).toBe('see [A](<pialo://session/ses_a>)\u2060, then [A](<pialo://session/ses_a>) next');
    });

    test('doubles backslashes before ASCII punctuation so the markdown renderer keeps them literal', () => {
        // User types a Windows path; `\.` must render as `\.`, not `.`.
        const content = prepareUserMarkdownContent({
            textContent: 'C:\\Users\\myuser\\.unsloth',
            skillNames: new Set(),
        });
        expect(content).toBe('C:\\Users\\myuser\\\\.unsloth');
    });

    test('leaves backslashes before letters untouched', () => {
        const content = prepareUserMarkdownContent({
            textContent: 'C:\\Users\\myuser\\.unsloth',
            skillNames: new Set(),
        });
        expect(content).toContain('\\U');
        expect(content).toContain('\\m');
        expect(content).toContain('\\\\.');
    });

    test('doubles a backslash before punctuation mid-text', () => {
        const content = prepareUserMarkdownContent({
            textContent: 'a\\.b',
            skillNames: new Set(),
        });
        expect(content).toBe('a\\\\.b');
    });

    test('does not double backslashes inside fenced code blocks', () => {
        const content = prepareUserMarkdownContent({
            textContent: '```\nC:\\Users\\.unsloth\n```',
            skillNames: new Set(),
        });
        expect(content).toContain('C:\\Users\\.unsloth');
    });

    test('does not double backslashes inside inline code spans', () => {
        const textContent = 'see `C:\\a\\.b` path';
        expect(prepareUserMarkdownContent({ textContent, skillNames: new Set() })).toBe(textContent);
    });

    test('leaves intentional Markdown escapes, math, and emoji escapes alone', () => {
        const prepare = (textContent: string) => prepareUserMarkdownContent({ textContent, skillNames: new Set() });

        expect(prepare('\\*not emphasis\\*')).toBe('\\*not emphasis\\*');
        expect(prepare('Area \\(\\pi r^2\\)')).toBe('Area \\(\\pi r^2\\)');
        expect(prepare('$$x+y$$ and \\[x\\]')).toBe('$$x+y$$ and \\[x\\]');
        expect(prepare('\\:tada\\: and \\!now')).toBe('\\:tada\\: and \\!now');
        expect(prepare('[t \\[Bug\\] m](https://example.test/x)')).toBe('[t \\[Bug\\] m](https://example.test/x)');
    });

    test('doubles a whole run of backslashes before a dot, and leaves KaTeX spacing alone', () => {
        expect(prepareUserMarkdownContent({ textContent: 'a\\\\.b', skillNames: new Set() })).toBe('a\\\\\\\\.b');
        expect(prepareUserMarkdownContent({ textContent: '$$1\\,000$$ and c\\?d', skillNames: new Set() })).toBe('$$1\\,000$$ and c\\\\?d');
    });

    test('keeps link, image and definition targets as typed while the label stays prose', () => {
        const targets = (markdown: string): string[] => {
            const urls: string[] = [];
            const walk = (node: Root | RootContent): void => {
                if ('url' in node) urls.push(node.url);
                if ('children' in node) node.children.forEach(walk);
            };
            walk(unified().use(remarkParse).use([defaultRemarkPlugins.gfm]).parse(markdown));
            return urls;
        };
        for (const source of ['[f](https://example.test/a\\.txt)', '[f](./a\\.txt "t\\.")', '[f](./a\\?b)', '<https://example.test/a\\.txt>', 'https://example.test/a\\.txt', '![i](./a\\.png)', '[f]\n\n[f]: ./a\\.txt']) {
            const prepared = prepareUserMarkdownContent({ textContent: `C:\\a\\.b ${source}`, skillNames: new Set() });
            expect(targets(prepared)).toEqual(targets(source));
            expect(prepared.startsWith('C:\\a\\\\.b ')).toBe(true);
        }
        expect(prepareUserMarkdownContent({ textContent: '[C:\\a\\.b](./a\\.txt)', skillNames: new Set() })).toBe('[C:\\a\\\\.b](./a\\.txt)');
    });

    test('leaves the source of math and indented code alone', () => {
        const prepare = (textContent: string) => prepareUserMarkdownContent({ textContent, skillNames: new Set() });

        expect(prepare('\\(\\text{\\.{z}}\\) at a\\.b')).toBe('\\(\\text{\\.{z}}\\) at a\\\\.b');
        expect(prepare('$x\\.{z}$ and $$\\.{z}$$')).toBe('$x\\.{z}$ and $$\\.{z}$$');
        expect(prepare('\\[\n\\.{z}\n\\]')).toBe('\\[  \n\\.{z}  \n\\]');
        expect(prepare('text\n\n    a\\.b')).toBe('text  \n  \n    a\\.b');
    });
});
