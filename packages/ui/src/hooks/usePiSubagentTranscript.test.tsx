import { afterAll, beforeEach, expect, test } from 'bun:test';
import { Window } from 'happy-dom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { SessionResourcesSnapshot, TranscriptMessage, WireSubagentSummary } from '@pialo/contracts';

const browser = new Window({ url: 'http://localhost/' });
Object.assign(globalThis, {
  window: browser, document: browser.document, navigator: browser.navigator,
  HTMLElement: browser.HTMLElement, Event: browser.Event, CustomEvent: browser.CustomEvent,
  IS_REACT_ACT_ENVIRONMENT: true,
});

const { usePiSubagentTranscriptResult } = await import('./usePiSubagentTranscript');

const SUMMARY: WireSubagentSummary = {
  childSessionId: 'child-1',
  role: 'explore',
  description: 'Explore auth',
  status: 'completed',
  startedAt: 1,
};

const RESOURCES: SessionResourcesSnapshot = {
  sessionId: 'ses-parent',
  subagents: [SUMMARY],
  backgroundCommands: [],
};

const message = (entryId: string): TranscriptMessage => ({
  entryId,
  role: 'compactionSummary',
  summary: entryId,
  tokensBefore: 1,
  timestamp: 1,
});

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const Probe: React.FC<{
  childSessionId: string;
  loadTranscript: (childSessionId: string) => Promise<{ summary: WireSubagentSummary; messages: TranscriptMessage[] }>;
  refreshSignal?: SessionResourcesSnapshot | null;
  status?: WireSubagentSummary['status'];
}> = ({ childSessionId, loadTranscript, refreshSignal = null, status = 'completed' }) => {
  const { messages } = usePiSubagentTranscriptResult({
    childSessionId,
    open: true,
    status,
    refreshSignal,
    loadTranscript,
  });
  return (
    <span>
      {messages === undefined ? 'loading' : messages === null ? 'error' : `loaded:${messages.length}`}
    </span>
  );
};

let host: HTMLDivElement;
let root: Root;

const render = async (element: React.ReactElement) => {
  await act(async () => {
    root.render(<React.StrictMode>{element}</React.StrictMode>);
  });
};

beforeEach(async () => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterAll(async () => {
  await act(async () => root.unmount());
  host.remove();
  browser.happyDOM.abort();
});

test('settles a transcript read under StrictMode instead of staying on loading', async () => {
  const request = deferred<{ summary: WireSubagentSummary; messages: TranscriptMessage[] }>();
  await render(<Probe childSessionId="child-1" loadTranscript={() => request.promise} />);

  expect(host.textContent).toBe('loading');
  await act(async () => request.resolve({ summary: SUMMARY, messages: [message('a')] }));

  expect(host.textContent).toBe('loaded:1');
});

test('keeps a completed transcript read when the parent resources update mid-read', async () => {
  const request = deferred<{ summary: WireSubagentSummary; messages: TranscriptMessage[] }>();
  const loadTranscript = () => request.promise;
  await render(<Probe childSessionId="child-1" loadTranscript={loadTranscript} />);

  await render(<Probe childSessionId="child-1" loadTranscript={loadTranscript} refreshSignal={RESOURCES} />);
  await act(async () => request.resolve({ summary: SUMMARY, messages: [message('a'), message('b')] }));

  expect(host.textContent).toBe('loaded:2');
});

test('drops the previous child transcript when another child finishes loading later', async () => {
  const first = deferred<{ summary: WireSubagentSummary; messages: TranscriptMessage[] }>();
  const second = deferred<{ summary: WireSubagentSummary; messages: TranscriptMessage[] }>();
  const loadTranscript = (childSessionId: string) => (childSessionId === 'child-1' ? first.promise : second.promise);

  await render(<Probe childSessionId="child-1" loadTranscript={loadTranscript} />);
  await render(<Probe childSessionId="child-2" loadTranscript={loadTranscript} />);

  await act(async () => second.resolve({ summary: SUMMARY, messages: [message('b')] }));
  await act(async () => first.resolve({ summary: SUMMARY, messages: [message('a1'), message('a2')] }));

  expect(host.textContent).toBe('loaded:1');
});

test('shows the load error when the transcript read fails', async () => {
  const request = deferred<{ summary: WireSubagentSummary; messages: TranscriptMessage[] }>();
  await render(<Probe childSessionId="child-1" loadTranscript={() => request.promise} />);

  await act(async () => request.reject(new Error('Unknown subagent')));

  expect(host.textContent).toBe('error');
});
