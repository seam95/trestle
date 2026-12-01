import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

import type { TranscriptMessage } from '@pialo/contracts';
import { registerMarkdownImageGrantRoutes } from './routes.js';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

// SAFETY: the grant route reads only entryId, role and text content from a transcript message.
const messages = new Map<string, TranscriptMessage>([
  ['entry-a', {
    entryId: 'entry-a',
    role: 'assistant',
    content: [{ type: 'text', text: '![one](one.png)' }],
  } as TranscriptMessage],
  ['entry-b', {
    entryId: 'entry-b',
    role: 'assistant',
    content: [{ type: 'text', text: '![two](two.png)' }],
  } as TranscriptMessage],
]);

let directory = '';
let outsideDirectory = '';
let server: http.Server;
let baseUrl = '';

const PAGE_CALL_ID = 'render-call-1';

beforeAll(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-markdown-grants-'));
  outsideDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'pialo-markdown-grants-outside-'));
  await fs.writeFile(path.join(directory, 'one.png'), PNG);
  await fs.writeFile(path.join(directory, 'two.png'), PNG);
  await fs.writeFile(path.join(outsideDirectory, 'outside.png'), PNG);
  // SAFETY: the route reads a message only through the fields this assistant message carries.
  messages.set('entry-page', {
    entryId: 'entry-page',
    role: 'assistant',
    timestamp: 20,
    provider: 'provider',
    model: 'model',
    api: 'openai-responses',
    stopReason: 'toolUse',
    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    content: [
      { type: 'text', text: 'Here is the page you asked for.' },
      {
        type: 'toolCall',
        id: PAGE_CALL_ID,
        name: 'pialo_render',
        arguments: {
          html: [
            `<img src="${path.join(directory, 'one.png')}">`,
            `<div style="background: url(${path.join(directory, 'two.png')})"></div>`,
            `<script>const photo = "${path.join(outsideDirectory, 'outside.png')}"</script>`,
          ].join('\n'),
        },
      },
      { type: 'toolCall', id: 'render-call-empty', name: 'pialo_render', arguments: {} },
    ],
    isError: false,
  } as TranscriptMessage);
  const app = express();
  registerMarkdownImageGrantRoutes(app, {
    fsPromises: fs,
    path,
    crypto,
    validateDirectoryPath: async () => ({ ok: true, directory }),
    readMessageByEntryId: async (_directory, _sessionId, entryId) => messages.get(entryId) ?? null,
    findMessageByToolCall: async (_directory, _sessionId, toolCallId) => [...messages.values()]
      .find((message) => 'content' in message && Array.isArray(message.content)
        && message.content.some((part) => part.type === 'toolCall' && part.id === toolCallId)) ?? null,
  });
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  // SAFETY: app.listen(0) always reports an AddressInfo object once listening.
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await fs.rm(directory, { recursive: true, force: true });
  await fs.rm(outsideDirectory, { recursive: true, force: true });
});

const grant = async (messageId: string, sources: string[], callId?: string) => {
  const response = await fetch(`${baseUrl}/api/pialo/sessions/session-1/markdown-image-grants`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(callId ? { directory, messageId, sources, callId } : { directory, messageId, sources }),
  });
  // SAFETY: the route always answers JSON; the test reads only status entries it inspects.
  return { status: response.status, body: await response.json() as { results?: Array<{ source: string; status: string; outsideFileGrant?: string }> } };
};

describe('markdown image grants on the Pi transcript', () => {
  it('prepares an image referenced by the requested message', async () => {
    const result = await grant('entry-a', ['one.png']);
    expect(result.status).toBe(200);
    expect(result.body.results).toEqual([expect.objectContaining({ source: 'one.png', status: 'ready' })]);
  });

  it('rejects an image that only another message of the same session references', async () => {
    const result = await grant('entry-a', ['two.png']);
    expect(result.status).toBe(200);
    expect(result.body.results).toEqual([expect.objectContaining({ source: 'two.png', status: 'error' })]);
  });

  it('returns 404 when the Pi entry does not exist', async () => {
    const result = await grant('missing', ['one.png']);
    expect(result.status).toBe(404);
  });
});

