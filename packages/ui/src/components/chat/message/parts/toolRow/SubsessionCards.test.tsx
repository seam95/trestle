import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

import type { SessionSummary, SubsessionProposal, WireJson } from '@pialo/contracts';

import { I18nProvider } from '@/lib/i18n';
import { piClient } from '@/lib/pi/client';
import type { ToolPart as ToolPartType } from '@/lib/pi/model';
import ToolPart from '../ToolPart';

const sessionSummary = (sessionId: string): SessionSummary => ({
  sessionId,
  directory: '/repo/alpha',
  title: 'Child',
  model: null,
  thinkingLevel: 'medium',
  isStreaming: false,
  messageCount: 1,
  updatedAt: 1,
  live: true,
});

describe('subsession cards', () => {
  let dom: Window;
  let root: Root | undefined;
  const savedGlobals = new Map<string, PropertyDescriptor | undefined>();
  const originalRespond = piClient.respondToTool;
  const originalList = piClient.listSubsessionProposals;
  const originalStart = piClient.startSubsessionProposal;
  const originalDismiss = piClient.dismissSubsessionProposal;
  const originalSubscribe = piClient.subscribePushes;

  beforeEach(() => {
    dom = new Window({ url: 'http://localhost/' });
    const values = {
      window: dom,
      document: dom.document,
      navigator: dom.navigator,
      Node: dom.Node,
      Element: dom.Element,
      HTMLElement: dom.HTMLElement,
      Event: dom.Event,
      MouseEvent: dom.MouseEvent,
      PointerEvent: dom.PointerEvent,
      getComputedStyle: dom.getComputedStyle.bind(dom),
      IS_REACT_ACT_ENVIRONMENT: true,
    };
    for (const [key, value] of Object.entries(values)) {
      savedGlobals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
  });

  afterEach(async () => {
    if (root) await act(async () => { root?.unmount(); });
    root = undefined;
    piClient.respondToTool = originalRespond;
    piClient.listSubsessionProposals = originalList;
    piClient.startSubsessionProposal = originalStart;
    piClient.dismissSubsessionProposal = originalDismiss;
    piClient.subscribePushes = originalSubscribe;
    await dom.happyDOM.close();
    for (const [key, descriptor] of savedGlobals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    savedGlobals.clear();
  });

  const renderPart = async (part: ToolPartType): Promise<HTMLElement> => {
    const { createRoot } = await import('react-dom/client');
    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <I18nProvider>
          <ToolPart part={part} isExpanded={false} onToggle={() => {}} isMobile={false} />
        </I18nProvider>,
      );
    });
    await act(async () => {});
    return container;
  };

  const offerPart = (toolCallId: string): ToolPartType => ({
    id: toolCallId,
    callID: toolCallId,
    sessionID: 'parent-session',
    messageID: 'message-1',
    type: 'tool',
    tool: 'start_session',
    state: {
      status: 'running',
      input: { initiation: 'offer', title: 'Plan the change' },
      time: { start: 1 },
    },
  });

  const proposalPart = (toolCallId: string, proposalId: string): ToolPartType => ({
    id: toolCallId,
    callID: toolCallId,
    sessionID: 'parent-session',
    messageID: 'message-1',
    type: 'tool',
    tool: 'start_session',
    state: {
      status: 'completed',
      input: { initiation: 'own_initiative', title: 'Follow up' },
      output: '',
      metadata: { details: { kind: 'subsession', proposalId } },
      time: { start: 1, end: 2 },
    },
  });

  const proposal = (proposalId: string): SubsessionProposal => ({
    proposalId,
    parentSessionId: 'parent-session',
    title: 'Follow up',
    prompt: 'Fix the flaky test',
    status: 'pending',
    createdAt: 1,
    expiresAt: 2,
  });

  test('ToolPart renders the offer inline and answers with a session choice', async () => {
    const calls: Array<{ sessionId: string; toolCallId: string; response: Record<string, WireJson> }> = [];
    piClient.respondToTool = async (sessionId, toolCallId, response) => {
      calls.push({ sessionId, toolCallId, response });
      return true;
    };
    const container = await renderPart(offerPart('call-offer'));
    expect(container.textContent).toContain('Start “Plan the change” in its own session?');
    const buttons = Array.from(container.querySelectorAll('button'));
    const newSession = buttons.find((button) => button.textContent?.trim() === 'New session');
    expect(Boolean(newSession)).toBe(true);
    await act(async () => { newSession?.click(); });
    expect(calls).toEqual([{
      sessionId: 'parent-session',
      toolCallId: 'call-offer',
      response: { choice: 'new_session' },
    }]);
  });

  test('ToolPart renders the proposal inline, starts it, and updates the status', async () => {
    const proposalId = 'task_0123456789ab';
    let starts = 0;
    piClient.listSubsessionProposals = async () => [proposal(proposalId)];
    piClient.subscribePushes = () => () => {};
    piClient.startSubsessionProposal = async () => {
      starts += 1;
      return sessionSummary('child-session');
    };
    const container = await renderPart(proposalPart('call-proposal', proposalId));
    expect(container.textContent).toContain('Proposed session');
    expect(container.textContent).toContain('Fix the flaky test');
    const start = Array.from(container.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Start session');
    expect(Boolean(start)).toBe(true);
    await act(async () => { start?.click(); });
    expect(starts).toBe(1);
    expect(container.textContent).toContain('This session is already running.');
  });

  test('ToolPart dismisses a pending proposal and updates the status', async () => {
    const proposalId = 'task_0123456789ab';
    let dismissals = 0;
    piClient.listSubsessionProposals = async () => [proposal(proposalId)];
    piClient.subscribePushes = () => () => {};
    piClient.dismissSubsessionProposal = async () => { dismissals += 1; };
    const container = await renderPart(proposalPart('call-dismiss', proposalId));
    const dismiss = Array.from(container.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Dismiss');
    expect(Boolean(dismiss)).toBe(true);
    await act(async () => { dismiss?.click(); });
    expect(dismissals).toBe(1);
    expect(container.textContent).toContain('This proposal was dismissed.');
  });
});
