import { describe, expect, test, vi } from 'vitest';

import type { AgentSession } from '@earendil-works/pi-coding-agent';
import type { ExtUiRequest } from '@pialo/contracts';

import { createWebUiRuntime, stripAnsi } from './web-ui-context.js';

const fakeSession = (pending: string[] = []): AgentSession => {
  // SAFETY: the context reads only the agent tool-call set and messages from the session.
  return Object.assign({} as AgentSession, {
    agent: { state: { pendingToolCalls: new Set(pending) } },
    messages: [],
  });
};

describe('web UI context', () => {
  test('select strips ANSI for display and returns the original option', async () => {
    const published: ExtUiRequest[] = [];
    const runtime = createWebUiRuntime({
      publish: (request) => published.push(request),
      notifyState: () => {},
    });
    const session = runtime.attachSession({
      sessionId: 'session-1',
      session: fakeSession(),
      projectToolInput: (value) => value,
    });
    const answer = session.uiContext.select('Pick \u001b[31mone\u001b[0m', ['\u001b[32mred\u001b[0m', 'blue']);
    const request = runtime.pendingFor('session-1');
    expect(request?.kind).toBe('select');
    if (request?.kind === 'select') {
      expect(request.title).toBe('Pick one');
      expect(request.options).toEqual(['red', 'blue']);
    }
    runtime.reply({ id: request?.id ?? '', value: 'red' });
    await expect(answer).resolves.toBe('\u001b[32mred\u001b[0m');
    expect(runtime.pendingCount()).toBe(0);
    expect(published.some((entry) => entry.kind === 'dismiss')).toBe(true);
  });

  test('a late duplicate reply is idempotent and the first reply dismisses other clients', async () => {
    const runtime = createWebUiRuntime({ publish: () => {}, notifyState: () => {} });
    const session = runtime.attachSession({
      sessionId: 'session-1',
      session: fakeSession(),
      projectToolInput: (value) => value,
    });
    const answer = session.uiContext.confirm('Continue?', 'Proceed');
    const request = runtime.pendingFor('session-1');
    runtime.reply({ id: request?.id ?? '', value: true });
    await expect(answer).resolves.toBe(true);
    expect(runtime.reply({ id: request?.id ?? '', value: false })).toEqual({ ok: true });
  });

  test('timeout and abort dismiss the dialog and resolve undefined', async () => {
    vi.useFakeTimers();
    try {
      const runtime = createWebUiRuntime({ publish: () => {}, notifyState: () => {} });
      const session = runtime.attachSession({
        sessionId: 'session-1',
        session: fakeSession(),
        projectToolInput: (value) => value,
      });
      const timed = session.uiContext.input('Value', 'type here', { timeout: 50 });
      vi.advanceTimersByTime(60);
      await expect(timed).resolves.toBeUndefined();

      const controller = new AbortController();
      const aborted = session.uiContext.input('Edit', 'prefill', { signal: controller.signal });
      controller.abort();
      await expect(aborted).resolves.toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  test('selectForToolCall anchors the dialog on the running tool', async () => {
    const runtime = createWebUiRuntime({ publish: () => {}, notifyState: () => {} });
    const session = runtime.attachSession({
      sessionId: 'session-1',
      session: fakeSession(['call-9']),
      projectToolInput: (value) => value,
    });
    const answer = session.toolCallDialog.selectForToolCall(
      { toolCallId: 'call-9', toolInput: { path: '/tmp/a' } },
      'Allow?',
      ['Deny', 'Allow once'],
    );
    const request = runtime.pendingFor('session-1');
    expect(request?.kind).toBe('select');
    if (request?.kind === 'select') {
      expect(request.anchor?.toolCallId).toBe('call-9');
      expect(request.anchor?.toolInput).toEqual({ path: '/tmp/a' });
    }
    runtime.reply({ id: request?.id ?? '', value: 'Allow once' });
    await expect(answer).resolves.toBe('Allow once');
  });

  test('stripAnsi removes OSC and CSI sequences', () => {
    expect(stripAnsi('\u001b]0;title\u0007hello \u001b[1mworld\u001b[0m')).toBe('hello world');
  });
});
