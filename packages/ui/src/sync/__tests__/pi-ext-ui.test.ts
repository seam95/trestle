import { beforeEach, describe, expect, test } from 'bun:test';

import {
  notePiExtensionUi,
  notePiToolEnd,
  notePiToolStart,
  parsePiQuestions,
  resetPiEcosystem,
  usePiEcosystemStore,
} from '../pi-ecosystem-actions';

const questionArgs = {
  questions: [
    {
      question: 'Which database?',
      header: 'Storage',
      options: [{ label: 'SQLite' }, { label: 'Postgres' }],
    },
    {
      question: 'Which tables?',
      options: [{ label: 'users' }, { label: 'orders' }],
      multiSelect: true,
    },
  ],
};

describe('Pi extension UI store', () => {
  beforeEach(() => {
    resetPiEcosystem();
  });

  test('an ask_user_question tool call becomes a form with one field per question', () => {
    notePiToolStart('session-1', 'call-1', 'ask_user_question', questionArgs);
    const pending = [...usePiEcosystemStore.getState().questions.values()][0];
    expect(pending?.sessionId).toBe('session-1');
    expect(pending?.toolCallId).toBe('call-1');
    expect(pending?.form.title).toBe('Storage · Which tables?');
    expect(pending?.form.fields).toHaveLength(2);
    expect(pending?.form.fields[0]?.type).toBe('string');
    expect(pending?.form.fields[0]?.description).toBeUndefined();
    expect(pending?.form.fields[1]?.type).toBe('multiselect');
  });

  test('ending the tool call drops the pending question', () => {
    notePiToolStart('session-1', 'call-1', 'ask_user_question', questionArgs);
    notePiToolEnd('session-1', 'call-1');
    expect(usePiEcosystemStore.getState().questions.size).toBe(0);
  });

  test('extension dialogs are stored until a dismiss arrives', () => {
    notePiExtensionUi({
      id: 'dialog-1',
      sessionId: 'session-1',
      kind: 'select',
      title: 'Allow MCP tool?',
      options: ['Deny', 'Allow once'],
      anchor: { toolCallId: 'call-1' },
    });
    expect(usePiEcosystemStore.getState().dialogs.size).toBe(1);
    notePiExtensionUi({ id: 'dialog-1', sessionId: 'session-1', kind: 'dismiss' });
    expect(usePiEcosystemStore.getState().dialogs.size).toBe(0);
  });

  test('question parsing tolerates unknown fields and caps the batch', () => {
    const parsed = parsePiQuestions({
      questions: [
        ...Array.from({ length: 6 }, (_, index) => ({ question: `q${index}` })),
        { question: 42 },
      ],
    });
    expect(parsed).toHaveLength(4);
  });
});
