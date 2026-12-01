import { describe, expect, test } from 'bun:test';

import { agentsSettingsI18n } from './agents-settings.i18n';

const locales = ['de', 'fr', 'nl', 'es', 'ja', 'pt-BR', 'uk', 'ko', 'pl', 'zh-CN', 'zh-TW', 'tr', 'ar', 'he'] as const;
// "Agents", "Name", "Model", "Prompt", "Tools" and the French "Description" are the same words in some of these languages, and the placeholder is a role name.
const SAME_WORD_KEYS = new Set([
  'settings.page.agents.title',
  'settings.agents.editor.name',
  'settings.agents.editor.model',
  'settings.agents.editor.prompt',
  'settings.agents.editor.descriptionLabel',
  'settings.agents.editor.namePlaceholder',
  'settings.agents.tools',
  'settings.agents.editor.tools',
]);

describe('agents settings translations', () => {
  test('provides every key in every supported locale, translated', () => {
    const english: Record<string, string> = agentsSettingsI18n.en;
    const keys = Object.keys(english);
    for (const locale of locales) {
      const translated: Record<string, string> = agentsSettingsI18n[locale];
      expect(Object.keys(translated).sort()).toEqual(keys.slice().sort());
      for (const key of keys) {
        expect(translated[key]?.trim()).toBeTruthy();
        if (!SAME_WORD_KEYS.has(key)) expect(translated[key]).not.toBe(english[key]);
        for (const placeholder of english[key].match(/\{\w+\}/g) ?? []) expect(translated[key]).toContain(placeholder);
      }
    }
  });
});
