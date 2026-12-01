import { describe, expect, test } from 'bun:test';

import { headerWorkspaceI18n } from './header-workspace.i18n';

const locales = ['en', 'de', 'fr', 'nl', 'es', 'ja', 'pt-BR', 'uk', 'ko', 'pl', 'zh-CN', 'zh-TW', 'tr', 'ar', 'he'] as const;

describe('header workspace translations', () => {
  test('provides every key in every supported locale, translated', () => {
    const english: Record<string, string> = headerWorkspaceI18n.en;
    const keys = Object.keys(english);
    expect(keys.length).toBe(13);
    const technicalTermKeys = new Set([
      'header.workspace.worktreeBadge',
      'header.workspace.tooltip.worktreeNameLabel',
      'header.workspace.tooltip.branchLabel',
    ]);
    for (const locale of locales) {
      const dictionary: Record<string, string> = headerWorkspaceI18n[locale];
      expect(Object.keys(dictionary).sort()).toEqual([...keys].sort());
      for (const key of keys) {
        const value = dictionary[key];
        expect(value).toBeTruthy();
        if (locale !== 'en' && !technicalTermKeys.has(key)) {
          expect(value).not.toBe(english[key]);
        }
      }
    }
  });

  test('keeps the branch placeholder in branch aria labels across locales', () => {
    for (const locale of locales) {
      expect(headerWorkspaceI18n[locale]['header.workspace.aria.mainWithBranch']).toContain('{branch}');
      expect(headerWorkspaceI18n[locale]['header.workspace.aria.worktreeWithBranch']).toContain('{branch}');
    }
  });
});
