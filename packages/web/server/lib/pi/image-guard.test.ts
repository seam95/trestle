import { describe, expect, test } from 'vitest';

import {
  CONTEXT_IMAGE_BASE64_BUDGET,
  guardOversizedImages,
  MANY_IMAGE_THRESHOLD,
} from './image-guard.js';

function pngBase64(width: number, height: number, extraBytes = 0): string {
  const header = Buffer.alloc(24 + extraBytes);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header, 0);
  header.writeUInt32BE(13, 8);
  header.write('IHDR', 12, 'ascii');
  header.writeUInt32BE(width, 16);
  header.writeUInt32BE(height, 20);
  return header.toString('base64');
}

describe('guardOversizedImages', () => {
  test('accepts uppercase image MIME types without removing them', () => {
    const messages = [{
      role: 'user',
      content: [{ type: 'image', mimeType: 'IMAGE/PNG', data: pngBase64(100, 100) }],
    }];
    expect(guardOversizedImages(messages)).toBeUndefined();
  });

  test('removes unsupported MIME types and oversized single images without mutating input', () => {
    const badMime = { type: 'image', mimeType: 'image/bmp', data: pngBase64(100, 100) };
    const tooWide = { type: 'image', mimeType: 'image/png', data: pngBase64(9000, 100) };
    const ok = { type: 'image', mimeType: 'image/png', data: pngBase64(800, 600) };
    const original = [{ role: 'user', content: [badMime, tooWide, ok] }];

    const guarded = guardOversizedImages(original);
    expect(guarded).toBeDefined();
    expect(original[0]?.content).toEqual([badMime, tooWide, ok]);
    expect(guarded?.[0]?.content[0]).toMatchObject({ type: 'text' });
    expect(guarded?.[0]?.content[1]).toMatchObject({ type: 'text' });
    expect(guarded?.[0]?.content[2]).toBe(ok);
  });

  test('enforces total base64 budget before the >20 image dimension cap so compliant images survive', () => {
    const largeSmallEdge = {
      type: 'image',
      mimeType: 'image/png',
      data: pngBase64(1500, 1500, 2 * 1024 * 1024),
    };
    const wideButSmall = {
      type: 'image',
      mimeType: 'image/png',
      data: pngBase64(2500, 1000),
    };
    const fillerCount = MANY_IMAGE_THRESHOLD - 1;
    const perFillerRawBytes = Math.ceil(((CONTEXT_IMAGE_BASE64_BUDGET / fillerCount) * 3) / 4);
    const fillers = Array.from({ length: fillerCount }, () => ({
      type: 'image',
      mimeType: 'image/png',
      data: pngBase64(1000, 1000, perFillerRawBytes),
    }));
    const messages = [{ role: 'user', content: [...fillers, largeSmallEdge, wideButSmall] }];

    const guarded = guardOversizedImages(messages);
    expect(guarded).toBeDefined();
    const content = guarded?.[0]?.content ?? [];
    expect(content[content.length - 2]).toMatchObject({ type: 'text' });
    expect(content[content.length - 1]).toBe(wideButSmall);
  });
});
