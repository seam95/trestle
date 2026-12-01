import { z } from "zod"

import type { DirectoryListResult, FileSearchQuery, FileSearchResult, FilesAPI } from "@/lib/api/types"
import {
  FilesystemError,
  parseFilesystemErrorReason,
} from "@/lib/api/files-errors"
import { runtimeFetch } from "@/lib/runtime-fetch"
import { getRegisteredRuntimeAPIs } from "@/contexts/runtimeAPIRegistry"

export interface FilesystemEntry {
  name: string
  path: string
  isDirectory: boolean
  isFile: boolean
  isSymbolicLink?: boolean
}

export interface ProjectFileSearchHit {
  name: string
  path: string
  relativePath: string
  extension?: string
}

export interface FsHomeInfo {
  home: string
  chatsRoot?: string
  canonicalChatsRoot?: string
  canonicalLegacyChatsRoot?: string
}

export type DirectoryAvailability = "available" | "missing" | "not-directory" | "permission-denied" | "unknown"

const normalizeFsPath = (path: string): string => path.replace(/\\/g, "/")

const fsAbsolutePathSchema = z.string().trim().regex(/^(?:\/|[A-Za-z]:[\\/]|\\\\)/)
const fsHomeResponseSchema = z.object({
  home: fsAbsolutePathSchema,
  chatsRoot: fsAbsolutePathSchema.optional(),
  canonicalChatsRoot: fsAbsolutePathSchema.optional(),
  canonicalLegacyChatsRoot: fsAbsolutePathSchema.optional(),
})
const directoryStatsSchema = z.object({
  results: z
    .array(
      z.object({
        path: z.string(),
        isDirectory: z.boolean().optional(),
        reason: z.string().optional(),
        realPath: z.string().optional(),
      }),
    )
    .optional(),
})
const fileListEntrySchema = z.object({
  name: z.string(),
  path: z.string(),
  isDirectory: z.boolean().optional(),
  isFile: z.boolean().optional(),
  isSymbolicLink: z.boolean().optional(),
})
const fileListResponseSchema = z.object({
  directory: z.string().optional(),
  path: z.string().optional(),
  entries: z.array(fileListEntrySchema),
})
const searchResponseSchema = z.object({
  files: z.array(
    z.object({
      name: z.string(),
      path: z.string(),
      relativePath: z.string(),
      extension: z.string().optional(),
    }),
  ),
})
const directoryMutationSchema = z.object({
  success: z.boolean().default(true),
  path: z.string(),
})
const cloneResponseSchema = z.object({
  success: z.boolean(),
  path: z.string(),
  output: z.string().optional(),
})

const FS_LIST_CACHE_TTL_MS = 400
const DIRECTORY_STATS_BATCH_MAX_PATHS = 200

let activeDirectory: string | undefined

const listCache = new Map<string, { entries: FilesystemEntry[]; expiresAt: number }>()
const listInFlight = new Map<string, Promise<FilesystemEntry[]>>()

export const setDirectory = (directory: string | null | undefined): void => {
  activeDirectory = directory ?? undefined
}

export const getDirectory = (): string | undefined => activeDirectory

const desktopFiles = (): FilesAPI | null => {
  const apis = getRegisteredRuntimeAPIs()
  if (apis && apis.runtime?.isDesktop && apis.files) return apis.files
  return null
}

const directoryStat = async (path: string): Promise<{
  availability: DirectoryAvailability
  realPath?: string
}> => {
  const response = await runtimeFetch("/api/fs/directory-stat", {
    query: new URLSearchParams({ path }),
  })
  const body: unknown = await response.json().catch(() => null)
  const parsed = z.object({
    isDirectory: z.boolean().optional(),
    reason: z.string().optional(),
    path: z.string().optional(),
    realPath: z.string().optional(),
  }).safeParse(body)
  if (!response.ok) {
    const reason = parsed.success ? parsed.data.reason : undefined
    if (response.status === 404 || reason === "not-found") return { availability: "missing" }
    if (reason === "not-directory") return { availability: "not-directory" }
    if (response.status === 403) return { availability: "permission-denied" }
    return { availability: "unknown" }
  }
  if (!parsed.success) return { availability: "unknown" }
  if (parsed.data.isDirectory === true) {
    const result: { availability: DirectoryAvailability; realPath?: string } = {
      availability: "available",
    }
    if (parsed.data.realPath !== undefined) result.realPath = normalizeFsPath(parsed.data.realPath)
    return result
  }
  return { availability: parsed.data.isDirectory === false ? "not-directory" : "unknown" }
}

