import type { Root, RootContent } from 'mdast';
import type { PromptFileMention } from '@pialo/contracts';
import { attachmentBasename } from '@/lib/attachmentIdentity';
import remarkParse from 'remark-parse';
import { defaultRemarkPlugins } from 'streamdown';
import { unified } from 'unified';
import { markdownMath, remarkLiteralText } from '../../markdown/streamdownPlugins';
import {
    CHIP_TRAILING_PUNCTUATION,
    buildAttachmentHref,
    buildSkillHref,
    type AttachmentCitationLink,
} from '@/lib/messages/inlineMessageLinks';
import { findSessionLinks, sessionLinkKey } from '@/lib/sessionLinks';
import { findAttachmentCitationRanges, findPromptFileMentionRanges } from '../../attachmentCitations';
import { filterKnownTokens, scanSkillMentions } from '../../composer/language/prefixTokens';
import type { SessionMentionChips } from './sessionMentionChips';

const FENCED_CODE_SEGMENT_PATTERN = /(```[\s\S]*?```|~~~[\s\S]*?~~~)/g;

const mapNonFencedSegments = (markdown: string, mapSegment: (segment: string) => string): string => {
    return markdown
        .split(FENCED_CODE_SEGMENT_PATTERN)
        .map((segment, index) => (index % 2 === 1 ? segment : mapSegment(segment)))
        .join('');
};

const escapeMarkdownLinkText = (text: string): string => text.replace(/[\\`*_~[\]]/g, '\\$&');

const joinTrailing = (text: string, at: number): string => (CHIP_TRAILING_PUNCTUATION.test(text.slice(at, at + 8)) ? '\u2060' : '');

const withAttachmentCitations = (
    segment: string,
    attachments: ReadonlyArray<AttachmentCitationLink>,
    fileMentions: { entries: readonly PromptFileMention[]; links: ReadonlyMap<string, AttachmentCitationLink> } | undefined,
): string => {
    if (attachments.length === 0 && !fileMentions?.entries.length) return segment;
    const byName = new Map(attachments.map((attachment) => [attachment.filename.trim().toLowerCase(), attachment]));
    const citations = findAttachmentCitationRanges(segment, [...byName.keys()]).map((range) => ({
        ...range,
        link: byName.get(segment.slice(range.start + 1, range.end - 1).trim().toLowerCase()),
    }));
    const mentions = fileMentions ? findPromptFileMentionRanges(segment, fileMentions.entries).map((range) => ({
        ...range,
        link: fileMentions.links.get(range.path),
    })) : [];
    const literalRanges = mentions.length ? literalSourceRanges(segment, true) : [];
    const ranges = [...citations, ...mentions.filter(({ start }) => !literalRanges.some(([from, to]) => start >= from && start < to))];
    ranges.sort((left, right) => left.start - right.start);
    let output = '';
    let cursor = 0;
    for (const { start, end, link } of ranges) {
        if (!link || start < cursor) continue;
        output += segment.slice(cursor, start);
        output += `[${escapeMarkdownLinkText(attachmentBasename(link.filename))}](${buildAttachmentHref(link)})${joinTrailing(segment, end)}`;
        cursor = end;
    }
    return output + segment.slice(cursor);
};

const withSessionMentionLinks = (
    segment: string,
    mentions: { chips: SessionMentionChips; origins: readonly string[] } | undefined,
    escapeRest: (text: string) => string,
): string => {
    if (!mentions || mentions.chips.size === 0) return escapeRest(segment);
    const codeSpans = [...segment.matchAll(/(`+)[\s\S]*?\1/g)].map((match) => [match.index, match.index + match[0].length]);
    let output = '';
    let cursor = 0;
    for (const range of findSessionLinks(segment, mentions.origins)) {
        const chip = mentions.chips.get(sessionLinkKey(range.target));
        if (!chip) continue;
        if (segment.slice(Math.max(0, range.start - 2), range.start) === '](' || segment[range.start - 1] === '<') continue;
        if (codeSpans.some(([start, end]) => range.start >= start && range.start < end)) continue;
        output += escapeRest(segment.slice(cursor, range.start));
        const destination = range.link.replace(/[\\<>]/g, (char) => encodeURIComponent(char));
        output += `[${escapeMarkdownLinkText(chip.label)}](<${destination}>)${joinTrailing(segment, range.end)}`;
        cursor = range.end;
    }
    return output + escapeRest(segment.slice(cursor));
};

