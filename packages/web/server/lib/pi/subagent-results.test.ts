import { describe, expect, test } from 'vitest';

import type { ToolResultMessage } from '@earendil-works/pi-ai';
import type { AgentSession } from '@earendil-works/pi-coding-agent';

import { createSubagentResultReader } from './subagent-results.js';

const toolResult = (text: string, isError = false): ToolResultMessage => ({
  role: 'toolResult',
  toolCallId: 'call-1',
  toolName: 'subagent_result',
  content: [{ type: 'text', text }],
  isError,
  timestamp: 1,
});

const fakeSession = (messages: ToolResultMessage[]): AgentSession => {
  // SAFETY: confirm reads only sessionManager.buildSessionProjection, which this fixture supplies.
  return {
    sessionManager: {
      buildSessionProjection: () => ({ messages }),
    },
  } as AgentSession;
};

const readerFor = (generation: () => number) => {
  const acknowledged: string[] = [];
  const reader = createSubagentResultReader({
    recordsOf: () => new Map(),
    root: () => '/tmp',
    dataDir: '/tmp',
    agentDir: '/tmp',
    generation,
    acknowledgeCompletion: (_sessionId, executionId) => { acknowledged.push(executionId); },
  });
  return { reader, acknowledged };
};

const track = (reader: ReturnType<typeof readerFor>['reader'], session: AgentSession, signal?: AbortSignal): void => {
  reader.readTools('parent', () => session, 1).trackResultRead({
    toolCallId: 'call-1',
    executionId: 'exec-1',
    report: 'REPORT',
    signal,
  });
};

describe('subagent result confirmation', () => {
  test('acknowledges a successful report that remains in the model context', () => {
    let generation = 1;
    const { reader, acknowledged } = readerFor(() => generation);
    const session = fakeSession([toolResult('REPORT')]);
    track(reader, session);

    reader.confirm('parent', session, [toolResult('REPORT')]);
    expect(acknowledged).toEqual(['exec-1']);

    generation += 1;
    const later = fakeSession([toolResult('REPORT')]);
    track(reader, later);
    reader.confirm('parent', later, [toolResult('REPORT')]);
    expect(acknowledged).toEqual(['exec-1']);
  });

  test('keeps a report whose read was interrupted or failed', () => {
    const { reader, acknowledged } = readerFor(() => 1);
    const interrupted = new AbortController();
    interrupted.abort();
    const interruptedSession = fakeSession([toolResult('REPORT')]);
    track(reader, interruptedSession, interrupted.signal);
    reader.confirm('parent', interruptedSession, [toolResult('REPORT')]);

    const failedSession = fakeSession([toolResult('REPORT')]);
    track(reader, failedSession);
    reader.confirm('parent', failedSession, [toolResult('REPORT', true)]);

    expect(acknowledged).toEqual([]);
  });

  test('keeps a report that a context edit removed', () => {
    const { reader, acknowledged } = readerFor(() => 1);
    const session = fakeSession([]);
    track(reader, session);

    reader.confirm('parent', session, [toolResult('REPORT')]);
    expect(acknowledged).toEqual([]);
  });
});
