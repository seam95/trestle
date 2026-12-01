import { describe, expect, test } from 'bun:test';

import { sidebarSectionsI18n } from './sidebar-sections.i18n';

const locales = ['en', 'de', 'fr', 'nl', 'es', 'ja', 'pt-BR', 'uk', 'ko', 'pl', 'zh-CN', 'zh-TW', 'tr', 'ar', 'he'] as const;
// Words those languages take from English as they are, and words spelled the same.
const SHARED_WITH_ENGLISH = new Map(Object.entries({
  de: new Set(['sessions.sidebar.sections.link.plan', 'sessions.sidebar.pinTo.newListName', 'sessions.sidebar.sections.name', 'sessions.sidebar.sections.kind.worktree']),
  fr: new Set(['sessions.sidebar.sections.link.plan', 'sessions.sidebar.sections.open', 'sessions.sidebar.sections.kind.session', 'sessions.sidebar.sections.kind.worktree']),
  nl: new Set(['sessions.sidebar.sections.link.plan', 'sessions.sidebar.sections.template.recent', 'sessions.sidebar.sections.kind.worktree', 'sessions.sidebar.sections.matchWorksSingle', 'sessions.sidebar.sections.matchWorksPlural', 'sessions.sidebar.sections.matchProjectsSingle']),
  es: new Set(['sessions.sidebar.sections.link.plan', 'sessions.sidebar.sections.kind.worktree']),
  'pt-BR': new Set(['sessions.sidebar.sections.kind.worktree', 'sessions.sidebar.sections.matchWorksSingle']),
  uk: new Set(['sessions.sidebar.sections.kind.worktree']),
  pl: new Set(['sessions.sidebar.sections.link.plan', 'sessions.sidebar.sections.kind.worktree', 'sessions.sidebar.sections.category.folders']),
  tr: new Set(['sessions.sidebar.sections.link.plan', 'sessions.sidebar.sections.kind.worktree']),
  he: new Set(['sessions.sidebar.sections.kind.worktree']),
}));

describe('sidebar sections translations', () => {
  test('every locale has every key, translated', () => {
    const english = Object.entries(sidebarSectionsI18n.en);
    for (const locale of locales) {
      const dictionary = new Map<string, string>(Object.entries(sidebarSectionsI18n[locale]));
      expect([...dictionary.keys()].sort()).toEqual(english.map(([key]) => key).sort());
      for (const [key, englishText] of english) {
        expect(dictionary.get(key)?.trim()).toBeTruthy();
        if (locale !== 'en' && !SHARED_WITH_ENGLISH.get(locale)?.has(key)) {
          expect(`${locale} ${key}: ${dictionary.get(key)}`).not.toBe(`${locale} ${key}: ${englishText}`);
        }
      }
    }
  });
});
