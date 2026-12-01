import type { Metadata } from '@/lib/pi/model';
import { getPatchText } from '../toolDiffUtils';
import { toolFileDiffs } from '@/lib/pi/tools';

export const parseDiffStats = (metadata?: Metadata): { added: number; removed: number } | null => {
    const files = toolFileDiffs(metadata);
    if (files.length > 0) {
        let added = 0;
        let removed = 0;
        for (const file of files) {
            if (file.additions === undefined || file.deletions === undefined) return null;
            added += file.additions;
            removed += file.deletions;
        }
        return { added, removed };
    }

    const diffText = getPatchText(metadata?.patch)
        ?? getPatchText(metadata?.diff);
    if (!diffText) return null;

    let added = 0;
    let removed = 0;
    let hasHunk = false;
    let oldRemaining = 0;
    let newRemaining = 0;
    let lineStart = 0;

    for (let index = 0; index <= diffText.length; index += 1) {
        if (index < diffText.length && diffText.charCodeAt(index) !== 10) {
            continue;
        }

        const line = diffText.slice(lineStart, index);
        lineStart = index + 1;

        if (line.startsWith('@@')) {
            const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
            if (hunk) {
                hasHunk = true;
                oldRemaining = Number(hunk[2] ?? 1);
                newRemaining = Number(hunk[4] ?? 1);
                continue;
            }
        }

        if (hasHunk && (oldRemaining > 0 || newRemaining > 0)) {
            if (line.startsWith('+') && newRemaining > 0) {
                added += 1;
                newRemaining -= 1;
            } else if (line.startsWith('-') && oldRemaining > 0) {
                removed += 1;
                oldRemaining -= 1;
            } else if (!line.startsWith('\\') && oldRemaining > 0 && newRemaining > 0) {
                oldRemaining -= 1;
                newRemaining -= 1;
            }
        } else if (!hasHunk) {
            if (line.startsWith('+') && !line.startsWith('+++')) added += 1;
            if (line.startsWith('-') && !line.startsWith('---')) removed += 1;
        }
    }

    if (added === 0 && removed === 0) return null;
    return { added, removed };
};

export const parseWriteLineCount = (input?: Record<string, unknown>): number | null => {
    if (!input?.content || typeof input.content !== 'string') return null;
    let lines = 1;
    for (let index = 0; index < input.content.length; index += 1) {
        if (input.content.charCodeAt(index) === 10) {
            lines += 1;
        }
    }
    return lines;
};

export const buildWritePreviewPatch = (filePath: string | undefined, content: string): string | undefined => {
    const normalizedContent = content.replace(/\r\n/g, '\n');
    if (!normalizedContent.trim()) {
        return undefined;
    }

    const normalizedPath = (() => {
        const candidate = (filePath ?? '').trim();
        if (!candidate) {
            return 'new-file';
        }
        return candidate.startsWith('/') ? candidate.slice(1) : candidate;
    })();

    const lines = normalizedContent.split('\n');
    const hunkSize = lines.length;
    const body = lines.map((line) => `+${line}`).join('\n');

    return [
        '--- /dev/null',
        `+++ b/${normalizedPath}`,
        `@@ -0,0 +1,${hunkSize} @@`,
        body,
    ].join('\n');
};
