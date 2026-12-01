import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { SessionManager } from '@earendil-works/pi-coding-agent';

import { createSubagentImageFallback } from './subagent-image-fallback.js';

let root = '';

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-subagent-images-'));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

describe('subagent image fallback', () => {
  test('finds an image block on disk after the parent entry is gone', async () => {
    const parentSessionId = 'parent-session-1';
    const directory = path.join(root, 'subagents', parentSessionId);
    fs.mkdirSync(directory, { recursive: true });
    const manager = SessionManager.create(root, directory);
    // SAFETY: appendMessage takes an AgentMessage; the literal provides the user-image variant fields.
    manager.appendMessage({
      role: 'user',
      content: [{ type: 'image', data: PNG_BASE64, mimeType: 'image/png' }],
      timestamp: Date.now(),
    } as never);
    const hash = createHash('sha256').update('image/png').update('\0').update(PNG_BASE64).digest('hex');

    const fallback = createSubagentImageFallback(root);
    const found = fallback.find(parentSessionId, hash);
    expect(found?.data).toBe(PNG_BASE64);
    expect(fallback.find(parentSessionId, '0'.repeat(64))).toBeNull();
    expect(fallback.find('../escape', hash)).toBeNull();
    expect(fallback.find('missing-session', hash)).toBeNull();
  });
});
