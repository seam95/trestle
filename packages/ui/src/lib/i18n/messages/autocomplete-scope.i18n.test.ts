import { describe, expect, test } from 'bun:test';

import { autocompleteScopeI18n } from './autocomplete-scope.i18n';

const locales = ['en', 'de', 'fr', 'nl', 'es', 'ja', 'pt-BR', 'uk', 'ko', 'pl', 'zh-CN', 'zh-TW', 'tr', 'ar', 'he'] as const;
const labelKeys = [
  'chat.autocomplete.scope.user',
  'chat.autocomplete.scope.project',
  'chat.autocomplete.scope.pi',
  'chat.autocomplete.scope.pialo',
  'chat.autocomplete.scope.extension',
  'chat.autocomplete.scope.prompt',
  'chat.autocomplete.scope.skill',
] as const;
// Product names stay as written in every locale, and so does a word some languages share with English.
const sameAsEnglish = (locale: string, key: string) => key.endsWith('.pialo') || key.endsWith('.pi') || (locale === 'nl' && key.endsWith('.project'));

describe('autocomplete scope translations', () => {
  test('provides every label in every supported locale, translated', () => {
    const english: Record<string, string> = autocompleteScopeI18n.en;
    expect(Object.keys(english)).toEqual([...labelKeys]);
    for (const locale of locales) {
      const translated: Record<string, string> = autocompleteScopeI18n[locale];
      expect(Object.keys(translated)).toEqual(Object.keys(english));
      for (const key of labelKeys) {
        expect(translated[key]).toBeTruthy();
        if (locale !== 'en' && !sameAsEnglish(locale, key)) expect(translated[key]).not.toBe(english[key]);
      }
    }
  });

  test('writes the product names as Pialo and Pi in every locale', () => {
    for (const locale of locales) {
      expect(autocompleteScopeI18n[locale]['chat.autocomplete.scope.pialo']).toBe('Pialo');
      expect(autocompleteScopeI18n[locale]['chat.autocomplete.scope.pi']).toBe('Pi');
    }
  });
});
