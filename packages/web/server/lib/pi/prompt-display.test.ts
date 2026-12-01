import { describe, expect, test } from 'vitest';

import { promptMessageParams } from './prompt-display.js';

describe('prompt display', () => {
    test('keeps the names of text attachments carried with a prompt', () => {
        const parsed = promptMessageParams.parse({
            sessionId: 'session-1',
            text: 'File: pasted-context-1.txt\n\nhello\n\n[pasted-context-1.txt]',
            inputDisplay: { text: '[pasted-context-1.txt]', textAttachmentNames: ['pasted-context-1.txt'] },
        });

        expect(parsed.inputDisplay).toEqual({
            text: '[pasted-context-1.txt]',
            textAttachmentNames: ['pasted-context-1.txt'],
        });
    });
});
