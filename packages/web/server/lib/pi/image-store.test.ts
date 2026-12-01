import { describe, expect, test } from 'vitest';

import { isRefImage, type RefImage, type WireImage } from '@pialo/contracts';

import {
  createImageStore,
  findImageBlock,
  imageDimensions,
  type ImageBlock,
  type ImageStore,
} from './image-store.js';

function pngBase64(width: number, height: number): string {
  const bytes = Buffer.alloc(33);
  bytes[0] = 0x89;
  bytes[1] = 0x50;
  bytes[2] = 0x4e;
  bytes[3] = 0x47;
  bytes[4] = 0x0d;
  bytes[5] = 0x0a;
  bytes[6] = 0x1a;
  bytes[7] = 0x0a;
  bytes.writeUInt32BE(13, 8);
  bytes.write('IHDR', 12, 'ascii');
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes.toString('base64');
}

const imageWire = (width: number, height: number, mimeType = 'image/png'): WireImage => ({
  type: 'image',
  mimeType,
  data: pngBase64(width, height),
});

const imageBlock = (width: number, height: number): ImageBlock => ({
  type: 'image',
  mimeType: 'image/png',
  data: pngBase64(width, height),
});

function refOf(store: ImageStore, image: WireImage, sessionId = 'session-1'): RefImage {
  const projected = store.project({ role: 'user', content: [image] }, sessionId);
  const first = projected.content[0];
  if (!first || !isRefImage(first)) throw new Error('expected a projected image ref');
  return first;
}

describe('image dimensions', () => {
  test('reads PNG dimensions from the header', () => {
    expect(imageDimensions(pngBase64(640, 480))).toEqual({ width: 640, height: 480 });
    expect(imageDimensions('')).toBeUndefined();
    expect(imageDimensions('not an image')).toBeUndefined();
  });

  test('reads JPEG dimensions across standalone markers and rejects malformed segment lengths', () => {
    const validJpeg = Buffer.from([
      0xff, 0xd8,
      0xff, 0xd0,
      0xff, 0x01,
      0xff, 0xe0, 0x00, 0x04, 0x00, 0x00,
      0xff, 0xc0, 0x00, 0x0b, 0x08, 0x01, 0xe0, 0x02, 0x80, 0x01, 0x01, 0x11, 0x00,
      0xff, 0xd9,
    ]).toString('base64');
    expect(imageDimensions(validJpeg)).toEqual({ width: 640, height: 480 });

    const malformedJpeg = Buffer.from([
      0xff, 0xd8,
      0xff, 0xe0, 0x00, 0x01,
      0xff, 0xc0, 0x00, 0x0b, 0x08, 0x01, 0xe0, 0x02, 0x80,
    ]).toString('base64');
    expect(imageDimensions(malformedJpeg)).toBeUndefined();
  });
});

describe('projectImages', () => {
  test('replaces inline image data with a ref and keeps the rest of the value', () => {
    const store = createImageStore();
    const image = imageWire(320, 200);
    const message = {
      role: 'user',
      content: [{ type: 'text' as const, text: 'look' }, image],
      extra: { keep: true },
    };
    const projected = store.project(message, 'session-1');
    expect(projected).not.toBe(message);
    expect(projected.content[0]).toEqual({ type: 'text', text: 'look' });
    const ref = projected.content[1];
    expect(ref).toMatchObject({ type: 'image', mimeType: 'image/png', width: 320, height: 200 });
    if (!ref || ref.type !== 'image' || !isRefImage(ref)) throw new Error('expected a ref');
    expect(ref.ref).toMatch(/^\/api\/pi\/images\/session-1\/[0-9a-f]{64}$/);
    expect(projected.extra).toBe(message.extra);
    expect('data' in image).toBe(true);
  });

  test('a value without images is returned as is and cycles terminate', () => {
    const store = createImageStore();
    const plain = { role: 'user', content: 'hello' };
    expect(store.project(plain, 's')).toBe(plain);
    interface Cyclic {
      self?: Cyclic;
    }
    const cyclic: Cyclic = {};
    cyclic.self = cyclic;
    expect(store.project(cyclic, 's')).toBe(cyclic);
  });
});

describe('serving images', () => {
  test('serves a projected image from the bounded cache', () => {
    const store = createImageStore();
    store.setSource({ isServable: () => true, find: () => null });
    const ref = refOf(store, imageWire(10, 10));
    const hash = ref.ref.split('/').at(-1) ?? '';
    const served = store.serve('session-1', hash);
    expect(served?.mimeType).toBe('image/png');
    expect(served?.bytes.length).toBe(33);
    expect(store.serve('session-2', hash)).toBeNull();
    expect(store.serve('session-1', 'not-a-hash')).toBeNull();
  });

  test('falls back to the live session source when the cache missed', () => {
    const store = createImageStore();
    const block = imageBlock(12, 8);
    const ref = refOf(store, imageWire(12, 8));
    const hash = ref.ref.split('/').at(-1) ?? '';
    let requestedHash = '';
    store.reset();
    store.setSource({
      isServable: (sessionId) => sessionId === 'session-1',
      find: () => {
        requestedHash = hash;
        return block;
      },
    });
    expect(store.serve('session-1', hash)?.bytes.length).toBe(33);
    expect(requestedHash).toBe(hash);
    expect(store.serve('session-1', '0'.repeat(64))).toBeNull();
  });

  test('the cache is bounded and forgets one session', () => {
    const store = createImageStore({ cacheLimitChars: 60 });
    store.setSource({ isServable: () => true, find: () => null });
    const first = refOf(store, imageWire(10, 10));
    const second = refOf(store, imageWire(20, 20));
    expect(store.serve('session-1', first.ref.split('/').at(-1) ?? '')).toBeNull();
    expect(store.serve('session-1', second.ref.split('/').at(-1) ?? '')).not.toBeNull();
    store.forgetSession('session-1');
    expect(store.serve('session-1', second.ref.split('/').at(-1) ?? '')).toBeNull();
  });

  test('refuses an unsupported media type', () => {
    const store = createImageStore();
    store.setSource({ isServable: () => true, find: () => null });
    const ref = refOf(store, imageWire(1, 1, 'image/bmp'));
    expect(store.serve('session-1', ref.ref.split('/').at(-1) ?? '')).toBeNull();
  });
});

describe('findImageBlock', () => {
  test('finds by hash across content arrays', () => {
    const store = createImageStore();
    const block = imageBlock(5, 5);
    const ref = refOf(store, imageWire(5, 5));
    const hash = ref.ref.split('/').at(-1) ?? '';
    expect(findImageBlock([{ type: 'text', text: 'x' }, block], hash)).toBe(block);
    expect(findImageBlock([block], 'f'.repeat(64))).toBeNull();
  });
});
