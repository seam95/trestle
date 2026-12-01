import { describe, expect, test } from 'vitest';

import { ASK_USER_QUESTION_TOOL, isolateAskUserQuestionBatch } from './ask-user-question.js';

const message = (calls: string[]) => ({
  role: 'assistant' as const,
  content: calls.map((id) => ({ type: 'toolCall' as const, id, name: ASK_USER_QUESTION_TOOL, arguments: {} })),
  api: 'openai-responses' as const,
  provider: 'openai',
  model: 'test',
  usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  stopReason: 'toolUse' as const,
  timestamp: Date.now(),
});

describe('ask_user_question batch isolation', () => {
  test('keeps one interactive call and drops parallel duplicates', () => {
    const isolated = isolateAskUserQuestionBatch(message(['a', 'b', 'c']));
    expect(isolated?.content).toHaveLength(1);
    expect(isolated?.content[0]).toMatchObject({ id: 'a' });
  });

  test('leaves a single call and unrelated tool calls alone', () => {
    expect(isolateAskUserQuestionBatch(message(['a']))).toBeNull();
    const mixed = message([]);
    mixed.content.push({ type: 'toolCall' as const, id: 'read-1', name: 'read', arguments: {} });
    expect(isolateAskUserQuestionBatch(mixed)).toBeNull();
  });
});
