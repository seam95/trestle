import { afterEach, describe, expect, test, vi } from 'vitest';
import type { SubagentExecutionResult } from '@pialo/contracts';

import { deferred } from '../shared/deferred.js';

import { createDelegationSettingController } from './delegation-settings.js';
import type { PiSessionEntry } from './session-lifecycle.js';

const parentEntry = (isIdle: () => boolean): PiSessionEntry => {
  const entry = {
    session: {
      sessionId: 'parent-1',
      get isIdle() {
        return isIdle();
      },
    },
    disposed: false,
  };
  // SAFETY: the completion queue reads only session.sessionId, session.isIdle and disposed.
  return entry as PiSessionEntry;
};

const execution = (executionId: string, report: string): SubagentExecutionResult => ({
  childSessionId: `child-${executionId}`,
  role: 'worker',
  description: `run ${executionId}`,
  execution: { executionId, status: 'completed', startedAt: 1 },
  report,
});

type ControllerDependencies = Parameters<typeof createDelegationSettingController>[0];
type SendCompletion = NonNullable<ControllerDependencies['sendCompletion']>;

function controllerWith(sendCompletion: SendCompletion) {
  return createDelegationSettingController({
    isEnabled: { subagents: () => true, subsessions: () => true },
    stopActive: async () => {},
    sessions: () => [],
    inputQueue: () => ({ holdInputs: () => {}, resumeInputs: async () => {} }),
    onChanged: () => {},
    sendCompletion,
  });
}

afterEach(() => {
  vi.useRealTimers();
});

