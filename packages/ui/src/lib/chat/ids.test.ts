import { describe, expect, test } from "bun:test"
import { ascendingId, descendingId } from "@/lib/chat/ids"

const HOST_ID_PATTERN = /^(msg|ses)_[0-9a-f]{12}[0-9A-Za-z]{14}$/

const later = () => new Promise((resolve) => setTimeout(resolve, 2))

describe("client-minted ids", () => {
  test("message ids count up with time, as the host mints them", async () => {
    const older = ascendingId("msg")
    await later()
    const newer = ascendingId("msg")
    expect(HOST_ID_PATTERN.test(older)).toBe(true)
    expect(HOST_ID_PATTERN.test(newer)).toBe(true)
    expect(older < newer).toBe(true)
  })

  test("session ids count down with time, as the host mints them, so a new session lists first", async () => {
    const older = descendingId("ses")
    await later()
    const newer = descendingId("ses")
    expect(HOST_ID_PATTERN.test(older)).toBe(true)
    expect(HOST_ID_PATTERN.test(newer)).toBe(true)
    expect(newer < older).toBe(true)
    // Within one millisecond the counter keeps the order too.
    const first = descendingId("ses")
    const second = descendingId("ses")
    expect(second <= first).toBe(true)
  })
})
