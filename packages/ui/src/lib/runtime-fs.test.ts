import { afterEach, beforeEach, describe, expect, test } from "bun:test"

import {
  createDirectory,
  getDirectoryAvailability,
  getDirectoryRealPaths,
  listLocalDirectory,
  searchFiles,
} from "./runtime-fs"

const originalFetch = globalThis.fetch

const respond = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  })

let calls: Array<{ url: string; init: RequestInit | undefined }> = []

beforeEach(() => {
  calls = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input)
    calls.push({ url, init })
    if (url.includes("/api/fs/directory-stats")) {
      return respond({
        results: [
          { path: "/a", realPath: "/real/a" },
          { path: "/b" },
        ],
      })
    }
    if (url.includes("/api/fs/directory-stat")) {
      return respond({ isDirectory: true, realPath: "/real/a" })
    }
    if (url.includes("/api/fs/list")) {
      return respond({
        entries: [
          { name: "src", path: "/repo/src", isDirectory: true },
          { name: "a.ts", path: "/repo/a.ts", isDirectory: false },
        ],
      })
    }
    if (url.includes("/api/fs/search")) {
      return respond({
        files: [{ name: "a.ts", path: "/repo/a.ts", relativePath: "a.ts", extension: "ts" }],
      })
    }
    if (url.includes("/api/pialo/directory")) {
      return respond({ success: true, path: "/repo" })
    }
    return respond({}, 404)
  }) as typeof fetch
})

afterEach(() => {
  globalThis.fetch = originalFetch
})

describe("runtime filesystem client", () => {
  test("lists a directory with the directory header", async () => {
    const entries = await listLocalDirectory("/repo")
    expect(entries.map((entry) => entry.name)).toEqual(["src", "a.ts"])
    expect(calls[0]?.url).toContain("/api/fs/list?path=%2Frepo")
  })

  test("resolves real paths and availability from the server", async () => {
    const real = await getDirectoryRealPaths(["/a", "/b"])
    expect(real.get("/a")).toBe("/real/a")
    expect(await getDirectoryAvailability("/a")).toBe("available")
  })

  test("maps search hits and keeps hidden and gitignore options", async () => {
    const hits = await searchFiles("a", {
      directory: "/repo",
      limit: 10,
      includeHidden: true,
      respectGitignore: false,
    })
    expect(hits).toEqual([{ name: "a.ts", path: "/repo/a.ts", relativePath: "a.ts", extension: "ts" }])
    expect(calls.at(-1)?.url).toContain("includeHidden=true")
    expect(calls.at(-1)?.url).toContain("respectGitignore=false")
  })

  test("creates a project directory through the pialo directory route", async () => {
    expect(await createDirectory("/repo", { asProject: true })).toEqual({
      success: true,
      path: "/repo",
    })
  })
})
