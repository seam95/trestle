import { describe, expect, test } from 'bun:test';

import type { AssistantMessage, StructuredError } from '@/lib/pi/model';

import { assistantErrorNotice, isStoppedAssistantMessage, isStoppedTurnError } from './assistantError';

const assistant = (error?: StructuredError): AssistantMessage => ({
  id: 'msg_1',
  sessionID: 'ses_1',
  role: 'assistant',
  time: { created: 1 },
  agent: 'build',
  providerID: 'anthropic',
  modelID: 'claude',
  error,
});

describe('isStoppedTurnError', () => {
  test('reads the abort the host records for a stopped step as a stop', () => {
    // Pressing Stop makes the host record an error on the assistant message:
    // type `MessageAbortedError`, message "Step interrupted". It is not a send
    // failure, so the transcript must not call it one.
    expect(isStoppedTurnError('MessageAbortedError', 'Step interrupted')).toBe(true);
    expect(isStoppedTurnError('MessageAbortedError', '')).toBe(true);
  });

  test('recognises the interruption by its message when only the v2 type survives', () => {
    // A reload projects the stored error, which carries `type` but no `name`;
    // the detail is all the classifier sees.
    expect(isStoppedTurnError(undefined, 'Step interrupted')).toBe(true);
    expect(isStoppedTurnError(undefined, 'Step interrupted.')).toBe(true);
  });

  test('keeps the locally synthesized stop shape', () => {
    // `interruptedTurnToolParts` closes an interrupted turn itself with
    // `{ type: "aborted", message: "aborted" }`.
    expect(isStoppedTurnError(undefined, 'aborted')).toBe(true);
    expect(isStoppedTurnError(undefined, '  ABORTED  ')).toBe(true);
  });

  test('reads every stop reason the host records for a cancelled run as a stop', () => {
    // Pi 1.5 projects `stopReason: "aborted"` as `type: "aborted"`; the detail is
    // whatever the provider or runtime threw when the signal fired, so it cannot
    // be matched by text. Only an aborted signal writes that stop reason: a dropped
    // connection is recorded as `error`.
    expect(isStoppedTurnError('aborted', 'Request aborted')).toBe(true);
    expect(isStoppedTurnError('aborted', 'The operation was aborted.')).toBe(true);
    expect(isStoppedTurnError('aborted', 'This operation was aborted')).toBe(true);
    expect(isStoppedTurnError('error', 'Connection aborted')).toBe(false);
  });

  test('leaves a real failure that merely mentions aborting as a failure', () => {
    // A dropped connection is not the user pressing Stop, and telling them it
    // was would hide the reason their turn ended.
    expect(isStoppedTurnError(undefined, 'Connection aborted')).toBe(false);
    expect(isStoppedTurnError('UnknownError', 'Stream aborted by the provider')).toBe(false);
  });
});

describe('isStoppedAssistantMessage', () => {
  test('recognises a stopped turn without an error notice', () => {
    expect(isStoppedAssistantMessage(assistant({ type: 'MessageAbortedError', message: 'Step interrupted' }))).toBe(true);
    expect(isStoppedAssistantMessage(assistant({ type: 'aborted', message: 'aborted' }))).toBe(true);
    expect(isStoppedAssistantMessage(assistant({ type: 'aborted', message: 'The operation was aborted.' }))).toBe(true);
    expect(isStoppedAssistantMessage(assistant({ type: 'UnknownError', message: 'Model unavailable' }))).toBe(false);
    expect(isStoppedAssistantMessage(assistant())).toBe(false);
  });
});

describe('assistantErrorNotice', () => {
  test('does not call a stopped turn a failed send', () => {
    // The reported symptom: Stop produced "Pialo failed to send message
    // with error: Step interrupted" even though the message was delivered and
    // the user stopped the step on purpose.
    expect(assistantErrorNotice(assistant({ type: 'MessageAbortedError', message: 'Step interrupted' }))).toBeNull();
  });

  test('keeps the local close this client writes silent too', () => {
    expect(assistantErrorNotice(assistant({ type: 'aborted', message: 'aborted' }))).toBeNull();
  });

  test('does not call a cancelled run a failed send, whatever text the runtime used', () => {
    // The reported symptom: Stop during a tool call showed "Pialo failed to
    // send message with error: The operation was aborted" although the user
    // stopped on purpose and the message had been delivered.
    expect(assistantErrorNotice(assistant({ type: 'aborted', message: 'The operation was aborted.' }))).toBeNull();
    expect(assistantErrorNotice(assistant({ type: 'aborted', message: 'Request aborted' }))).toBeNull();
  });

  test('still names a real failure as one', () => {
    expect(assistantErrorNotice(assistant({ type: 'UnknownError', message: 'Model unavailable' })))
      .toEqual({ text: 'Pialo failed to send message with error: Model unavailable' });
  });

  test('keeps the retry notice ahead of the stop classification', () => {
    expect(assistantErrorNotice(assistant({ type: 'SessionRetry', message: 'Retrying in 5s' })))
      .toEqual({ text: 'Pialo failed to send a message. Retry attempt info: Retrying in 5s' });
  });

  test('names an authentication failure the way the rest of the product does', () => {
    expect(assistantErrorNotice(assistant({ type: 'ProviderAuthError', message: 'invalid token' })))
      .toEqual({ text: 'Authentication failed for this provider. Please re-authenticate and retry.' });
  });

  test('shows nothing for a message without an error', () => {
    expect(assistantErrorNotice(assistant())).toBeNull();
  });
});
