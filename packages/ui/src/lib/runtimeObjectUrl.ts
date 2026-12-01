import React from 'react';
import { runtimeFetch } from '@/lib/runtime-fetch';
import { getRuntimeApiBaseUrl, getRuntimeKey } from '@/lib/runtime-switch';

const CACHE_LIMIT = 200;

const RASTER_IMAGE = /^image\/(?:png|jpeg|webp|gif)\b/;

const toDataUrl = (blob: Blob): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result || ''));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

type CacheEntry = {
  url?: string;
  promise?: Promise<string | null>;
};

const cache = new Map<string, CacheEntry>();

export interface RuntimeObjectUrlOptions {
  runtimeKey?: string;
  retryEpoch?: number;
  maxBytes?: number;
  allowedPathPrefix?: string;
}

const cacheKey = (path: string, query: string, options?: RuntimeObjectUrlOptions): string => [
  getRuntimeApiBaseUrl() || 'same-origin',
  options?.runtimeKey ?? getRuntimeKey() ?? 'local',
  options?.retryEpoch ?? 0,
  path,
  query,
].join('|');

const trimCache = (): void => {
  while (cache.size > CACHE_LIMIT) {
    const firstKey = cache.keys().next().value;
    if (typeof firstKey !== 'string') return;
    const entry = cache.get(firstKey);
    if (entry?.url && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(entry.url);
    }
    cache.delete(firstKey);
  }
};

const loadObjectUrl = (key: string, path: string, query: string, options?: RuntimeObjectUrlOptions): Promise<string | null> => {
  const cached = cache.get(key);
  if (cached?.url) return Promise.resolve(cached.url);
  if (cached?.promise) return cached.promise;

  const promise = runtimeFetch(path, {
    method: 'GET',
    headers: { Accept: 'image/*' },
    query: new URLSearchParams(query),
  })
    .then(async (response) => {
      if (!response.ok) return null;
      if (options?.allowedPathPrefix && !path.startsWith(options.allowedPathPrefix)) return null;
      if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return null;
      const blob = await response.blob();
      if (options?.maxBytes !== undefined && blob.size > options.maxBytes) return null;
      const url = RASTER_IMAGE.test(blob.type) ? URL.createObjectURL(blob) : await toDataUrl(blob);
      cache.set(key, { url });
      trimCache();
      return url;
    })
    .catch(() => null)
    .finally(() => {
      const entry = cache.get(key);
      if (entry?.promise === promise && !entry.url) {
        cache.delete(key);
      }
    });

  cache.set(key, { promise });
  return promise;
};

export type RuntimeObjectUrl = {
  url: string | null;
  failed: boolean;
};

export const useRuntimeObjectUrl = (
  path: string | null,
  query: string,
  options?: RuntimeObjectUrlOptions,
): RuntimeObjectUrl => {
  const key = path ? cacheKey(path, query, options) : null;
  const [state, setState] = React.useState<RuntimeObjectUrl>(() => ({
    url: key ? cache.get(key)?.url ?? null : null,
    failed: false,
  }));

  React.useEffect(() => {
    const settle = (url: string | null, failed: boolean) => setState((previous) => (
      previous.url === url && previous.failed === failed ? previous : { url, failed }
    ));
    if (!key || !path) {
      settle(null, false);
      return;
    }

    const cached = cache.get(key)?.url;
    if (cached) {
      settle(cached, false);
      return;
    }

    let cancelled = false;
    settle(null, false);
    void loadObjectUrl(key, path, query, options).then((url) => {
      if (!cancelled) settle(url, url === null);
    });

    return () => {
      cancelled = true;
    };
  }, [key, path, query, options?.allowedPathPrefix, options?.maxBytes, options?.retryEpoch, options?.runtimeKey]);

  return state;
};
