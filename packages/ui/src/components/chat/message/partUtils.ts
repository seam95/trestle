import { isInvisibleText } from '@/lib/invisibleText';
import { readContextPart } from '@/lib/messages/contextParts';
import type { Part } from '@/lib/pi/model';

const COLLAPSED_LINES = 2;

export const contextPartsPastCollapse = (parts: Part[], textLines: number): ReadonlySet<Part> => {
    const hidden = new Set<Part>();
    let linesLeft = COLLAPSED_LINES - textLines;
    for (const part of parts) {
        const context = readContextPart(part);
        if (context === null || context.kind === 'session' || context.kind === 'session-message') continue;
        const comment = 'text' in context ? context.text : '';
        const lines = comment.trim().length > 0 ? 2 : 1;
        if (hidden.size === 0 && lines <= linesLeft) {
            linesLeft -= lines;
        } else {
            hidden.add(part);
        }
    }
    return hidden;
};

const isValidPart = (part: unknown): part is Part => {
    return Boolean(part && typeof part === 'object' && typeof (part as { type?: unknown }).type === 'string');
};

export const normalizeParts = (parts: Part[]): Part[] => {
    return parts.filter(isValidPart);
};

export const isEmptyTextPart = (part: Part): boolean => {
    if (part.type !== 'text') {
        return false;
    }
    return isInvisibleText(part.text);
};

interface VisibleFilterOptions {
    includeReasoning?: boolean;
}

export const filterVisibleParts = (parts: Part[], options: VisibleFilterOptions = {}): Part[] => {
    const { includeReasoning = true } = options;
    const validParts = normalizeParts(parts);
    if (includeReasoning) return validParts;
    return validParts.filter((part) => part.type !== 'reasoning');
};
