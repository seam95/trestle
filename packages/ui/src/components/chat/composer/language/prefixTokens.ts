
const TOKEN_NAME = '[A-Za-z0-9][A-Za-z0-9_-]*';

export type TokenPrefix = '/' | '$' | '#';

const SIGIL_SPELLINGS = {
    '/': ['/'],
    '$': ['$', '¥', '￥', '＄'],
    '#': ['#'],
} satisfies Record<TokenPrefix, readonly string[]>;

export interface PrefixToken {
    start: number;
    end: number;
    prefix: TokenPrefix;
    name: string;
}

const escapeSigil = (sigil: string) => sigil.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const scanner = (spellings: readonly string[]) =>
    new RegExp(`(^|\\s)(${spellings.map(escapeSigil).join('|')})(${TOKEN_NAME})`, 'g');

const SCANNERS: Record<TokenPrefix, RegExp> = {
    '/': scanner(SIGIL_SPELLINGS['/']),
    '$': scanner(SIGIL_SPELLINGS['$']),
    '#': scanner(SIGIL_SPELLINGS['#']),
};

export function scanPrefixTokens(text: string, prefix: TokenPrefix): PrefixToken[] {
    if (!text || !SIGIL_SPELLINGS[prefix].some((sigil) => text.includes(sigil))) return [];

    const scan = SCANNERS[prefix];
    const tokens: PrefixToken[] = [];
    scan.lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = scan.exec(text)) !== null) {
        const sigil = match[2];
        const name = match[3];
        const start = match.index + match[1].length;
        tokens.push({ start, end: start + sigil.length + name.length, prefix, name });
    }

    return tokens;
}

export function lastPrefixSigilIndex(text: string, prefix: TokenPrefix): number {
    return SIGIL_SPELLINGS[prefix].reduce((last, sigil) => Math.max(last, text.lastIndexOf(sigil)), -1);
}

export function filterKnownTokens(
    tokens: readonly PrefixToken[],
    known: ReadonlySet<string>,
    compare: 'exact' | 'case-insensitive' = 'case-insensitive',
): PrefixToken[] {
    if (known.size === 0) return [];
    return tokens.filter((token) => known.has(
        compare === 'exact' ? token.name : token.name.toLowerCase(),
    ));
}

export function collectKnownTokenNames(
    text: string,
    prefix: TokenPrefix,
    known: ReadonlySet<string>,
    compare: 'exact' | 'case-insensitive' = 'case-insensitive',
): string[] {
    const seen = new Set<string>();
    const names: string[] = [];
    for (const token of filterKnownTokens(scanPrefixTokens(text, prefix), known, compare)) {
        if (seen.has(token.name)) continue;
        seen.add(token.name);
        names.push(token.name);
    }
    return names;
}

const SKILL_COMMAND_SCANNER = new RegExp(`(^|\\s)/skill:(${TOKEN_NAME})`, 'g');

const scanSkillCommandTokens = (text: string): PrefixToken[] => {
    const tokens: PrefixToken[] = [];
    SKILL_COMMAND_SCANNER.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = SKILL_COMMAND_SCANNER.exec(text)) !== null) {
        const name = match[2];
        const start = match.index + match[1].length;
        tokens.push({ start, end: start + '/skill:'.length + name.length, prefix: '/', name });
    }
    return tokens;
};

const inlineCodeRanges = (text: string): Array<[number, number]> => {
    const ranges: Array<[number, number]> = [];
    const pattern = /(`+)[\s\S]*?\1/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
        if (/^`+$/.test(match[0])) continue;
        ranges.push([match.index, match.index + match[0].length]);
    }
    return ranges;
};

const fencedCodeRanges = (
    text: string,
    inlineRanges: ReadonlyArray<[number, number]>,
): Array<[number, number]> => {
    const ranges: Array<[number, number]> = [];
    let offset = 0;
    let open: { marker: string; start: number } | null = null;
    for (const line of text.split('\n')) {
        const trimmed = line.trimStart();
        const markerStart = offset + (line.length - trimmed.length);
        if (!inlineRanges.some(([from, to]) => markerStart >= from && markerStart < to)) {
            if (!open) {
                if (trimmed.startsWith('```')) open = { marker: '```', start: markerStart };
                else if (trimmed.startsWith('~~~')) open = { marker: '~~~', start: markerStart };
            } else if (trimmed.startsWith(open.marker)) {
                ranges.push([open.start, offset + line.length]);
                open = null;
            }
        }
        offset += line.length + 1;
    }
    if (open) ranges.push([open.start, text.length]);
    return ranges;
};

const codeRanges = (text: string): Array<[number, number]> => {
    const inline = inlineCodeRanges(text);
    return [...fencedCodeRanges(text, inline), ...inline];
};

const insideCode = (ranges: ReadonlyArray<[number, number]>, token: PrefixToken): boolean =>
    ranges.some(([start, end]) => token.start >= start && token.end <= end);

export function scanSkillMentions(text: string): PrefixToken[] {
    const tokens = [
        ...scanPrefixTokens(text, '$'),
        ...scanSkillCommandTokens(text),
    ];
    if (tokens.length === 0) return [];
    const code = codeRanges(text);
    return tokens
        .filter((token) => !insideCode(code, token))
        .sort((a, b) => a.start - b.start);
}

export function collectKnownSkillMentionNames(
    text: string,
    known: ReadonlySet<string>,
): string[] {
    const seen = new Set<string>();
    const names: string[] = [];
    for (const token of filterKnownTokens(scanSkillMentions(text), known, 'exact')) {
        if (seen.has(token.name)) continue;
        seen.add(token.name);
        names.push(token.name);
    }
    return names;
}
