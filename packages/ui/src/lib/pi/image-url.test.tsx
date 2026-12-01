import { expect, mock, test } from 'bun:test';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Window } from 'happy-dom';
import { switchRuntimeEndpoint } from '@/lib/runtime-switch';

const fetches: string[] = [];
const fixtureResponses = new Map<string, Response>();

mock.module('@/lib/runtime-fetch', () => ({
  runtimeFetch: async (path: string) => {
    fetches.push(path);
    return fixtureResponses.get(path) ?? new Response(
      new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
      { status: 200, headers: { 'content-type': 'image/png' } },
    );
  },
}));

const {
  PiImageCache,
  fetchPiImageBlob,
  isPiImageRef,
  piImageCache,
  useResolvedPiImageSrc,
} = await import('./image-url');

const identity = { runtimeKey: 'runtime-a', apiBaseUrl: 'http://127.0.0.1:5173' };
const ref = (hash: string) => `/api/pi/images/session-1/${hash}`;
const first = ref('a'.repeat(64));
const second = ref('b'.repeat(64));

test('accepts only strict protected image references', async () => {
  expect(isPiImageRef(first)).toBe(true);
  for (const invalid of [
    '/api/pi/images/session-1/not-a-hash',
    '/api/pi/images/../escape/' + 'a'.repeat(64),
    '/api/pi/images/session-1/' + 'a'.repeat(64) + '/extra',
    '/api/fs/raw?path=x',
    null,
  ]) {
    expect(isPiImageRef(invalid)).toBe(false);
    await expect(fetchPiImageBlob(invalid ?? '')).rejects.toThrow('Invalid Pi image reference');
  }
});

test('rejects unsupported image types and oversized bodies', async () => {
  const wrongType = new PiImageCache({
    fetchBlob: async () => new Blob(['text'], { type: 'text/plain' }),
    createObjectUrl: () => 'blob:wrong',
    revokeObjectUrl: () => {},
  });
  const wrongLease = wrongType.retain(first, identity);
  expect(wrongLease).not.toBeNull();
  await expect(wrongLease?.load()).rejects.toThrow('Unsupported image type');

  const oversized = new PiImageCache({
    fetchBlob: async () => ({ type: 'image/png', size: 20 * 1024 * 1024 + 1 }) as Blob,
    createObjectUrl: () => 'blob:large',
    revokeObjectUrl: () => {},
  });
  const largeLease = oversized.retain(first, identity);
  await expect(largeLease?.load()).rejects.toThrow('Image size is out of bounds');
});

test('cancels a streamed image once it exceeds the byte limit without a content length', async () => {
  const path = ref('c'.repeat(64));
  const chunk = new Uint8Array(1024 * 1024);
  let cancelled = false;
  let reads = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(chunk);
      if (++reads === 24) controller.close();
    },
    cancel() { cancelled = true; },
  });
  fixtureResponses.set(path, new Response(body, { headers: { 'content-type': 'image/png' } }));
  try {
    await expect(fetchPiImageBlob(path)).rejects.toThrow('Asset exceeds preview limit');
    expect(cancelled).toBe(true);
    expect(reads).toBeLessThan(24);
  } finally {
    fixtureResponses.delete(path);
  }
});

test('evicts least recently used entries and keeps retained images', async () => {
  let objectUrls = 0;
  const revoked: string[] = [];
  const cache = new PiImageCache({
    fetchBlob: async () => new Blob([new Uint8Array(10)], { type: 'image/png' }),
    maxBytes: 15,
    maxEntries: 8,
    createObjectUrl: () => `blob:${++objectUrls}`,
    revokeObjectUrl: (url) => revoked.push(url),
  });

  const firstLease = cache.retain(first, identity);
  expect(await firstLease?.load()).toBe('blob:1');
  firstLease?.release();

  const secondLease = cache.retain(second, identity);
  expect(await secondLease?.load()).toBe('blob:2');
  expect(revoked).toEqual(['blob:1']);
  secondLease?.release();

  const refetched = cache.retain(first, identity);
  expect(await refetched?.load()).toBe('blob:3');
  expect(revoked).toEqual(['blob:1', 'blob:2']);

  const held = cache.retain(second, identity);
  await held?.load();
  expect(revoked).toEqual(['blob:1', 'blob:2']);
  refetched?.release();
  expect(revoked).toContain('blob:3');
  held?.release();
});

test('keys the same path by runtime identity', async () => {
  const calls: string[] = [];
  const cache = new PiImageCache({
    fetchBlob: async (path) => {
      calls.push(path);
      return new Blob([new Uint8Array(4)], { type: 'image/png' });
    },
    createObjectUrl: () => `blob:${calls.length}`,
    revokeObjectUrl: () => {},
  });

  const local = cache.retain(first, identity);
  await local?.load();
  const remote = cache.retain(first, { runtimeKey: 'runtime-b', apiBaseUrl: 'https://remote.example' });
  await remote?.load();

  expect(calls).toEqual([first, first]);
  expect(local?.url).not.toBe(remote?.url);
});

test('never shows the previous object url while a protected image switches', async () => {
  const dom = new Window();
  const globals = {
    window: dom,
    document: dom.document,
    HTMLElement: dom.HTMLElement,
    CustomEvent: dom.CustomEvent,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const previous = Object.keys(globals).map((name) => (
    [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const
  ));
  for (const [name, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const renders: Array<{ src: string; resolved: string | null }> = [];
  function Probe({ src }: { src: string }) {
    const resolved = useResolvedPiImageSrc(src);
    renders.push({ src, resolved: resolved.src });
    return null;
  }
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);

  try {
    piImageCache.clear();
    await act(async () => {
      root.render(<Probe src={first} />);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const firstUrl = renders.find((entry) => entry.src === first && entry.resolved)?.resolved;
    expect(firstUrl).toBeTruthy();

    renders.length = 0;
    await act(async () => {
      root.render(<Probe src={second} />);
    });
    expect(renders.filter((entry) => entry.src === second).every((entry) => entry.resolved !== firstUrl)).toBe(true);

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const secondUrl = renders.find((entry) => entry.src === second && entry.resolved)?.resolved;
    expect(secondUrl).toBeTruthy();
    expect(secondUrl).not.toBe(firstUrl);

    renders.length = 0;
    await act(async () => {
      switchRuntimeEndpoint({ apiBaseUrl: 'http://127.0.0.1:5174', runtimeKey: 'other-host' });
    });
    expect(renders.some((entry) => entry.resolved === null)).toBe(true);
    expect(renders.every((entry) => entry.resolved !== secondUrl)).toBe(true);
    expect(fetches.filter((path) => path === second)).toHaveLength(2);
  } finally {
    await act(async () => {
      root.unmount();
    });
    dom.close();
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
});