describe('subagent completion delivery', () => {
  test('two settled background runs wake an idle parent once', async () => {
    vi.useFakeTimers();
    const parent = parentEntry(() => true);
    const send = vi.fn<SendCompletion>(async () => {});
    const controller = controllerWith(send);

    controller.enqueueSubagentCompletion(parent, execution('exec-1', 'FIRST REPORT'));
    controller.enqueueSubagentCompletion(parent, execution('exec-2', 'SECOND REPORT'));
    expect(send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(50);

    expect(send).toHaveBeenCalledTimes(1);
    const [, text, details] = send.mock.calls[0] ?? [];
    expect(text).toMatch(/<child-session-id>child-exec-1<\/child-session-id>[\s\S]*<execution-id>exec-1<\/execution-id>[\s\S]*FIRST REPORT/);
    expect(text).toMatch(/<child-session-id>child-exec-2<\/child-session-id>[\s\S]*<execution-id>exec-2<\/execution-id>[\s\S]*SECOND REPORT/);
    expect(details).toEqual({
      completions: [
        { childSessionId: 'child-exec-1', executionId: 'exec-1', status: 'completed' },
        { childSessionId: 'child-exec-2', executionId: 'exec-2', status: 'completed' },
      ],
    });

    // 同一个执行再次回调不再唤醒父会话
    controller.enqueueSubagentCompletion(parent, execution('exec-1', 'FIRST REPORT'));
    await vi.advanceTimersByTimeAsync(50);
    expect(send).toHaveBeenCalledTimes(1);
  });

  test('a report whose final result was already read does not wake the parent', async () => {
    vi.useFakeTimers();
    const parent = parentEntry(() => true);
    const send = vi.fn<SendCompletion>(async () => {});
    const controller = controllerWith(send);

    controller.acknowledgeSubagentResult(parent, 'exec-1');
    controller.enqueueSubagentCompletion(parent, execution('exec-1', 'FIRST REPORT'));
    await vi.advanceTimersByTimeAsync(50);
    expect(send).not.toHaveBeenCalled();
  });

  test('acknowledging one queued report leaves the rest of the batch deliverable', async () => {
    vi.useFakeTimers();
    const idle = { value: false };
    const parent = parentEntry(() => idle.value);
    const send = vi.fn<SendCompletion>(async () => {});
    const controller = controllerWith(send);

    controller.enqueueSubagentCompletion(parent, execution('exec-1', 'FIRST REPORT'));
    controller.enqueueSubagentCompletion(parent, execution('exec-2', 'SECOND REPORT'));
    controller.acknowledgeSubagentResult(parent, 'exec-1');
    idle.value = true;
    controller.onSessionSettled(parent);
    await vi.advanceTimersByTimeAsync(0);

    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[1]).toContain('SECOND REPORT');
    expect(send.mock.calls[0]?.[1]).not.toContain('FIRST REPORT');
  });

  test('a busy parent receives each report once at its next safe boundary', async () => {
    vi.useFakeTimers();
    const idle = { value: false };
    const parent = parentEntry(() => idle.value);
    const send = vi.fn<SendCompletion>(async () => {});
    const controller = controllerWith(send);

    controller.enqueueSubagentCompletion(parent, execution('exec-1', 'FIRST REPORT'));
    controller.enqueueSubagentCompletion(parent, execution('exec-2', 'SECOND REPORT'));
    await vi.advanceTimersByTimeAsync(50);
    expect(send).not.toHaveBeenCalled();

    idle.value = true;
    controller.onSessionSettled(parent);
    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[1]).toContain('FIRST REPORT');
    expect(send.mock.calls[0]?.[1]).toContain('SECOND REPORT');

    controller.onSessionSettled(parent);
    await vi.advanceTimersByTimeAsync(50);
    expect(send).toHaveBeenCalledTimes(1);
  });

  test('a failed delivery after the plugin is disabled is not restored', async () => {
    vi.useFakeTimers();
    const parent = parentEntry(() => true);
    const started = deferred<void>();
    const failed = deferred<void>();
    const send = vi.fn<SendCompletion>()
      .mockImplementationOnce(() => {
        started.resolve();
        return failed.promise;
      });
    const controller = controllerWith(send);

    controller.enqueueSubagentCompletion(parent, execution('exec-1', 'FIRST REPORT'));
    await vi.advanceTimersByTimeAsync(50);
    await started.promise;
    await controller.apply(false);
    await controller.apply(true);
    failed.reject(new Error('offline'));
    await vi.advanceTimersByTimeAsync(0);
    controller.onSessionSettled(parent);
    await vi.advanceTimersByTimeAsync(50);

    expect(send).toHaveBeenCalledTimes(1);
  });

  test('a report acknowledged during a failed delivery is not retried', async () => {
    vi.useFakeTimers();
    const parent = parentEntry(() => true);
    const started = deferred<void>();
    const failed = deferred<void>();
    const send = vi.fn<SendCompletion>()
      .mockImplementationOnce(() => {
        started.resolve();
        return failed.promise;
      })
      .mockResolvedValue(undefined);
    const controller = controllerWith(send);

    controller.enqueueSubagentCompletion(parent, execution('exec-1', 'FIRST REPORT'));
    controller.enqueueSubagentCompletion(parent, execution('exec-2', 'SECOND REPORT'));
    await vi.advanceTimersByTimeAsync(50);
    await started.promise;
    controller.acknowledgeSubagentResult(parent, 'exec-1');
    failed.reject(new Error('offline'));
    await vi.advanceTimersByTimeAsync(0);
    controller.onSessionSettled(parent);
    await vi.advanceTimersByTimeAsync(50);

    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1]?.[1]).toContain('SECOND REPORT');
    expect(send.mock.calls[1]?.[1]).not.toContain('FIRST REPORT');
  });

  test('a report arriving during an earlier delivery wakes the parent after that run settles', async () => {
    vi.useFakeTimers();
    const idle = { value: true };
    const parent = parentEntry(() => idle.value);
    const firstDelivery = deferred<void>();
    const send = vi.fn<SendCompletion>()
      .mockImplementationOnce(() => {
        idle.value = false;
        return firstDelivery.promise;
      })
      .mockResolvedValue(undefined);
    const controller = controllerWith(send);

    controller.enqueueSubagentCompletion(parent, execution('exec-1', 'FIRST REPORT'));
    await vi.advanceTimersByTimeAsync(50);
    controller.enqueueSubagentCompletion(parent, execution('exec-2', 'SECOND REPORT'));
    await vi.advanceTimersByTimeAsync(50);
    expect(send).toHaveBeenCalledTimes(1);

    idle.value = true;
    controller.onSessionSettled(parent);
    firstDelivery.resolve();
    await vi.advanceTimersByTimeAsync(50);

    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1]?.[1]).toContain('SECOND REPORT');
  });

  test('a failed delivery keeps the report for the next boundary', async () => {
    vi.useFakeTimers();
    const parent = parentEntry(() => true);
    const send = vi.fn<SendCompletion>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(undefined);
    const controller = controllerWith(send);

    controller.enqueueSubagentCompletion(parent, execution('exec-1', 'FIRST REPORT'));
    await vi.advanceTimersByTimeAsync(50);
    expect(send).toHaveBeenCalledTimes(1);

    controller.onSessionSettled(parent);
    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1]?.[1]).toContain('FIRST REPORT');

    controller.onSessionSettled(parent);
    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(2);
  });
});

