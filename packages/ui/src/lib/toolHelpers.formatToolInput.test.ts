import { describe, expect, test } from 'bun:test';

import { formatToolInput } from './toolHelpers';

describe('formatToolInput for subagent calls', () => {
    test('shows the full task for an Agent call', () => {
        const task = 'Review the diff.\n\nReport the findings.';
        expect(formatToolInput({ task, description: 'Review the diff', role: 'reviewer' }, 'agent')).toBe(task);
    });

    test('falls back to prompt for the subagent tool', () => {
        expect(formatToolInput({ prompt: 'Do the work', description: 'Work' }, 'subagent')).toBe('Do the work');
    });

    test('falls back to description when no task or prompt is present', () => {
        expect(formatToolInput({ description: 'Review the diff' }, 'agent')).toBe('Review the diff');
    });
});
