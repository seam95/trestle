import { describe, expect, test } from 'bun:test';
import type { TranscriptMessage } from '@pialo/contracts';

import type { ShellMessage } from '@/lib/pi/model';
import {
  extractUserRecordText,
  projectSubagentTranscript,
  shellMessageToToolPart,
} from './piSubagentTranscriptModel';

const ZERO_USAGE = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

describe('projectSubagentTranscript', () => {
  test('merges toolCall and toolResult into one tool part and strips the role preamble', () => {
    const messages: TranscriptMessage[] = [
      {
        entryId: 'e1',
        role: 'user',
        timestamp: 100,
        content: 'You are a worker.\n\nTask: Run server tests and report failures.',
      },
      {
        entryId: 'e2',
        role: 'assistant',
        timestamp: 200,
        api: 'anthropic-messages',
        provider: 'anthropic',
        model: 'claude',
        usage: ZERO_USAGE,
        stopReason: 'toolUse',
        content: [
          {
            type: 'toolCall',
            id: 'call-1',
            name: 'bash',
            arguments: { command: 'bun test' },
          },
        ],
      },
      {
        entryId: 'e3',
        role: 'toolResult',
        timestamp: 300,
        toolCallId: 'call-1',
        toolName: 'bash',
        content: [{ type: 'text', text: '1 test failed' }],
        isError: true,
      },
    ];

    const records = projectSubagentTranscript(messages, 'child-1', 'completed', 'Stopped');
    expect(records).toHaveLength(2);
    expect(records[0]?.info.role).toBe('user');
    expect(extractUserRecordText(records[0]?.parts ?? [])).toBe('Run server tests and report failures.');

    const assistant = records[1];
    expect(assistant?.info.role).toBe('assistant');
    expect(assistant?.parts).toHaveLength(1);
    const toolPart = assistant?.parts[0];
    expect(toolPart?.type).toBe('tool');
    if (toolPart?.type === 'tool') {
      expect(toolPart.tool).toBe('bash');
      expect(toolPart.state.status).toBe('error');
      expect(toolPart.state.input).toEqual({ command: 'bun test' });
      if (toolPart.state.status === 'error') {
        expect(toolPart.state.error).toBe('1 test failed');
      }
    }
  });

  test('marks unresolved tool calls as running while active and stopped once finished', () => {
    const messages: TranscriptMessage[] = [
      {
        entryId: 'e1',
        role: 'assistant',
        timestamp: 200,
        api: 'anthropic-messages',
        provider: 'anthropic',
        model: 'claude',
        usage: ZERO_USAGE,
        stopReason: 'toolUse',
        content: [
          {
            type: 'toolCall',
            id: 'call-pending',
            name: 'read',
            arguments: { path: 'src/index.ts' },
          },
        ],
      },
    ];

    const whileRunning = projectSubagentTranscript(messages, 'child-1', 'running', 'Stopped');
    const runningTool = whileRunning[0]?.parts[0];
    expect(runningTool?.type).toBe('tool');
    if (runningTool?.type === 'tool') {
      expect(runningTool.state.status).toBe('running');
      expect(runningTool.state.input).toEqual({ path: 'src/index.ts' });
    }

    const afterStop = projectSubagentTranscript(messages, 'child-1', 'stopped', 'Stopped');
    const stoppedTool = afterStop[0]?.parts[0];
    expect(stoppedTool?.type).toBe('tool');
    if (stoppedTool?.type === 'tool') {
      expect(stoppedTool.state.status).toBe('error');
      if (stoppedTool.state.status === 'error') {
        expect(stoppedTool.state.error).toBe('Stopped');
        expect(stoppedTool.state.metadata).toEqual({ interrupted: true });
      }
    }
  });

  test('converts bashExecution shell messages into bash tool parts', () => {
    const shell: ShellMessage = {
      id: 'sh-1',
      sessionID: 'child-1',
      role: 'shell',
      time: { created: 400 },
      shellID: 'sh-1',
      command: 'git status',
      status: 'exited',
      exit: 0,
      output: { output: 'clean', cursor: 0, size: 5, truncated: false },
    };

    const part = shellMessageToToolPart(shell);
    expect(part.tool).toBe('bash');
    expect(part.state.status).toBe('completed');
    expect(part.state.input).toEqual({ command: 'git status' });
    if (part.state.status === 'completed') {
      expect(part.state.output).toBe('clean');
    }
  });
});
