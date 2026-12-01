import { setTimeout as wait } from "node:timers/promises"

export const assistantReplies = (messages) => messages
  .filter((message) => message.type === "assistant")
  .map((message) => message.content?.filter((part) => part.type === "text").map((part) => part.text).join("").trim())
  .filter(Boolean)

export const createSessionClient = ({ apiUrl, project, transport = async (path, { body, timeoutMs }) => {
  const response = await fetch(`${apiUrl}${path}`, {
    method: body ? "POST" : "GET",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body,
    signal: AbortSignal.timeout(timeoutMs),
  })
  return { response, body: await response.json().catch(() => null) }
} }) => {
  const request = async (path, { body, timeoutMs = 30_000 } = {}) => {
    const result = await transport(path, { body: body && JSON.stringify({ directory: project, ...body }), timeoutMs })
    if (!result.response.ok) throw new Error(`${path} answered ${result.response.status}: ${result.body?.error ?? result.response.statusText}`)
    return result.body
  }

  const messages = async (id, timeoutMs) => {
    const page = await request(`/api/session/${encodeURIComponent(id)}/message?limit=100&order=desc`, { timeoutMs })
    if (!Array.isArray(page?.data)) throw new Error("Invalid session message list")
    return page.data
  }

  return {
    create: (title) => request("/api/pialo/sessions", { body: { title } }),
    messages,
    async status(id) {
      const response = await request("/api/session/active")
      const active = response?.data ?? response
      if (!active || typeof active !== "object" || Array.isArray(active)) throw new Error("Invalid active session snapshot")
      return Object.hasOwn(active, id) ? "busy" : "idle"
    },
    async send(id, prompt, model, { agent, wait: waitForTurn = false, timeoutMs = 30_000 } = {}) {
      const result = await request(`/api/pialo/sessions/${encodeURIComponent(id)}/send`, { body: { prompt, model, agent } })
      if (result?.promptDispatched !== true) throw new Error(result?.promptError ?? "The prompt was not dispatched")
      if (!waitForTurn) return
      if (result.baselineIdleRecordId === undefined) throw new Error("The session's previous idle record is unknown")

      const deadline = Date.now() + timeoutMs
      let remaining = timeoutMs
      while (remaining > 0) {
        const idle = (await messages(id, remaining)).find((message) => message.type === "idle")
        if (idle?.id && idle.id !== result.baselineIdleRecordId) return
        await wait(Math.min(remaining, 250))
        remaining = deadline - Date.now()
      }
      throw new Error(`Session ${id} did not complete its turn within ${timeoutMs / 1000} s`)
    },
  }
}

export const createLocalSessionClient = async (port, project) => {
  await import("../../packages/web/scripts/register-server-sources.mjs")
  const { requestJson } = await import("../../packages/web/bin/lib/cli-http.ts")
  const { parseArgs } = await import("../../packages/web/bin/lib/cli-args.ts")
  const { options: { uiPassword } } = parseArgs([])
  return createSessionClient({
    project,
    transport: (path, options) => requestJson(Number(port), path, { ...options, uiPassword, method: options.body ? "POST" : "GET" }),
  })
}
