import type { Project } from "@/lib/pi/model"
import { piClient } from "@/lib/pi/client"
import { retry } from "./retry"
import type { GlobalState, State } from "./types"
import { runtimeFetch } from "../lib/runtime-fetch"
import { emitSyncConfigChanged } from "./sync-refs"
import { warmChatsRootDirectory } from "../lib/chatDirectories"
import { runBackgroundNetworkTask } from "../lib/background-network"
import { recoverBackgroundCommands } from "@/sync/background-shells"
import { hydratePiSessionStates } from "./pi-state-hydration"
import {
  readDirectoryStatusSnapshot,
  selectHeldSessionStatuses,
  readDirectoryFormSnapshot,
  readDirectoryPermissionSnapshot,
  type DirectoryRecoverySource,
} from "./directory-recovery-snapshots"
import { noteQuestionFormSnapshot } from "./recoverable-questions"

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

function projectID(directory: string, projects: Project[]) {
  return projects.find(
    (project) => project.worktree === directory || project.sandboxes?.includes(directory),
  )?.id
}


export async function bootstrapGlobal(set: (patch: Partial<GlobalState>) => void) {
  const results = await Promise.allSettled([
    warmChatsRootDirectory(),
    retry(async () => {
      const [location, home] = await Promise.all([piClient.getLocation(), piClient.getFilesystemHome()])
      set({ path: { directory: location.directory, worktree: location.project.directory, home: home ?? "" } })
    }),
    retry(() => piClient.getConfig().then((config) => set({ config }))),
    retry(() =>
      piClient.listProjects().then((data) => {
        const projects = data
          .filter((p) => !!p.worktree && !p.worktree.includes("host-test"))
          .sort((a, b) => cmp(a.id, b.id))
        set({ projects })
      }),
    ),
  ])

  const errors = results
    .filter((r): r is PromiseRejectedResult => r.status === "rejected")
    .map((r) => r.reason)
  if (errors.length) {
    console.error("[bootstrap] global bootstrap failed", errors[0])
  }

  if (errors.length === results.length) {
    let message = errors[0] instanceof Error ? errors[0].message : String(errors[0])
    try {
      const healthRes = await runtimeFetch("/health", { signal: AbortSignal.timeout(4000) })
      if (healthRes.ok) {
        const health = await healthRes.json()
        if (health.piHostReady === false) {
          message = "The Pi host is not ready"
        }
      }
    } catch {
      // health endpoint itself unreachable — use the original error
    }
    set({ ready: true, error: { type: "init", message } })
  } else {
    set({ ready: true, error: undefined })
  }
}


type DirectoryBootstrapInput = {
  directory: string
  store: DirectoryRecoverySource
  set: (patch: Partial<State>) => void
  isStale?: () => boolean
  global: {
    config: State["config"]
    projects: Project[]
    path: GlobalState["path"]
  }
  loadSessions: (directory: string) => Promise<void> | void
}

type BootstrapResult = "complete" | "failed" | "stale"

export function bootstrapDirectory(input: DirectoryBootstrapInput) {
  const sessions = (async (): Promise<BootstrapResult> => {
    if (input.isStale?.()) return "stale"
    try {
      await input.loadSessions(input.directory)
      return input.isStale?.() ? "stale" : "complete"
    } catch (error) {
      if (input.isStale?.()) return "stale"
      console.error(`[bootstrap] session load failed for ${input.directory}`, error)
      return "failed"
    }
  })()
  const environment = initializeDirectory(input, sessions)
  return { sessions, environment }
}

async function initializeDirectory(input: DirectoryBootstrapInput, sessions: Promise<BootstrapResult>): Promise<BootstrapResult> {
  const { directory, store, set, global: g } = input
  const read = <T>(request: () => Promise<T>, priority?: "active-session") => retry(() => runBackgroundNetworkTask(() => {
    if (input.isStale?.()) throw new Error("Directory initialization superseded")
    return request()
  }, priority))
  const commit = (patch: Partial<State>): boolean => {
    if (input.isStale?.()) return false
    set(patch)
    return true
  }
  const state = store.getState()

  const seededProject = projectID(directory, g.projects)
  if (seededProject) commit({ project: seededProject })
  if (Object.keys(state.config ?? {}).length === 0 && Object.keys(g.config ?? {}).length > 0) {
    if (commit({ config: g.config })) emitSyncConfigChanged(directory, g.config)
  }
  commit({ status: "partial" })
  if (input.isStale?.()) return "stale"

  const critical = Promise.allSettled([
    sessions.then(async (listed) => {
      if (listed !== "complete") return
      await read(async () => {
        const session_status = await readDirectoryStatusSnapshot(store, async () => {
          const statuses = await piClient.getActiveSessionStatuses(directory)
          if (statuses === null) throw new Error("session.active failed")
          return selectHeldSessionStatuses(statuses, store.getState().session)
        })
        commit({ session_status, sessionStatusReady: true })
      }, "active-session")
    }),
    read(async () => {
      const form = await readDirectoryFormSnapshot(store, () => (
        piClient.listPendingForms({ directories: [directory] })
      ))
      if (commit({ form })) noteQuestionFormSnapshot(directory, Object.values(form).flat())
    }),
    read(async () => {
      const permission = await readDirectoryPermissionSnapshot(store, () => (
        piClient.listPendingPermissions({ directories: [directory] })
      ))
      commit({ permission })
    }),
    read(() => piClient.getConfig(directory).then((config) => {
      if (commit({ config })) emitSyncConfigChanged(directory, config)
    })),
    read(() =>
      piClient.getLocation(directory).then((location) => {
        commit({
          project: location.project.id,
          path: { directory: location.directory, worktree: location.project.directory, home: g.path.home },
        })
      }),
    ),
  ])
  const enrichment = Promise.allSettled([
    read(() => piClient.getVcs(directory).then((vcs) => commit({ vcs }))),
    recoverBackgroundCommands(
      () => hydratePiSessionStates(piClient, directory),
      (sessionId) => piClient.sessionResources(sessionId),
    ),
  ])
  const [results, enrichmentResults] = await Promise.all([critical, enrichment])
  if (input.isStale?.()) return "stale"
  const enrichmentErrors = enrichmentResults.filter((result): result is PromiseRejectedResult => result.status === "rejected")
  if (enrichmentErrors.length) console.warn(`[bootstrap] optional enrichment failed for ${directory}`, enrichmentErrors[0].reason)
  const errors = results.filter((result): result is PromiseRejectedResult => result.status === "rejected")
  if (errors.length) {
    console.error(`[bootstrap] environment initialization failed for ${directory}`, errors[0].reason)
    return "failed"
  }
  commit({ status: "complete" })
  return "complete"
}