export const getFilesystemHomeInfo = async (): Promise<FsHomeInfo> => {
  const response = await runtimeFetch("/api/fs/home", {
    headers: { Accept: "application/json" },
  })
  if (!response.ok) {
    throw new Error(`Failed to resolve the chats root (${response.status})`)
  }
  return fsHomeResponseSchema.parse(await response.json())
}

export const getFilesystemHome = async (): Promise<string | null> => {
  try {
    const payload = await getFilesystemHomeInfo()
    return payload.home
  } catch (error) {
    console.warn("Failed to resolve filesystem home directory:", error)
    return null
  }
}

export const getDirectoryAvailability = async (directory: string): Promise<DirectoryAvailability> => {
  const normalized = normalizeFsPath(directory.trim())
  if (!normalized) return "unknown"
  try {
    return (await directoryStat(normalized)).availability
  } catch {
    return "unknown"
  }
}

export const getDirectoryRealPaths = async (paths: string[]): Promise<Map<string, string>> => {
  const realPaths = new Map<string, string>()
  const chunks: string[][] = []
  for (let index = 0; index < paths.length; index += DIRECTORY_STATS_BATCH_MAX_PATHS) {
    chunks.push(paths.slice(index, index + DIRECTORY_STATS_BATCH_MAX_PATHS))
  }
  await Promise.all(
    chunks.map(async (chunk) => {
      try {
        const response = await runtimeFetch("/api/fs/directory-stats", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ paths: chunk }),
        })
        const body = directoryStatsSchema.safeParse(await response.json().catch(() => null)).data
        for (const entry of body?.results ?? []) {
          if (entry.realPath) realPaths.set(entry.path, normalizeFsPath(entry.realPath))
        }
      } catch {
        void 0
      }
    }),
  )
  return realPaths
}

export const listLocalDirectory = async (
  directoryPath: string | null | undefined,
  options?: { respectGitignore?: boolean },
): Promise<FilesystemEntry[]> => {
  const normalized = typeof directoryPath === "string" ? normalizeFsPath(directoryPath.trim()) : ""
  const cacheKey = `${normalized}|${options?.respectGitignore ? "1" : "0"}`
  const cached = listCache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now()) return cached.entries
  const inFlight = listInFlight.get(cacheKey)
  if (inFlight) return inFlight
  const task = (async () => {
    const bridge = desktopFiles()
    if (bridge) {
      const result = await bridge.listDirectory(normalized, options)
      if (!result || !Array.isArray(result.entries)) {
        throw new FilesystemError("Directory listing returned an invalid response", {
          reason: "invalid-response",
        })
      }
      const entries = result.entries.map<FilesystemEntry>((entry) => ({
        name: entry.name,
        path: normalizeFsPath(entry.path),
        isDirectory: Boolean(entry.isDirectory),
        isFile: !entry.isDirectory,
        isSymbolicLink: false,
      }))
      listCache.set(cacheKey, { entries, expiresAt: Date.now() + FS_LIST_CACHE_TTL_MS })
      return entries
    }
    const params = new URLSearchParams()
    if (normalized) params.set("path", normalized)
    if (options?.respectGitignore) params.set("respectGitignore", "true")
    const response = await runtimeFetch(`/api/fs/list${params.size > 0 ? `?${params}` : ""}`)
    if (!response.ok) {
      const error: unknown = await response.json().catch(() => ({}))
      const message = error && typeof error === "object" && "error" in error && typeof error.error === "string"
        ? error.error
        : "Failed to list directory"
      const reason = error && typeof error === "object" && "reason" in error
        ? parseFilesystemErrorReason(error.reason)
        : undefined
      throw new FilesystemError(message, { reason, status: response.status })
    }
    const parsed = fileListResponseSchema.safeParse(await response.json().catch(() => null))
    if (!parsed.success) {
      throw new FilesystemError("Directory listing returned an invalid response", {
        reason: "invalid-response",
      })
    }
    const entries = parsed.data.entries.map<FilesystemEntry>((entry) => ({
      name: entry.name,
      path: normalizeFsPath(entry.path),
      isDirectory: Boolean(entry.isDirectory),
      isFile: entry.isFile ?? !entry.isDirectory,
      isSymbolicLink: Boolean(entry.isSymbolicLink),
    }))
    listCache.set(cacheKey, { entries, expiresAt: Date.now() + FS_LIST_CACHE_TTL_MS })
    return entries
  })()
  const tracked = task.finally(() => {
    if (listInFlight.get(cacheKey) === tracked) listInFlight.delete(cacheKey)
  })
  listInFlight.set(cacheKey, tracked)
  return tracked
}

