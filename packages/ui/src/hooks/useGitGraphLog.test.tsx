import { expect, jest, test } from 'bun:test';
import React, { act } from 'react';
import { Window } from 'happy-dom';

import type { GitAPI, GitLogResponse } from '@/lib/api/types';
import { useGitGraphLog } from './useGitGraphLog';

const page = (hash: string, nextCursor?: string): GitLogResponse => {
  const entry = {
    hash, date: '', message: hash, refs: '', body: '', author_name: '', author_email: '',
    filesChanged: 0, insertions: 0, deletions: 0, parents: [],
  };
  return { all: [entry], latest: entry, total: 1, nextCursor };
};

test('appends a page and discards the previous repository query on switch', async () => {
  const browser = new Window({ url: 'http://localhost/' });
  const originals = new Map<string, PropertyDescriptor | undefined>();
  for (const [name, value] of Object.entries({ window: browser, document: browser.document, IS_REACT_ACT_ENVIRONMENT: true })) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  jest.useFakeTimers();
  browser.setTimeout = globalThis.setTimeout;
  browser.clearTimeout = globalThis.clearTimeout;
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(document.createElement('div'));
  const readLog: NonNullable<GitAPI['getGitLog']> = (directory, options) => new Promise((resolve) => {
    requests.push({ directory, options, resolve });
  });
  const requests: Array<{
    directory: string;
    options: Parameters<typeof readLog>[1];
    resolve: (result: GitLogResponse) => void;
  }> = [];
  const git = { getGitLog: readLog };
  let graph: ReturnType<typeof useGitGraphLog> | undefined;
  function Probe({ directory }: { directory: string }) {
    graph = useGitGraphLog({ active: true, directory, git });
    return null;
  }
  const open = (directory: string) => act(async () => root.render(<Probe directory={directory} />));
  const resolveCurrent = (value: GitLogResponse) => act(async () => requests.at(-1)?.resolve(value));
  try {
    await open('/repo-a');
    await act(async () => graph?.updateFilter({ query: 'older' }));
    await act(async () => { jest.advanceTimersByTime(200); });
    await resolveCurrent(page('first', '0:100'));
    await act(async () => graph?.loadMore?.());
    expect(requests.at(-1)?.options).toMatchObject({ query: 'older', cursor: '0:100' });
    await resolveCurrent(page('second', '0:125'));
    expect(graph?.log?.all.map((entry) => entry.hash)).toEqual(['first', 'second']);

    await act(async () => graph?.loadMore?.());
    const oldPage = requests.at(-1);
    await open('/repo-b');
    expect(oldPage?.options?.signal?.aborted).toBe(true);
    expect(graph?.filter.query).toBe('');
    expect(graph?.log).toBeNull();
    await act(async () => oldPage?.resolve(page('old-page')));
    await act(async () => { jest.advanceTimersByTime(200); });
    const newRepo = requests.filter((request) => request.directory === '/repo-b');
    expect(newRepo).toHaveLength(1);
    expect(newRepo[0].options?.query).toBeUndefined();
    expect(newRepo[0].options?.cursor).toBe('0:0');
    await resolveCurrent(page('new-repo'));
    expect(graph?.log?.all.map((entry) => entry.hash)).toEqual(['new-repo']);
  } finally {
    await act(async () => root.unmount());
    jest.useRealTimers();
    browser.close();
    for (const [name, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
});
