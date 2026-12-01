import * as React from 'react'

import type { ToolPart } from '@/lib/pi/model'
import type { RenderedPageAsk } from '@/lib/pi/rendered-page'
import { loadLaterPages, useLaterPage } from '@/stores/useLaterPagesStore'
import { useSessionDirectory, useSessionStatus, useSessionStatusSnapshotReady } from '@/sync/sync-context'

export const livePageAsk = (ask: RenderedPageAsk, sessionIdle: boolean): RenderedPageAsk => (
  ask.kind === 'waiting' && sessionIdle ? { kind: 'unanswered' } : ask
)

export const laterPageAsk = (page: ReturnType<typeof useLaterPage>): RenderedPageAsk => {
  if (page?.status === 'waiting') return { kind: 'waiting', later: true }
  const undelivered = page && !page.delivered ? { undelivered: true as const } : {}
  if (page?.status === 'answered') {
    const answer = page.answer
    return answer?.answered === true
      ? { kind: 'answered', summary: answer.summary, data: answer.data, ...undelivered }
      : { kind: 'show' }
  }
  if (page?.status === 'declined') return { kind: 'declined', ...undelivered }
  if (page?.status === 'not-drawn') return { kind: 'not-drawn', ...undelivered }
  return { kind: 'show' }
}

export const pageBlocksTurn = (ask: RenderedPageAsk): boolean => ask.kind === 'waiting' && ask.later !== true

export function usePageAsk(part: ToolPart, ask: RenderedPageAsk | undefined): RenderedPageAsk | undefined {
  React.useEffect(() => {
    void loadLaterPages()
  }, [])
  const laterPage = useLaterPage(ask?.kind === 'later' ? part.sessionID : '', part.callID)
  const sessionId = ask?.kind === 'waiting' ? part.sessionID : ''
  const directory = useSessionDirectory(sessionId || undefined)
  const status = useSessionStatus(sessionId, directory)
  const snapshotReady = useSessionStatusSnapshotReady(directory, sessionId)
  if (!ask) return undefined
  if (ask.kind === 'later') return laterPageAsk(laterPage)
  return livePageAsk(ask, status ? status.type === 'idle' : snapshotReady)
}
