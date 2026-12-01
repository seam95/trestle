import { expect, test } from 'bun:test';
import type { ToolPart } from '@/lib/pi/model';
import { isToolRowShown } from './activityRows';

const tool = (state: ToolPart['state']): ToolPart => ({
    id: 'call', callID: 'call', type: 'tool', tool: 'read', messageID: 'm', sessionID: 's', state,
});

test('shows pending, running and completed tool rows with consistent timestamps', () => {
    expect(isToolRowShown(tool({ status: 'pending', input: {}, raw: '' }))).toBe(true);
    expect(isToolRowShown(tool({ status: 'running', input: {}, time: { start: 1 } }))).toBe(true);
    expect(isToolRowShown(tool({ status: 'completed', input: {}, output: '', metadata: {}, time: { start: 1, end: 2 } }))).toBe(true);
    expect(isToolRowShown(tool({ status: 'completed', input: {}, output: '', metadata: {}, time: { start: 2, end: 1 } }))).toBe(false);
});
