import React from 'react';
import type { PromptFileMention } from '@pialo/contracts';
import { attachmentBasename } from '@/lib/attachmentIdentity';

import { FileTypeIcon } from '@/components/icons/FileTypeIcon';
import { INLINE_REFERENCE_CHIP_CLASS, INTERACTIVE_REFERENCE_CHIP_CLASS, REFERENCE_CHIP_LABEL_CLASS } from '@/lib/messages/inlineMessageLinks';
import { findAttachmentCitationRanges, findPromptFileMentionRanges } from '../../attachmentCitations';

type InlineTextNode = string | React.ReactElement;

const INLINE_BUTTON_STYLE = { minHeight: 0, minWidth: 0 };

// oxlint-disable-next-line react/only-export-components -- private chip drawn by the exported text splitter
const AttachmentCitationChip: React.FC<{ filename: string; openable: boolean }> = ({ filename, openable }) => {
    const content = (
        <>
            <FileTypeIcon filePath={filename} className="h-[1.1em] w-[1.1em] shrink-0" />
            <span className={REFERENCE_CHIP_LABEL_CLASS}>{attachmentBasename(filename)}</span>
        </>
    );
    if (!openable) {
        return <span className={INLINE_REFERENCE_CHIP_CLASS} title={filename}>{content}</span>;
    }
    return (
        <button
            type="button"
            className={INTERACTIVE_REFERENCE_CHIP_CLASS}
            style={INLINE_BUTTON_STYLE}
            data-attachment-open={filename}
            title={filename}
        >
            {content}
        </button>
    );
};

export function withAttachmentChips(
    text: string,
    filenames: readonly string[],
    keyPrefix: string,
    isOpenable?: (filename: string) => boolean,
    fileMentions: readonly PromptFileMention[] = [],
): InlineTextNode[] {
    const citations = findAttachmentCitationRanges(text, [...filenames]).map((range) => ({
        ...range,
        filename: text.slice(range.start + 1, range.end - 1).trim(),
        mention: false,
    }));
    const mentions = findPromptFileMentionRanges(text, fileMentions).map(({ start, end, path }) => ({ start, end, filename: path, mention: true }));
    const ranges = [...citations, ...mentions].sort((left, right) => left.start - right.start);
    if (ranges.length === 0) return [text];
    const nodes: InlineTextNode[] = [];
    let cursor = 0;
    for (const range of ranges) {
        if (range.start < cursor) continue;
        if (range.start > cursor) nodes.push(text.slice(cursor, range.start));
        nodes.push(
            <AttachmentCitationChip
                key={`${keyPrefix}-${range.start}`}
                filename={range.filename}
                openable={range.mention || (isOpenable?.(range.filename) ?? false)}
            />,
        );
        cursor = range.end;
    }
    if (cursor < text.length) nodes.push(text.slice(cursor));
    return nodes;
}
