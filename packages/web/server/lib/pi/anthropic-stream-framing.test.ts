import { describe, expect, test } from 'vitest';

import type { Model } from '@earendil-works/pi-ai';
import { normalizeContext } from '@earendil-works/pi-ai';
import { stream } from '@earendil-works/pi-ai/api/anthropic-messages';
import { isRetryableAssistantError } from '@earendil-works/pi-ai/utils/retry';
import type { WireJson } from '@pialo/contracts';

import { isRecord, isString } from '../shared/object-guards.js';

const model: Model<'anthropic-messages'> = {
  id: 'claude-x',
  name: 'claude-x',
  api: 'anthropic-messages',
  provider: 'anthropic',
  baseUrl: 'https://example.invalid',
  reasoning: false,
  input: ['text'],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 1000,
  maxTokens: 100,
};

const frame = (event: string, data: WireJson) =>
  `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

const head =
  frame('message_start', {
    type: 'message_start',
    message: {
      id: 'm',
      type: 'message',
      role: 'assistant',
      model: 'claude-x',
      content: [],
      stop_reason: null,
      usage: { input_tokens: 1, output_tokens: 1 },
    },
  })
  + frame('content_block_start', {
    type: 'content_block_start',
    index: 0,
    content_block: { type: 'text', text: '' },
  })
  + frame('content_block_delta', {
    type: 'content_block_delta',
    index: 0,
    delta: { type: 'text_delta', text: 'hi' },
  })
  + frame('content_block_stop', { type: 'content_block_stop', index: 0 });

const tail =
  frame('message_delta', {
    type: 'message_delta',
    delta: { stop_reason: 'end_turn' },
    usage: { output_tokens: 2 },
  }) + frame('message_stop', { type: 'message_stop' });

const complete = head + tail;
const completeEvents = [
  'message_start',
  'content_block_start',
  'content_block_delta',
  'content_block_stop',
  'message_delta',
  'message_stop',
];

async function run(chunks: Uint8Array[]) {
  const events: string[] = [];
  const respond = async () =>
    new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of chunks) controller.enqueue(chunk);
          controller.close();
        },
      }),
      { status: 200, headers: { 'content-type': 'text/event-stream' } },
    );
  const fetchWithPreconnect = Object.assign(respond, { preconnect: () => {} });
  const result = stream(
    model,
    normalizeContext({ messages: [{ role: 'user', content: 'x', timestamp: 0 }] }),
    {
      apiKey: 'k',
      fetch: fetchWithPreconnect,
      onProviderStreamEvent: (data) => {
        if (isRecord(data) && isString(data.type)) events.push(data.type);
      },
    },
  );
  for await (const _ of result) {
    void _;
  }
  return { result: await result.result(), events };
}

const encode = (text: string) => new TextEncoder().encode(text);

describe('Anthropic SSE framing defects the patch fixes', () => {
  test('a cut right after an event line is a retryable truncation error', async () => {
    const { result } = await run([encode(`${head}event: content_block_start\n`)]);
    expect(result.errorMessage).toBe('Anthropic stream ended before message_stop');
    expect(isRetryableAssistantError(result)).toBe(true);
  });

  test('a cut inside an unfinished data line is a retryable truncation error', async () => {
    const { result } = await run([
      encode(`${head}event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"ty`),
    ]);
    expect(result.errorMessage).toBe('Anthropic stream ended before message_stop');
    expect(isRetryableAssistantError(result)).toBe(true);
  });

  test('a complete CRLF stream parses however its bytes are split across chunks', async () => {
    const bytes = encode(complete.replace(/\n/g, '\r\n'));
    const splits = [
      ...Array.from({ length: bytes.length - 1 }, (_, index) => [
        bytes.slice(0, index + 1),
        bytes.slice(index + 1),
      ]),
      Array.from(bytes, (byte) => Uint8Array.of(byte)),
    ];
    for (const chunks of splits) {
      const { result, events } = await run(chunks);
      expect({ errorMessage: result.errorMessage, stopReason: result.stopReason, events }).toEqual({
        errorMessage: undefined,
        stopReason: 'stop',
        events: completeEvents,
      });
    }
  });
});

describe('Anthropic SSE framing behavior the patch keeps', () => {
  test('a cut between two events stays a retryable truncation error', async () => {
    const { result } = await run([encode(head)]);
    expect(result.errorMessage).toBe('Anthropic stream ended before message_stop');
    expect(isRetryableAssistantError(result)).toBe(true);
  });

  test('a stream without the final blank line after message_stop still succeeds', async () => {
    const { result, events } = await run([encode(complete.slice(0, -1))]);
    expect(result.stopReason).toBe('stop');
    expect(result.errorMessage).toBeUndefined();
    expect(events).toEqual(completeEvents);
  });

  test('a finished event with malformed JSON fails as a parse error', async () => {
    const { result } = await run([encode(`${head}event: content_block_start\ndata: {"type":\n\n`)]);
    expect(
      result.errorMessage?.startsWith('Could not parse Anthropic SSE event content_block_start'),
    ).toBe(true);
    expect(isRetryableAssistantError(result)).toBe(false);
  });
});
