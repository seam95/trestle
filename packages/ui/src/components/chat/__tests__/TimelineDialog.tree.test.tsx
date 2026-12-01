import { describe, expect, test } from 'bun:test';

import { projectSessionTree } from '../lib/sessionTreeDepth';

describe('session branch view', () => {
  test('keeps a linear conversation aligned and hides internal records', () => {
    const rows = projectSessionTree([
      { id: 'settings', parentId: null, entryType: 'model_change', isLeaf: false },
      { id: 'question', parentId: 'settings', entryType: 'message', role: 'user', preview: 'Question', isLeaf: false },
      { id: 'info', parentId: 'question', entryType: 'session_info', isLeaf: false },
      { id: 'answer', parentId: 'info', entryType: 'message', role: 'assistant', preview: 'Answer', isLeaf: true },
    ], 'answer');
    expect(rows.map(({ node, depth, active }) => [node.id, depth, active])).toEqual([
      ['question', 0, true], ['answer', 0, true],
    ]);
  });

  test('shows internal records on request without indenting a linear history', () => {
    const rows = projectSessionTree([
      { id: 'model', parentId: null, entryType: 'model_change', isLeaf: false },
      { id: 'question', parentId: 'model', entryType: 'message', role: 'user', preview: 'Question', isLeaf: true },
    ], 'question', true);
    expect(rows.map(({ node, depth }) => [node.id, depth])).toEqual([['model', 0], ['question', 0]]);
  });

  test('marks the nearest readable entry when the current leaf is internal', () => {
    const rows = projectSessionTree([
      { id: 'answer', parentId: null, entryType: 'message', role: 'assistant', preview: 'Answer', isLeaf: false },
      { id: 'info', parentId: 'answer', entryType: 'session_info', isLeaf: true },
    ], 'info');
    expect(rows.map(({ node, current }) => [node.id, current])).toEqual([['answer', true]]);
  });

  test('preserves hidden branch points and marks the actual current position', () => {
    const rows = projectSessionTree([
      { id: 'question', parentId: null, entryType: 'message', role: 'user', preview: 'Question', isLeaf: false },
      { id: 'split', parentId: 'question', entryType: 'session_info', isLeaf: false },
      { id: 'old', parentId: 'split', entryType: 'message', role: 'assistant', preview: 'Old', isLeaf: true },
      { id: 'current', parentId: 'split', entryType: 'message', role: 'assistant', preview: 'Current', isLeaf: false },
      { id: 'later', parentId: 'current', entryType: 'message', role: 'user', preview: 'Later', isLeaf: true },
    ], 'current');
    expect(rows.map(({ node, depth, active, current }) => [node.id, depth, active, current])).toEqual([
      ['question', 0, true, false], ['split', 0, true, false],
      ['old', 1, false, false], ['current', 1, true, true], ['later', 1, false, false],
    ]);
  });
});