describe('markdown image grants for one pialo_render page', () => {
  const outsideImage = () => path.join(outsideDirectory, 'outside.png');

  it('grants the local images the page names, including ones outside the workspace', async () => {
    const result = await grant(
      'entry-page',
      [path.join(directory, 'one.png'), path.join(directory, 'two.png'), outsideImage()],
      PAGE_CALL_ID,
    );
    expect(result.status).toBe(200);
    expect(result.body.results).toEqual([
      expect.objectContaining({ source: path.join(directory, 'one.png'), status: 'ready' }),
      expect.objectContaining({ source: path.join(directory, 'two.png'), status: 'ready' }),
      expect.objectContaining({ source: outsideImage(), status: 'ready', outsideFileGrant: expect.any(String) }),
    ]);
  });

  it('answers 404 when the message has no such render call', async () => {
    expect((await grant('entry-page', [path.join(directory, 'one.png')], 'unknown-call')).status).toBe(404);
    expect((await grant('entry-a', [path.join(directory, 'one.png')], PAGE_CALL_ID)).status).toBe(404);
  });

  it('refuses a source the page does not name', async () => {
    const unused = path.join(directory, 'unused.png');
    await fs.writeFile(unused, PNG);
    const result = await grant('entry-page', [unused], PAGE_CALL_ID);
    expect(result.status).toBe(200);
    expect(result.body.results).toEqual([expect.objectContaining({ source: unused, status: 'error' })]);
    expect(result.body.results?.[0]).not.toHaveProperty('outsideFileGrant');
  });

  it('keeps the images that fit the page budget and marks the rest too heavy', async () => {
    for (const name of ['big-1.png', 'big-2.png', 'big-3.png']) {
      const file = path.join(directory, name);
      await fs.writeFile(file, PNG);
      await fs.truncate(file, 9 * 1024 * 1024);
    }
    // SAFETY: the route reads a message only through the fields this assistant message carries.
    messages.set('entry-budget', {
      entryId: 'entry-budget',
      role: 'assistant',
      timestamp: 20,
      provider: 'provider',
      model: 'model',
      api: 'openai-responses',
      stopReason: 'toolUse',
      usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      content: [{
        type: 'toolCall',
        id: 'render-call-budget',
        name: 'pialo_render',
        arguments: {
          html: `<img src="${path.join(directory, 'big-1.png')}"><img src="${path.join(directory, 'big-2.png')}"><img src="${path.join(directory, 'big-3.png')}">`,
        },
      }],
      isError: false,
    } as TranscriptMessage);

    const names = ['big-1.png', 'big-2.png', 'big-3.png'].map((name) => path.join(directory, name));
    const result = await grant('entry-budget', names, 'render-call-budget');
    expect(result.status).toBe(200);
    expect(result.body.results).toEqual([
      expect.objectContaining({ source: names[0], status: 'ready' }),
      expect.objectContaining({ source: names[1], status: 'ready' }),
      expect.objectContaining({ source: names[2], status: 'too-heavy' }),
    ]);
  });

  it('finds the page by call id when the chat sends a message id that is not an entry id', async () => {
    const result = await grant('pi:session-1:20:assistant', [path.join(directory, 'one.png')], PAGE_CALL_ID);
    expect(result.status).toBe(200);
    expect(result.body.results).toEqual([expect.objectContaining({ source: path.join(directory, 'one.png'), status: 'ready' })]);
  });

  it('keeps the Markdown grant path unchanged when no callId is given', async () => {
    const result = await grant('entry-page', [path.join(directory, 'one.png')]);
    expect(result.status).toBe(200);
    expect(result.body.results).toEqual([expect.objectContaining({ source: path.join(directory, 'one.png'), status: 'error' })]);
  });
});
