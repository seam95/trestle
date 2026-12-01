import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { z } from 'zod';

import type {
  ExtensionContext,
  ToolCallEvent,
  ToolExecutionEndEvent,
  ToolResultEvent,
  ToolResultEventResult,
} from '@earendil-works/pi-coding-agent';

import { createWriteDiffExtension, type WriteDiffExtensionApi } from './write-diff.js';

type ToolCallHandler = (event: ToolCallEvent, ctx: ExtensionContext) => void | Promise<void>;
type ToolResultHandler = (event: ToolResultEvent) => ToolResultEventResult | void;
type ToolExecutionEndHandler = (event: ToolExecutionEndEvent) => void;
type SessionEndHandler = () => void;

type Registration =
  | ['tool_call', ToolCallHandler]
  | ['tool_result', ToolResultHandler]
  | ['tool_execution_end', ToolExecutionEndHandler]
  | ['agent_end' | 'session_shutdown', SessionEndHandler];

const writeDetailsSchema = z.object({
  patch: z.string().optional(),
  customTag: z.string().optional(),
  files: z
    .array(z.object({
      file: z.string(),
      additions: z.number(),
      deletions: z.number(),
      status: z.string().optional(),
    }))
    .optional(),
});

type WriteDetails = z.infer<typeof writeDetailsSchema>;

interface Harness {
  call: (input: { path: string; content: string }, callId: string) => Promise<void>;
  result: (
    input: { path: string; content: string },
    callId: string,
    outcome?: { isError?: boolean; details?: unknown },
  ) => ToolResultEventResult | void;
  endTool: (callId: string) => void;
  endSession: () => void;
}

const createHarness = (cwd: string): Harness => {
  let toolCallHandler: ToolCallHandler | undefined;
  let toolResultHandler: ToolResultHandler | undefined;
  let toolExecutionEndHandler: ToolExecutionEndHandler | undefined;
  let sessionEndHandler: SessionEndHandler | undefined;

  const api = {
    on(...registration: Registration) {
      if (registration[0] === 'tool_call') {
        toolCallHandler = registration[1];
        return;
      }
      if (registration[0] === 'tool_result') {
        toolResultHandler = registration[1];
        return;
      }
      if (registration[0] === 'tool_execution_end') {
        toolExecutionEndHandler = registration[1];
        return;
      }
      sessionEndHandler = registration[1];
    },
  };
  // SAFETY: the factory registers through the four `on` signatures this probe implements, and it calls no other member.
  createWriteDiffExtension()(api as WriteDiffExtensionApi);

  // SAFETY: the extension reads only `cwd` from each context it receives.
  const context = { cwd } as ExtensionContext;

  return {
    async call(input, callId) {
      await toolCallHandler?.({ type: 'tool_call', toolName: 'write', toolCallId: callId, input }, context);
    },
    result(input, callId, outcome = {}) {
      // SAFETY: the probe builds the write result shape the extension reads: its tool name, input and reported details.
      const toolResult = {
        type: 'tool_result',
        toolName: 'write',
        toolCallId: callId,
        input,
        content: [{ type: 'text', text: `Wrote ${input.path}` }],
        isError: outcome.isError ?? false,
        details: outcome.details,
      } as ToolResultEvent;
      return toolResultHandler?.(toolResult);
    },
    endTool(callId) {
      toolExecutionEndHandler?.({
        type: 'tool_execution_end',
        toolCallId: callId,
        toolName: 'write',
        result: {},
        isError: true,
      });
    },
    endSession() {
      sessionEndHandler?.();
    },
  };
};

const detailsOf = (result: ToolResultEventResult | void): WriteDetails => {
  if (result === undefined || !('details' in result)) return {};
  return writeDetailsSchema.parse(result.details);
};

