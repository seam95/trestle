import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import type { SessionManager } from '@earendil-works/pi-coding-agent';
import { SessionManager as PiSessionManager } from '@earendil-works/pi-coding-agent';
import type { AssistantMessage, Usage } from '@earendil-works/pi-ai';

import { repairDanglingToolCalls } from './session-repair.js';

let directory = '';

const usage = (): Usage => ({
  input: 1,
  output: 1,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 2,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
});

const assistant = (
  calls: Array<{ id: string; name: string }>,
  stopReason: AssistantMessage['stopReason'],
): AssistantMessage => ({
  role: 'assistant',
  content: calls.map((call) => ({ type: 'toolCall', id: call.id, name: call.name, arguments: {} })),
  api: 'openai-responses',
  provider: 'openai',
  model: 'test-model',
  usage: usage(),
  stopReason,
  timestamp: Date.now(),
});

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-pi-repair-'));
});

afterEach(() => {
  fs.rmSync(directory, { recursive: true, force: true });
});

const results = (manager: SessionManager) =>
  manager
    .buildSessionContext()
    .messages.flatMap((message) =>
      message.role === 'toolResult'
        ? [{ id: message.toolCallId, text: message.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('') }]
        : [],
    );

describe('repairDanglingToolCalls', () => {
  test('answers the unanswered tail calls once and leaves the answered one alone', () => {
    const manager = PiSessionManager.inMemory(directory);
    manager.appendMessage(assistant([{ id: 'call-1', name: 'read' }, { id: 'call-2', name: 'bash' }], 'toolUse'));
    manager.appendMessage({
      role: 'toolResult',
      toolCallId: 'call-1',
      toolName: 'read',
      content: [{ type: 'text', text: 'file body' }],
      isError: false,
      timestamp: Date.now(),
    });
    const repaired = repairDanglingToolCalls(manager);
    expect(repaired).toEqual([{ toolCallId: 'call-2', toolName: 'bash' }]);
    expect(results(manager).map((entry) => entry.id)).toEqual(['call-1', 'call-2']);
    expect(results(manager)[1]?.text).toContain('host restarted');
    expect(repairDanglingToolCalls(manager)).toEqual([]);
  });

  test('a truncated response explains the output limit instead of an aborted tool', () => {
    const manager = PiSessionManager.inMemory(directory);
    manager.appendMessage(assistant([{ id: 'call-1', name: 'write' }], 'length'));
    repairDanglingToolCalls(manager);
    expect(results(manager)[0]?.text).toContain('output token limit');
  });

  test('an empty or closed transcript needs no repair', () => {
    expect(repairDanglingToolCalls(PiSessionManager.inMemory(directory))).toEqual([]);
    const manager = PiSessionManager.inMemory(directory);
    manager.appendMessage(assistant([{ id: 'call-1', name: 'read' }], 'stop'));
    repairDanglingToolCalls(manager);
    manager.appendMessage(assistant([{ id: 'call-2', name: 'read' }], 'stop'));
    expect(repairDanglingToolCalls(manager)).toEqual([{ toolCallId: 'call-2', toolName: 'read' }]);
  });
});
