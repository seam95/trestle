import { describe, expect, test } from 'bun:test';

import { buildTTSRequestBody, runChunkedTTSPlayback } from './useServerTTS';

describe('buildTTSRequestBody', () => {
  const config = { currentProviderId: 'provider', currentModelId: 'model' };

  test('adds the endpoint path only when one is given', () => {
    expect(buildTTSRequestBody('Hello', { baseURL: 'http://127.0.0.1:9/v1' }, config).endpointPath).toBeUndefined();
    expect(buildTTSRequestBody('Hello', { baseURL: 'http://127.0.0.1:9/v1', endpointPath: '/custom/speech' }, config).endpointPath)
      .toBe('/custom/speech');
  });
});

interface FakeAudioBuffer {
  duration: number;
}

interface FakeSource {
  handler: (() => void) | null;
}

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: Error) => void;
};

function makeDeferred<T>(): Deferred<T> {
  let settle: { resolve: Deferred<T>['resolve']; reject: Deferred<T>['reject'] } | null = null;
  const promise = new Promise<T>((resolve, reject) => {
    settle = { resolve, reject };
  });
  // The Promise executor runs synchronously, so `settle` is assigned before this returns.
  return {
    promise,
    resolve: (value) => settle?.resolve(value),
    reject: (reason) => settle?.reject(reason),
  };
}

function networkError(): Error {
  return new Error('network unreachable');
}

function abortError(): Error {
  const error = new Error('aborted');
  error.name = 'AbortError';
  return error;
}

function createPlaybackHarness(chunks: readonly string[], beforePlayback?: () => Promise<void>) {
  const controller = new AbortController();
  const fetches = chunks.map(() => makeDeferred<FakeAudioBuffer>());
  const scheduledChunks = chunks.map(() => makeDeferred<void>());
  const sources: FakeSource[] = [];
  let fetchCalls = 0;
  let firstScheduledCount = 0;
  let allEndedCount = 0;

  const runPromise = runChunkedTTSPlayback(chunks, {
    beforePlayback,
    signal: controller.signal,
    fetchChunk: () => {
      const request = fetches[fetchCalls];
      fetchCalls += 1;
      return request.promise;
    },
    scheduleChunk: (buffer, startAt) => {
      const source: FakeSource = { handler: null };
      return { source, endsAt: startAt + buffer.duration };
    },
    currentTime: () => 100,
    attachOnEnded: (source, handler) => {
      source.handler = handler;
    },
    onScheduled: (source) => {
      sources.push(source);
      scheduledChunks[sources.length - 1].resolve();
    },
    onFirstScheduled: () => {
      firstScheduledCount += 1;
    },
    onAllEnded: () => {
      allEndedCount += 1;
    },
  });

  return {
    controller,
    fetches,
    sources,
    scheduled: scheduledChunks.map((chunk) => chunk.promise),
    get firstScheduledCount() {
      return firstScheduledCount;
    },
    get allEndedCount() {
      return allEndedCount;
    },
    runPromise,
  };
}

describe('runChunkedTTSPlayback', () => {
  test('checks eligibility after synthesis and before scheduling the first chunk', async () => {
    const harness = createPlaybackHarness(['pending'], async () => { throw abortError(); });
    harness.fetches[0].resolve({ duration: 5 });
    await expect(harness.runPromise).rejects.toThrow('aborted');
    expect(harness.sources.length).toBe(0);
  });

  test('stopping during asynchronous playback authorization schedules no audio', async () => {
    const permission = makeDeferred<void>();
    const authorizing = makeDeferred<void>();
    const harness = createPlaybackHarness(['pending'], () => {
      authorizing.resolve();
      return permission.promise;
    });
    harness.fetches[0].resolve({ duration: 5 });
    await authorizing.promise;
    harness.controller.abort();
    permission.resolve();
    expect((await harness.runPromise).status).toBe('aborted');
    expect(harness.sources.length).toBe(0);
  });
  test('completes playback when every remaining fetch fails after the last scheduled chunk ends', async () => {
    const harness = createPlaybackHarness(['chunk one', 'chunk two', 'chunk three']);

    harness.fetches[0].resolve({ duration: 5 });
    await harness.scheduled[0];
    expect(harness.sources.length).toBe(1);

    // The only scheduled chunk finishes while later fetches are still pending.
    harness.sources[0].handler?.();

    harness.fetches[1].reject(networkError());
    harness.fetches[2].reject(networkError());
    const outcome = await harness.runPromise;

    expect(outcome).toEqual({ status: 'completed', scheduled: 1 });
    expect(harness.allEndedCount).toBe(1);
  });

  test('reports completion once all scheduled chunks have ended', async () => {
    const harness = createPlaybackHarness(['chunk one', 'chunk two']);

    harness.fetches[0].resolve({ duration: 5 });
    await harness.scheduled[0];
    harness.fetches[1].resolve({ duration: 4 });
    const outcome = await harness.runPromise;

    expect(outcome).toEqual({ status: 'completed', scheduled: 2 });
    expect(harness.firstScheduledCount).toBe(1);

    harness.sources[0].handler?.();
    expect(harness.allEndedCount).toBe(0);
    harness.sources[1].handler?.();
    expect(harness.allEndedCount).toBe(1);
  });

  test('reports an aborted outcome without completing playback', async () => {
    const harness = createPlaybackHarness(['chunk one', 'chunk two']);

    harness.fetches[0].resolve({ duration: 5 });
    await harness.scheduled[0];
    harness.controller.abort();
    harness.fetches[1].reject(abortError());

    const outcome = await harness.runPromise;
    expect(outcome).toEqual({ status: 'aborted', scheduled: 1 });

    harness.sources[0].handler?.();
    expect(harness.allEndedCount).toBe(0);
  });

  test('reports all-failed when every chunk fetch rejects without scheduling audio', async () => {
    const harness = createPlaybackHarness(['chunk one', 'chunk two']);

    harness.fetches[0].reject(networkError());
    harness.fetches[1].reject(networkError());

    const outcome = await harness.runPromise;
    expect(outcome).toEqual({ status: 'all-failed' });
    expect(harness.firstScheduledCount).toBe(0);
    expect(harness.allEndedCount).toBe(0);
  });
});
