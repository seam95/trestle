import { describe, expect, test } from 'vitest';

import { classifyNeedsInput, createNeedsInputTracker } from './needs-input.js';

interface DialogRequestFixture {
  id: string;
  sessionId: string;
  kind: 'select';
  title: string;
  options: string[];
  purpose?: 'approval' | 'prompt';
}

const dialog = (id: string, purpose?: 'approval' | 'prompt') => {
  const request: DialogRequestFixture = {
    id,
    sessionId: 'session-1',
    kind: 'select',
    title: purpose === 'approval' ? 'Allow the write?' : 'Pick one',
    options: ['One'],
  };
  if (purpose !== undefined) request.purpose = purpose;
  return { interactionId: id, kind: 'dialog' as const, request };
};

describe('needs input classification', () => {
  test('only an explicit approval dialog is a permission', () => {
    expect(classifyNeedsInput(null)).toBeNull();
    expect(classifyNeedsInput({ interactionId: 'd1', kind: 'tool-response', toolCallId: 'call-1' }))
      .toEqual({ kind: 'question', detail: '' });
    expect(classifyNeedsInput(dialog('d2'))).toEqual({ kind: 'question', detail: 'Pick one' });
    expect(classifyNeedsInput(dialog('d3', 'prompt'))).toEqual({ kind: 'question', detail: 'Pick one' });
    expect(classifyNeedsInput(dialog('d4', 'approval'))).toEqual({ kind: 'permission', detail: 'Allow the write?' });
  });
});

describe('needs input tracker', () => {
  test('notifies once per interaction and clears the tag when answered', () => {
    const tracker = createNeedsInputTracker();
    const first = tracker.reconcile('session-1', dialog('d1', 'approval'));
    expect(first.notify).toEqual({
      interactionId: 'd1',
      kind: 'permission',
      detail: 'Allow the write?',
      tag: 'input-session-1-d1',
    });
    expect(first.clearTags).toEqual([]);

    expect(tracker.reconcile('session-1', dialog('d1', 'approval')).notify).toBeNull();
    expect(tracker.isCurrent('session-1', 'd1', first.epoch)).toBe(true);

    const answered = tracker.reconcile('session-1', null);
    expect(answered.clearTags).toEqual(['input-session-1-d1']);
    expect(tracker.isCurrent('session-1', 'd1', first.epoch)).toBe(false);
  });

  test('replacing an input invalidates the old epoch and clears its tag', () => {
    const tracker = createNeedsInputTracker();
    const first = tracker.reconcile('session-1', dialog('d1'));
    const second = tracker.reconcile('session-1', dialog('d2'));
    expect(second.clearTags).toEqual(['input-session-1-d1']);
    expect(second.notify?.tag).toBe('input-session-1-d2');
    expect(tracker.isCurrent('session-1', 'd1', first.epoch)).toBe(false);
    expect(tracker.isCurrent('session-1', 'd2', second.epoch)).toBe(true);
  });
});