// external: https://spec.commonmark.org/0.31.2/#soft-line-breaks Preserve user newlines outside fenced code as hard breaks.
const applyHardLineBreaks = (markdown: string): string => {
    return mapNonFencedSegments(markdown, (segment) => segment.replace(/ *\n/g, '  \n'));
};

const LONE_LIST_MARKER_PATTERN = /^\s*([+*-])\s*$/;

const literalSourceParser = unified().use(remarkParse).use(remarkLiteralText).use([defaultRemarkPlugins.gfm, markdownMath.remarkPlugin]);
const LITERAL_SOURCE_NODES: ReadonlySet<string> = new Set(['code', 'inlineCode', 'math', 'inlineMath', 'image', 'definition']);

const literalSourceRanges = (markdown: string, preserveLinks = false): Array<[number, number]> => {
    const ranges: Array<[number, number]> = [];
    const walk = (node: Root | RootContent): void => {
        const start = node.position?.start.offset;
        const end = node.position?.end.offset;
        if (start === undefined || end === undefined) return;
        if (LITERAL_SOURCE_NODES.has(node.type) || (node.type === 'link' && (preserveLinks || markdown[start] !== '['))) {
            ranges.push([start, end]);
            return;
        }
        if ('children' in node) node.children.forEach(walk);
        if (node.type === 'link') ranges.push([node.children.at(-1)?.position?.end.offset ?? start + 1, end]);
    };
    walk(literalSourceParser.parse(markdown));
    return ranges;
};

const doubleBackslashRuns = (text: string): string => text.replace(/\\+(?=[.?])/g, (run) => run + run);

// external: https://spec.commonmark.org/0.31.2/#backslash-escapes Double prose backslashes only before dot and question mark; preserve code, math and intentional escapes.
const escapeBackslashesBeforePunctuation = (text: string): string => {
    if (!/\\[.?]/.test(text)) return text;
    let output = '';
    let cursor = 0;
    for (const [start, end] of literalSourceRanges(text)) {
        output += doubleBackslashRuns(text.slice(cursor, start)) + text.slice(start, end);
        cursor = end;
    }
    return output + doubleBackslashRuns(text.slice(cursor));
};

const withSkillLinks = (segment: string, skillNames: ReadonlySet<string>): string => {
    const tokens = filterKnownTokens(
        scanSkillMentions(segment),
        skillNames,
        'exact',
    );
    if (tokens.length === 0) return segment;

    let output = '';
    let cursor = 0;
    for (const token of tokens) {
        output += segment.slice(cursor, token.start);
        const label = segment.startsWith('/skill:', token.start)
            ? segment.slice(token.start, token.end)
            : `/${token.name}`;
        output += `[${escapeMarkdownLinkText(label)}](${buildSkillHref(token.name)})${joinTrailing(segment, token.end)}`;
        cursor = token.end;
    }
    return output + segment.slice(cursor);
};

export const prepareUserMarkdownContent = ({
    textContent,
    skillNames,
    attachments = [],
    fileMentions,
    sessionMentions,
}: {
    textContent: string;
    skillNames: ReadonlySet<string>;
    attachments?: ReadonlyArray<AttachmentCitationLink>;
    fileMentions?: { entries: readonly PromptFileMention[]; links: ReadonlyMap<string, AttachmentCitationLink> };
    sessionMentions?: { chips: SessionMentionChips; origins: readonly string[] };
}): string => {
    const loneListMarker = LONE_LIST_MARKER_PATTERN.exec(textContent);
    if (loneListMarker) return `\\${loneListMarker[1]}`;

    let content = mapNonFencedSegments(escapeBackslashesBeforePunctuation(textContent), (segment) => withSessionMentionLinks(
        segment,
        sessionMentions,
        (rest) => withAttachmentCitations(rest, attachments, fileMentions),
    ));

    content = mapNonFencedSegments(content, (segment) => withSkillLinks(segment, skillNames));

    return applyHardLineBreaks(content);
};
