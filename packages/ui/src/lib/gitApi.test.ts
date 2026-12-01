import { afterEach, describe, expect, spyOn, test } from "bun:test"
import type { Spy } from "bun:test"
import { GitNetworkOperationRequestError } from "./api/types"
import type { GitAPI, GitStatus } from "./api/types"
import { getGitStatus, resolveGitRepositoryPrefix, stageGitFile, stageGitFiles, unstageGitFile, unstageGitFiles } from "./gitApi"
import { switchRuntimeEndpoint } from "./runtime-switch"

const status: GitStatus = {
  current: "main",
  tracking: null,
  ahead: 0,
  behind: 0,
  files: [],
  isClean: true,
}

const withRuntimeGit = async (git: Partial<GitAPI>, callback: () => Promise<void>) => {
  const previousWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window")
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      __PIALO_RUNTIME_APIS__: { git },
    },
  })

  try {
    await callback()
  } finally {
    if (previousWindowDescriptor) {
      Object.defineProperty(globalThis, "window", previousWindowDescriptor)
    } else {
      delete (globalThis as { window?: Window }).window
    }
  }
}

describe("resolveGitRepositoryPrefix", () => {
  test("asks the runtime git API when one is registered", async () => {
    let asked = ""
    await withRuntimeGit({
      resolveRepositoryPrefix: async (directory: string) => {
        asked = directory
        return "ai"
      },
    }, async () => {
      expect(await resolveGitRepositoryPrefix("/repo/ai")).toBe("ai")
    })
    expect(asked).toBe("/repo/ai")
  })

  // The web runtime registers a git object that predates this operation, so a
  // registered runtime without it has to reach the server instead of failing.
  describe("when the registered runtime git object lacks the operation", () => {
    let request: Spy<typeof fetch>
    const answer = (body: string): Response =>
      new Response(body, { status: 200, headers: { "Content-Type": "application/json" } })

    afterEach(() => {
      request.mockRestore()
    })

    test("asks the server's toplevel route", async () => {
      request = spyOn(globalThis, "fetch").mockImplementation(async () => answer('{"root":"/repo","prefix":"ai"}'))
      switchRuntimeEndpoint({ apiBaseUrl: "https://git.test", runtimeKey: "git-api-repository-prefix" })

      await withRuntimeGit({}, async () => {
        expect(await resolveGitRepositoryPrefix("/repo/ai")).toBe("ai")
      })
      expect(request.mock.calls.map(([input]) => String(input)).filter((url) => url.includes("/git/toplevel"))).toEqual([
        `https://git.test/api/git/toplevel?directory=${encodeURIComponent("/repo/ai")}`,
      ])
    })

    test("rejects when an older server does not report the folder, instead of answering the repository root", async () => {
      request = spyOn(globalThis, "fetch").mockImplementation(async () => answer('{"root":"/repo"}'))
      switchRuntimeEndpoint({ apiBaseUrl: "https://git.test", runtimeKey: "git-api-repository-prefix-old" })

      await withRuntimeGit({}, async () => {
        await expect(resolveGitRepositoryPrefix("/repo/ai")).rejects.toThrow("did not report")
      })
    })

    test("rejects a null prefix", async () => {
      request = spyOn(globalThis, "fetch").mockImplementation(async () => answer('{"root":"/repo","prefix":null}'))
      switchRuntimeEndpoint({ apiBaseUrl: "https://git.test", runtimeKey: "git-api-repository-prefix-null" })

      await withRuntimeGit({}, async () => {
        await expect(resolveGitRepositoryPrefix("/repo/ai")).rejects.toThrow("did not report")
      })
    })
  })
})

describe("getGitStatus", () => {
  test("forwards light-mode options to runtime git APIs", async () => {
    let received: { directory: string; options?: { mode?: "light" } } | null = null
    const runtimeGit = {
      getGitStatus: async (directory: string, options?: { mode?: "light" }) => {
        received = { directory, options }
        return status
      },
    }

    await withRuntimeGit(runtimeGit, async () => {
      await getGitStatus("/repo", { mode: "light" })
    })

    expect(received).toEqual({ directory: "/repo", options: { mode: "light" } })
  })
})

describe("git index mutations", () => {
  test("forwards bulk stage requests to runtime git APIs", async () => {
    let received: { directory: string; paths: string[] } | null = null
    const runtimeGit = {
      stageGitFiles: async (directory: string, paths: string[]) => {
        received = { directory, paths }
      },
    }

    await withRuntimeGit(runtimeGit, async () => {
      await stageGitFiles("/repo", ["a.ts", "b.ts"])
    })

    expect(received).toEqual({ directory: "/repo", paths: ["a.ts", "b.ts"] })
  })

  test("forwards bulk unstage requests to runtime git APIs", async () => {
    let received: { directory: string; paths: string[] } | null = null
    const runtimeGit = {
      unstageGitFiles: async (directory: string, paths: string[]) => {
        received = { directory, paths }
      },
    }

    await withRuntimeGit(runtimeGit, async () => {
      await unstageGitFiles("/repo", ["a.ts", "b.ts"])
    })

    expect(received).toEqual({ directory: "/repo", paths: ["a.ts", "b.ts"] })
  })

  test("keeps single-file stage wrapper routed to runtime single-file API", async () => {
    let received: { directory: string; path: string } | null = null
    const runtimeGit = {
      stageGitFile: async (directory: string, path: string) => {
        received = { directory, path }
      },
    }

    await withRuntimeGit(runtimeGit, async () => {
      await stageGitFile("/repo", "a.ts")
    })

    expect(received).toEqual({ directory: "/repo", path: "a.ts" })
  })

  test("keeps single-file unstage wrapper routed to runtime single-file API", async () => {
    let received: { directory: string; path: string } | null = null
    const runtimeGit = {
      unstageGitFile: async (directory: string, path: string) => {
        received = { directory, path }
      },
    }

    await withRuntimeGit(runtimeGit, async () => {
      await unstageGitFile("/repo", "a.ts")
    })

    expect(received).toEqual({ directory: "/repo", path: "a.ts" })
  })
})

describe("operations a registered runtime omits", () => {
  test("reject as unsupported instead of falling back to HTTP", async () => {
    const { getGitLog } = await import("./gitApi")
    await withRuntimeGit({}, async () => {
      const error = await getGitLog("/repo").catch((caught: unknown) => caught)
      expect(error).toBeInstanceOf(GitNetworkOperationRequestError)
      expect(error).toMatchObject({ code: "RUNTIME_UNSUPPORTED", status: 501 })
    })
  })
})
