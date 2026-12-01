import { describe, expect, test } from 'bun:test';

import { gitGraphSearchI18n } from './git-graph-search.i18n';

const locales = ['en', 'de', 'fr', 'nl', 'es', 'ja', 'pt-BR', 'uk', 'ko', 'pl', 'zh-CN', 'zh-TW', 'tr', 'ar', 'he'] as const;

describe('git graph search translations', () => {
  test('provides every key in every supported locale, translated', () => {
    const english: Record<string, string> = gitGraphSearchI18n.en;
    const keys = Object.keys(english);
    expect(keys.length).toBe(30);
    for (const locale of locales) {
      const dictionary: Record<string, string> = gitGraphSearchI18n[locale];
      expect(Object.keys(dictionary).sort()).toEqual([...keys].sort());
      for (const key of keys) {
        const value = dictionary[key];
        expect(value).toBeTruthy();
        if (locale !== 'en') expect(value).not.toBe(english[key]);
      }
    }
  });

  test('keeps the count placeholder in every locale', () => {
    for (const locale of locales) {
      expect(gitGraphSearchI18n[locale]['gitView.graph.search.filtersActive']).toContain('{count}');
      expect(gitGraphSearchI18n[locale]['gitView.graph.search.resultCount']).toContain('{count}');
    }
  });
});