export const createDirectory = async (
  dirPath: string,
  options?: { allowOutsideWorkspace?: boolean; asProject?: boolean },
): Promise<{ success: boolean; path: string }> => {
  const bridge = desktopFiles()
  if (bridge?.createDirectory) {
    try {
      return await bridge.createDirectory(dirPath)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(message || "Failed to create directory")
    }
  }
  if (options?.asProject) {
    const response = await runtimeFetch("/api/pialo/directory", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: dirPath, create: true }),
    })
    if (!response.ok) {
      const error: unknown = await response.json().catch(() => ({ error: "Failed to create project directory" }))
      const message = error && typeof error === "object" && "error" in error && typeof error.error === "string"
        ? error.error
        : "Failed to create project directory"
      throw new Error(message)
    }
    return directoryMutationSchema.parse(await response.json())
  }
  const payload = {
    path: dirPath,
    ...(options?.allowOutsideWorkspace ? { allowOutsideWorkspace: true } : {}),
  }
  const response = await runtimeFetch("/api/fs/mkdir", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  })
  if (!response.ok) {
    const error: unknown = await response.json().catch(() => ({ error: "Failed to create directory" }))
    const message = error && typeof error === "object" && "error" in error && typeof error.error === "string"
      ? error.error
      : "Failed to create directory"
    throw new Error(message)
  }
  return directoryMutationSchema.parse(await response.json())
}

export const cloneRepository = async (input: {
  remoteUrl: string
  destinationPath: string
  gitIdentityId?: string | null
}): Promise<{ success: boolean; path: string; output?: string }> => {
  const response = await runtimeFetch("/api/fs/clone", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(input),
  })
  if (!response.ok) {
    const error: unknown = await response.json().catch(() => ({ error: "Failed to clone repository" }))
    const message = error && typeof error === "object" && "error" in error && typeof error.error === "string"
      ? error.error
      : "Failed to clone repository"
    throw new Error(message)
  }
  return cloneResponseSchema.parse(await response.json())
}

export const searchFiles = async (
  query: string,
  options?: {
    directory?: string | null
    limit?: number
    includeHidden?: boolean
    respectGitignore?: boolean
    signal?: AbortSignal
  },
): Promise<ProjectFileSearchHit[]> => {
  const params = new URLSearchParams({ query })
  if (options?.directory) params.set("directory", options.directory)
  if (options?.limit !== undefined) params.set("limit", String(options.limit))
  if (options?.includeHidden) params.set("includeHidden", "true")
  if (options?.respectGitignore !== undefined) {
    params.set("respectGitignore", options.respectGitignore ? "true" : "false")
  }
  const request: RequestInit = {}
  if (options?.signal) request.signal = options.signal
  const response = await runtimeFetch(`/api/fs/search?${params}`, request)
  if (!response.ok) {
    throw new Error(`Failed to search files (${response.status})`)
  }
  const parsed = searchResponseSchema.parse(await response.json())
  return parsed.files.map((file) => {
    const hit: ProjectFileSearchHit = {
      name: file.name,
      path: normalizeFsPath(file.path),
      relativePath: normalizeFsPath(file.relativePath),
    }
    if (file.extension !== undefined) hit.extension = file.extension
    return hit
  })
}

export const searchFilesForQuery = async (input: FileSearchQuery): Promise<FileSearchResult[]> => {
  const hits = await searchFiles(input.query, {
    directory: input.directory,
    limit: input.maxResults,
    includeHidden: input.includeHidden,
    respectGitignore: input.respectGitignore,
    signal: input.signal,
  })
  return hits.map((hit) => ({ path: hit.path }))
}

export const listDirectory = async (
  path: string,
  options?: { respectGitignore?: boolean },
): Promise<DirectoryListResult> => {
  const entries = await listLocalDirectory(path, options)
  return {
    directory: normalizeFsPath(path),
    entries: entries.map((entry) => ({
      name: entry.name,
      path: entry.path,
      isDirectory: entry.isDirectory,
    })),
  }
}

export const runtimeFs = {
  getDirectory,
  setDirectory,
  getFilesystemHome,
  getFilesystemHomeInfo,
  getDirectoryAvailability,
  getDirectoryRealPaths,
  listLocalDirectory,
  listDirectory,
  createDirectory,
  cloneRepository,
  searchFiles,
  searchFilesForQuery,
}
