import { expect, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { installHookTestDom } from '@/components/session/sidebar/test-utils/testDom';
import { createComposerText } from '../state/composerText';
import { useComposerMentionAttachments } from './useComposerMentionAttachments';

test('keeps a referenced PDF with the edited message', () => {
    const dom = installHookTestDom();
    const root = createRoot(dom.container);
    let result: ReturnType<typeof useComposerMentionAttachments> | undefined;
    function Probe() {
        const ref = React.useRef(new Set(['report.pdf']));
        const [text] = React.useState(() => createComposerText('Review @report.pdf again'));
        const [, setRevision] = React.useState(0);
        result = useComposerMentionAttachments({
            language: { setConfirmedMentionsRevision: setRevision },
            draftText: { confirmedMentionsRef: ref, composerText: text },
            mentionPaths: { chatSearchDirectory: '/project' },
            sessionScope: { inputMode: 'shell', isBtwActive: false },
        });
        return null;
    }
    try {
        act(() => { root.render(<Probe />); });
        const file = {
            id: 'attachment', file: new File(['PDF'], 'report.pdf', { type: 'application/pdf' }),
            dataUrl: 'data:application/pdf;base64,UERG', mimeType: 'application/pdf', filename: 'report.pdf',
            size: 3, source: 'local' as const,
        };
        const outgoing = result?.extractInlineFileMentions('Review @report.pdf again', new Map([['/project/report.pdf', [file]]]));
        expect(outgoing?.attachments).toHaveLength(1);
        expect(outgoing?.attachments[0]?.dataUrl).toBe('data:application/pdf;base64,UERG');
        expect(outgoing?.attachments[0]?.fileMentions).toEqual([{ name: 'report.pdf', path: '/project/report.pdf' }]);
    } finally { act(() => root.unmount()); dom.restore(); }
});
