import { describe, expect, test } from 'vitest';

import type { JsonValue, ToolResultMessage } from '@earendil-works/pi-ai';

import {
  ACCEPTED_ANSWER_STOP_GRACE_MS,
  createToolResponseMailbox,
  TOOL_RESPONSE_STOPPED_ERROR,
} from './tool-responses.js';

const result = (toolCallId: string, details: JsonValue, isError = false): ToolResultMessage => ({
  role: 'toolResult',
  toolCallId,
  toolName: 'ask_user_question',
  content: [{ type: 'text', text: 'answer' }],
  details,
  isError,
  timestamp: Date.now(),
});

describe('tool response mailbox', () => {
  test('accepted answers stay protected until the turn persists them', async () => {
    const mailbox = createToolResponseMailbox();
    mailbox.expect('call-1');
    const waiting = mailbox.wait('call-1');
    expect(mailbox.phaseOf('call-1')).toBe('waiting');

    const accepted = mailbox.accept('call-1', { answers: { q: 'yes' } });
    expect(accepted.handled).toBe(true);
    expect(await waiting).toEqual({ kind: 'answer', response: { answers: { q: 'yes' } } });
    expect(mailbox.phaseOf('call-1')).toBe('response-accepted-uncommitted');

    mailbox.supersede();
    mailbox.prepareAbort();
    expect(mailbox.phaseOf('call-1')).toBe('response-accepted-uncommitted');

    let persisted = false;
    void accepted.persisted?.then(() => {
      persisted = true;
    });
    expect(mailbox.pendingToolCallId()).toBeNull();
    mailbox.persistTurn([result('call-1', { answers: { q: 'yes' } })]);
    await Promise.resolve();
    expect(persisted).toBe(true);
  });

  test('a commit confirms the answer once the turn persists the returned details', async () => {
    const mailbox = createToolResponseMailbox();
    mailbox.expect('call-1');
    void mailbox.wait('call-1');
    const accepted = mailbox.accept('call-1', { summary: 'Blue', data: { color: '#0000ff' } });
    mailbox.commit('call-1', { pialo: { ok: true, answer: { answered: true, summary: 'Blue', data: { color: '#0000ff' } } } });
    let persisted = false;
    void accepted.persisted?.then(() => {
      persisted = true;
    });
    mailbox.persistTurn([
      result('call-1', { pialo: { ok: true, answer: { answered: true, summary: 'Blue', data: { color: '#0000ff' } } } }),
    ]);
    await Promise.resolve();
    expect(persisted).toBe(true);
  });

  test('a changed or failed result does not confirm the answer', async () => {
    const mailbox = createToolResponseMailbox();
    mailbox.expect('call-1');
    void mailbox.wait('call-1');
    const accepted = mailbox.accept('call-1', { answers: { q: 'yes' } });
    let persisted = false;
    void accepted.persisted?.then(() => {
      persisted = true;
    });
    mailbox.persistTurn([result('call-1', { answers: { q: 'no' } })]);
    mailbox.persistTurn([result('call-1', { answers: { q: 'yes' } }, true)]);
    await Promise.resolve();
    expect(persisted).toBe(false);
  });

  test('supersede resolves expected and waiting calls, abort rejects them', async () => {
    const mailbox = createToolResponseMailbox();
    mailbox.expect('call-1');
    const waiting = mailbox.wait('call-1');
    mailbox.supersede();
    expect(await waiting).toEqual({ kind: 'ack' });
    expect(mailbox.phaseOf('call-1')).toBe('superseded');

    mailbox.expect('call-2');
    const stopped = mailbox.wait('call-2');
    mailbox.prepareAbort();
    await expect(stopped).rejects.toThrow(TOOL_RESPONSE_STOPPED_ERROR);
    expect(mailbox.hasPending()).toBe(false);
  });

  test('the accepted answer stop grace is one second', () => {
    expect(ACCEPTED_ANSWER_STOP_GRACE_MS).toBe(1_000);
  });

  test('isDanglingTail only matches the unanswered tail assistant tool call', () => {
    const mailbox = createToolResponseMailbox();
    type SessionLike = Parameters<typeof mailbox.isDanglingTail>[0];
    // SAFETY: isDanglingTail reads only role/content/toolCallId fields, which the literals below provide.
    const session = {
      messages: [
        { role: 'user', content: 'hi' },
        {
          role: 'assistant',
          content: [{ type: 'toolCall', id: 'call-1', name: 'ask_user_question', arguments: {} }],
        },
      ],
    } as SessionLike;
    expect(mailbox.isDanglingTail(session, 'call-1')).toBe(true);
    expect(mailbox.isDanglingTail(session, 'call-9')).toBe(false);
    // SAFETY: a trailing toolResult marks the call answered.
    const answered = {
      messages: [
        ...session.messages,
        { role: 'toolResult', toolCallId: 'call-1', content: [] },
      ],
    } as SessionLike;
    expect(mailbox.isDanglingTail(answered, 'call-1')).toBe(false);
    // SAFETY: a call that is not in the last assistant message is out of scope.
    const older = {
      messages: [
        {
          role: 'assistant',
          content: [{ type: 'toolCall', id: 'call-1', name: 'ask_user_question', arguments: {} }],
        },
        { role: 'toolResult', toolCallId: 'call-1', content: [] },
        { role: 'assistant', content: [{ type: 'text', text: 'done' }] },
      ],
    } as SessionLike;
    expect(mailbox.isDanglingTail(older, 'call-1')).toBe(false);
  });
});
