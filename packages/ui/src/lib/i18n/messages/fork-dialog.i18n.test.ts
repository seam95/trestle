import { describe, expect, test } from "bun:test"

import { forkDialogI18n } from "./fork-dialog.i18n"

const expectedLocales = [
  "ar",
  "de",
  "en",
  "es",
  "fr",
  "he",
  "ja",
  "ko",
  "nl",
  "pl",
  "pt-BR",
  "tr",
  "uk",
  "zh-CN",
  "zh-TW",
]

describe("fork dialog strings", () => {
  test("every supported locale has the same keys without empty strings", () => {
    expect(Object.keys(forkDialogI18n).sort()).toEqual(expectedLocales)
    const englishKeys = Object.keys(forkDialogI18n.en).sort()
    for (const [locale, dictionary] of Object.entries(forkDialogI18n)) {
      expect(expectedLocales).toContain(locale)
      expect(Object.keys(dictionary).sort()).toEqual(englishKeys)
      for (const value of Object.values(dictionary)) {
        expect(value.trim().length).toBeGreaterThan(0)
      }
    }
  })
})