describe('write-diff extension', () => {
  let cwd = '';

  beforeEach(async () => {
    cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-write-diff-'));
  });

  afterEach(async () => {
    await fs.rm(cwd, { recursive: true, force: true });
  });

  test('attaches a unified patch when creating a new non-empty file', async () => {
    const harness = createHarness(cwd);
    const input = { path: 'src/new.ts', content: 'const a = 1;\nconst b = 2;\n' };

    await harness.call(input, 'call-1');
    const details = detailsOf(harness.result(input, 'call-1'));

    expect(details.patch).toContain('@@ -0,0 +1,2 @@');
    expect(details.patch).toContain('+const a = 1;');
    expect(details.patch).toContain('+const b = 2;');
  });

  test('attaches a unified patch with additions and deletions when overwriting an existing file', async () => {
    const harness = createHarness(cwd);
    await fs.writeFile(path.join(cwd, 'notes.md'), 'alpha\nbeta\ngamma\n', 'utf-8');
    const input = { path: 'notes.md', content: 'alpha revised\nbeta\ndelta\nepsilon\n' };

    await harness.call(input, 'call-2');
    const details = detailsOf(harness.result(input, 'call-2'));

    expect(details.patch).toContain('-alpha');
    expect(details.patch).toContain('+alpha revised');
    expect(details.patch).toContain('-gamma');
    expect(details.patch).toContain('+delta');
    expect(details.patch).toContain('+epsilon');
  });

  test('reports a structured zero-count file diff for an empty new file and an identical overwrite', async () => {
    const harness = createHarness(cwd);

    const emptyInput = { path: 'empty.txt', content: '' };
    await harness.call(emptyInput, 'call-empty');
    expect(detailsOf(harness.result(emptyInput, 'call-empty')).files).toEqual([
      { file: 'empty.txt', additions: 0, deletions: 0, status: 'added' },
    ]);

    await fs.writeFile(path.join(cwd, 'same.txt'), 'line 1\nline 2\n', 'utf-8');
    const sameInput = { path: 'same.txt', content: 'line 1\r\nline 2\r\n' };
    await harness.call(sameInput, 'call-same');
    expect(detailsOf(harness.result(sameInput, 'call-same')).files).toEqual([
      { file: 'same.txt', additions: 0, deletions: 0, status: 'modified' },
    ]);
  });

  test('leaves errors, an already reported diff, and binary files alone', async () => {
    const harness = createHarness(cwd);

    const failedInput = { path: 'err.txt', content: 'hello' };
    await harness.call(failedInput, 'call-err');
    expect(harness.result(failedInput, 'call-err', { isError: true })).toBeUndefined();

    const reportedInput = { path: 'existing.txt', content: 'hello' };
    await harness.call(reportedInput, 'call-existing');
    expect(harness.result(reportedInput, 'call-existing', {
      details: { patch: '--- a\n+++ a\n@@ -0,0 +1,1 @@\n+hello\n' },
    })).toBeUndefined();

    await fs.writeFile(path.join(cwd, 'bin.dat'), Buffer.from([0x00, 0x01, 0x02]));
    const binaryInput = { path: 'bin.dat', content: 'text' };
    await harness.call(binaryInput, 'call-bin');
    expect(harness.result(binaryInput, 'call-bin')).toBeUndefined();
  });

  test('forgets a pending snapshot when the session ends', async () => {
    const harness = createHarness(cwd);
    const input = { path: 'stale.txt', content: 'first\n' };

    await harness.call(input, 'call-stale');
    harness.endSession();

    expect(harness.result(input, 'call-stale')).toBeUndefined();
  });

  test('preserves existing details fields, skips filediff results, and strips @ prefixes', async () => {
    const harness = createHarness(cwd);

    const keepInput = { path: '@src/prefixed.ts', content: 'line 1\n' };
    await harness.call(keepInput, 'call-keep');
    const kept = detailsOf(harness.result(keepInput, 'call-keep', { details: { customTag: 'keep-me' } }));
    expect(kept.customTag).toBe('keep-me');
    expect(kept.patch).toContain('--- src/prefixed.ts');
    expect(kept.patch).not.toContain('@src/prefixed.ts');

    const filediffInput = { path: 'already.ts', content: 'line 1\n' };
    await harness.call(filediffInput, 'call-fd');
    expect(harness.result(filediffInput, 'call-fd', { details: { filediff: { file: 'already.ts' } } })).toBeUndefined();
  });

  test('skips overlapping writes to the same path in one batch and recovers after completion', async () => {
    const harness = createHarness(cwd);
    await fs.writeFile(path.join(cwd, 'shared.txt'), 'v0\n', 'utf-8');

    const first = { path: 'shared.txt', content: 'v1\n' };
    const second = { path: 'shared.txt', content: 'v2\n' };
    await Promise.all([
      harness.call(first, 'call-1'),
      harness.call(second, 'call-2'),
    ]);

    expect(detailsOf(harness.result(first, 'call-1')).patch).toContain('+v1');
    expect(harness.result(second, 'call-2')).toBeUndefined();

    await fs.writeFile(path.join(cwd, 'shared.txt'), 'v2\n', 'utf-8');
    const third = { path: 'shared.txt', content: 'v3\n' };
    await harness.call(third, 'call-3');
    const thirdDetails = detailsOf(harness.result(third, 'call-3'));
    expect(thirdDetails.patch).toContain('-v2');
    expect(thirdDetails.patch).toContain('+v3');
  });

  test('skips synchronous Myers diff when an overwrite exceeds the line-product bound', async () => {
    const harness = createHarness(cwd);
    const oldText = Array.from({ length: 1600 }, (_, i) => `old-${i}`).join('\n') + '\n';
    const newText = Array.from({ length: 1600 }, (_, i) => `new-${i}`).join('\n') + '\n';
    await fs.writeFile(path.join(cwd, 'huge.txt'), oldText, 'utf-8');

    const input = { path: 'huge.txt', content: newText };
    await harness.call(input, 'call-huge');
    expect(harness.result(input, 'call-huge')).toBeUndefined();
  });

  test('releases in-flight tracking when a blocked call ends without tool_result', async () => {
    const harness = createHarness(cwd);
    await fs.writeFile(path.join(cwd, 'guarded.txt'), 'before\n', 'utf-8');

    const blocked = { path: 'guarded.txt', content: 'blocked\n' };
    await harness.call(blocked, 'call-blocked');
    harness.endTool('call-blocked');

    const allowed = { path: 'guarded.txt', content: 'after\n' };
    await harness.call(allowed, 'call-allowed');
    const details = detailsOf(harness.result(allowed, 'call-allowed'));
    expect(details.patch).toContain('-before');
    expect(details.patch).toContain('+after');
  });

  test('decodes percent-encoded file URLs when reading the before snapshot', async () => {
    const harness = createHarness(cwd);
    const spacedPath = path.join(cwd, 'my notes.txt');
    await fs.writeFile(spacedPath, 'old line\n', 'utf-8');

    const input = { path: pathToFileURL(spacedPath).href, content: 'new line\n' };
    await harness.call(input, 'call-url');
    const details = detailsOf(harness.result(input, 'call-url'));
    expect(details.patch).toContain('-old line');
    expect(details.patch).toContain('+new line');
  });
});
