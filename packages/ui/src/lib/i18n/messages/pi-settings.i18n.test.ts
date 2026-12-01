import { describe, expect, test } from 'bun:test';

import { piSettingsI18n } from './pi-settings.i18n';

const locales = ['en', 'de', 'fr', 'nl', 'zh-CN', 'zh-TW', 'uk', 'es', 'pt-BR', 'ko', 'pl', 'ja', 'tr', 'ar', 'he'] as const;
const SHARED_WITH_ENGLISH = new Set([
  'settings.pi.transport.auto',
  'settings.pi.transport.sse',
  'settings.pi.transport.websocket',
  'settings.pi.runtime.shellPathPlaceholder',
  'settings.pi.runtime.npmCommandPlaceholder',
]);

describe('Pi settings translations', () => {
  test('every locale has every key, translated', () => {
    const english = Object.entries(piSettingsI18n.en);
    for (const locale of locales) {
      const dictionary = new Map<string, string>(Object.entries(piSettingsI18n[locale]));
      expect([...dictionary.keys()].sort()).toEqual(english.map(([key]) => key).sort());
      for (const [key, englishText] of english) {
        expect(dictionary.get(key)?.trim()).toBeTruthy();
        if (locale !== 'en' && !SHARED_WITH_ENGLISH.has(key)) {
          expect(`${locale} ${key}: ${dictionary.get(key)}`).not.toBe(`${locale} ${key}: ${englishText}`);
        }
      }
    }
  });

  test('placeholders stay identical in every locale', () => {
    for (const locale of locales) {
      const translated = new Map<string, string>(Object.entries(piSettingsI18n[locale]));
      for (const [key, english] of Object.entries(piSettingsI18n.en)) {
        const text = translated.get(key) ?? '';
        const placeholders = english.match(/\{[a-zA-Z]+\}/g) ?? [];
        for (const placeholder of placeholders) {
          expect(text).toContain(placeholder);
        }
      }
    }
  });
});
