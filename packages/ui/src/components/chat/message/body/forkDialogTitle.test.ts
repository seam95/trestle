import { describe, expect, test } from "bun:test"

import { forkSuggestedTitle } from "./forkDialogTitle"

describe("forkSuggestedTitle", () => {
  test("adds one fork suffix to a source title", () => {
    expect(forkSuggestedTitle("Source title")).toBe("Source title (fork)")
    expect(forkSuggestedTitle("Source title (fork)")).toBe("Source title (fork)")
  })

  test("leaves the field empty for a source with no title", () => {
    expect(forkSuggestedTitle(undefined)).toBe("")
    expect(forkSuggestedTitle("   ")).toBe("")
    expect(forkSuggestedTitle("Untitled")).toBe("")
  })
})
