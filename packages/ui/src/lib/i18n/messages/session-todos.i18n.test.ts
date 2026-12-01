import { describe, expect, test } from 'bun:test';

import { sessionTodosI18n } from './session-todos.i18n';

const locales = ['en', 'de', 'fr', 'nl', 'es', 'ja', 'pt-BR', 'uk', 'ko', 'pl', 'zh-CN', 'zh-TW', 'tr', 'ar', 'he'] as const;

const KEYS = [
  'chat.workStatus.tasks.progress',
  'chat.workStatus.tasks.loadFailed',
  'chat.workStatus.tasks.retry',
  'chat.agentStatus.todos.update',
] as const;

const placeholders = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

describe('session todo translations', () => {
  test('every locale has exactly the panel keys, translated and with the same placeholders', () => {
    const english = new Map<string, string>(Object.entries(sessionTodosI18n.en));
    expect([...english.keys()].sort()).toEqual([...KEYS].sort());
    for (const locale of locales) {
      const dictionary = new Map<string, string>(Object.entries(sessionTodosI18n[locale]));
      expect(`${locale}: ${[...dictionary.keys()].sort().join(',')}`).toBe(`${locale}: ${[...KEYS].sort().join(',')}`);
      for (const key of KEYS) {
        const text = dictionary.get(key) ?? '';
        expect(`${locale} ${key}: ${text.trim().length > 0}`).toBe(`${locale} ${key}: true`);
        if (locale !== 'en') {
          expect(`${locale} ${key}: ${text}`).not.toBe(`${locale} ${key}: ${english.get(key)}`);
        }
        expect(`${locale} ${key}: ${placeholders(text).join(',')}`).toBe(`${locale} ${key}: ${placeholders(english.get(key) ?? '').join(',')}`);
      }
    }
  });

  test('the progress label carries both counts', () => {
    expect(sessionTodosI18n.en['chat.workStatus.tasks.progress']).toContain('{done}');
    expect(sessionTodosI18n.en['chat.workStatus.tasks.progress']).toContain('{total}');
  });
});
