import React from 'react'

import type { CatalogChangedPush } from '@pialo/contracts'

import { piClient } from '@/lib/pi/client'
import { normalizePath } from '@/lib/pathNormalization'
import { setCurrentPiCatalogDirectory, setPiCatalog, setPiCatalogFailure } from '@/stores/piCatalog'

const messageOf = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause))

export async function loadPiCatalog(directory: string, sessionId?: string): Promise<void> {
  const [commands, skills] = await Promise.all([
    piClient.listSessionCommands(directory, sessionId),
    piClient.listSkills(directory),
  ])
  setPiCatalog(directory, commands, skills)
}

export function usePiCatalog(sessionId: string | null, directory: string | null, enabled = true): void {
  const requestSeq = React.useRef(0)

  const reload = React.useCallback(async () => {
    if (!enabled || !directory) return
    const seq = ++requestSeq.current
    try {
      await loadPiCatalog(directory, sessionId ?? undefined)
    } catch (cause) {
      if (seq !== requestSeq.current) return
      setPiCatalogFailure(directory, messageOf(cause))
    }
  }, [directory, enabled, sessionId])

  React.useEffect(() => {
    setCurrentPiCatalogDirectory(directory)
    if (!enabled || !directory) return
    void reload()
    return () => {
      requestSeq.current += 1
    }
  }, [directory, enabled, reload])

  React.useEffect(() => piClient.subscribePushes((push) => {
    if (push.channel !== 'catalog.changed') return
    // SAFETY: The host sends CatalogChangedPush on catalog.changed; ws-schemas parses it before delivery.
    const payload = push.data as CatalogChangedPush
    if (payload.scope === 'global') {
      void reload()
      return
    }
    if (payload.directory === null || directory === null) return
    if (normalizePath(payload.directory) !== normalizePath(directory)) return
    void reload()
  }), [directory, reload])

  React.useEffect(() => piClient.subscribeStatus((status) => {
    if (status === 'open') void reload()
  }), [reload])
}