const stopped = (executionId: string, stoppedBy: 'agent' | 'user' | 'system'): SubagentExecutionResult => ({
  childSessionId: `child-${executionId}`,
  role: 'worker',
  description: `run ${executionId}`,
  execution: { executionId, status: 'stopped', startedAt: 1, stoppedBy },
  report: 'partial report',
});

const failed = (executionId: string, error: string): SubagentExecutionResult => ({
  childSessionId: `child-${executionId}`,
  role: 'worker',
  description: `run ${executionId}`,
  execution: { executionId, status: 'failed', startedAt: 1, error },
  report: '',
});

describe('subagent termination notifications', () => {
  test('a user stop wakes the parent while a system stop stays in history', async () => {
    vi.useFakeTimers();
    const parent = parentEntry(() => true);
    const send = vi.fn<SendCompletion>(async () => {});
    const controller = controllerWith(send);

    controller.enqueueSubagentCompletion(parent, stopped('exec-user', 'user'));
    controller.enqueueSubagentCompletion(parent, stopped('exec-system', 'system'));
    await vi.advanceTimersByTimeAsync(50);

    expect(send).toHaveBeenCalledTimes(1);
    const [, text, details] = send.mock.calls[0] ?? [];
    expect(text).toContain('<status>stopped</status>');
    expect(text).toContain('<stopped-by>user</stopped-by>');
    expect(text).toContain('was stopped by user');
    expect(text).toContain('partial report');
    expect(text).not.toContain('exec-system');
    expect(details).toEqual({
      childSessionId: 'child-exec-user',
      executionId: 'exec-user',
      status: 'stopped',
      stoppedBy: 'user',
    });
  });

  test('a failed run reports its reason', async () => {
    vi.useFakeTimers();
    const parent = parentEntry(() => true);
    const send = vi.fn<SendCompletion>(async () => {});
    const controller = controllerWith(send);

    controller.enqueueSubagentCompletion(parent, failed('exec-failed', 'the model is offline'));
    await vi.advanceTimersByTimeAsync(50);

    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[1]).toContain('failed: the model is offline');
  });

  test('a disabled plugin keeps a finished run out of the transcript', async () => {
    vi.useFakeTimers();
    const parent = parentEntry(() => true);
    const send = vi.fn<SendCompletion>(async () => {});
    const controller = createDelegationSettingController({
      isEnabled: { subagents: () => false, subsessions: () => false },
      stopActive: async () => {},
      sessions: () => [],
      inputQueue: () => ({ holdInputs: () => {}, resumeInputs: async () => {} }),
      onChanged: () => {},
      sendCompletion: send,
    });

    controller.enqueueSubagentCompletion(parent, execution('exec-1', 'FIRST REPORT'));
    await vi.advanceTimersByTimeAsync(50);
    expect(send).not.toHaveBeenCalled();
  });
});
