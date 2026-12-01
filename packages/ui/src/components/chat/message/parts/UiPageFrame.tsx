import * as React from 'react'
import { toast } from 'sonner'

import { usePageWaitingDispatch } from '@/hooks/usePageWaitingDispatch'
import { useI18n } from '@/lib/i18n'
import type { ToolPart } from '@/lib/pi/model'
import type { RenderedPageAsk } from '@/lib/pi/rendered-page'
import { answerRenderedPage } from '@/lib/renderPageAnswer'
import { pageAnswerSummary, uiBlockAnswerData, type UiBlockAnswer } from '../../uiBlocks/answer'
import type { UiBlockHost } from '../../uiBlocks/UiBlock'
import { useUiBlockComponent } from '../../uiBlocks/useUiBlockComponent'
import { DeclinePageButton } from './DeclinePageButton'
import { PageAskStatus } from './PageAskStatus'
import { usePageDecline } from './usePageDecline'
import { pageBlocksTurn } from './usePageAsk'

export function UiPageFrame({ part, source, ask }: { part: ToolPart; source: string; ask: RenderedPageAsk }) {
  const { t } = useI18n()
  const UiBlock = useUiBlockComponent()
  const [sentSummary, setSentSummary] = React.useState<string | null>(null)
  const { sessionID, callID } = part
  const later = ask.kind === 'waiting' && ask.later === true
  const [decline, sendDecline] = usePageDecline(sessionID, callID, later)
  const waiting = ask.kind === 'waiting' && sentSummary === null && decline !== 'declined'
  const blocking = waiting && pageBlocksTurn(ask)

  const submit = React.useCallback(async (answer: UiBlockAnswer) => {
    const summary = pageAnswerSummary(answer.summary)
    const result = await answerRenderedPage({ sessionId: sessionID, callId: callID, later, summary, data: answer.data })
    if (!result.ok) {
      toast.error(t('chat.htmlRender.answerFailed'), { description: result.error })
      throw new Error(result.error)
    }
    setSentSummary(summary)
  }, [callID, later, sessionID, t])

  const host = React.useMemo<UiBlockHost>(() => {
    const answered = ask.kind === 'answered' ? uiBlockAnswerData.safeParse(ask.data) : null
    return {
      kind: 'page',
      submit: waiting && decline === 'idle' ? submit : null,
      answered: answered?.success ? answered.data : null,
    }
  }, [ask, waiting, decline, submit])

  const reported = React.useRef(false)
  const reportNotDrawn = React.useCallback((errors: string[]) => {
    if (!waiting || reported.current) return
    reported.current = true
    void answerRenderedPage({ sessionId: sessionID, callId: callID, later, notDrawn: { errors } }).catch(() => undefined)
  }, [callID, later, sessionID, waiting])

  const blockRef = React.useRef<HTMLDivElement>(null)
  usePageWaitingDispatch(blockRef, blocking)

  return (
    <div
      ref={blockRef}
      className="my-2"
      data-ui-render-part={part.id}
      data-ui-render-message={part.messageID}
      data-waiting-page={blocking ? part.id : undefined}
    >
      {UiBlock
        ? (
          <UiBlock
            source={source}
            complete
            host={host}
            onNotDrawn={reportNotDrawn}
            actions={waiting ? <DeclinePageButton onDecline={sendDecline} disabled={decline === 'sending'} /> : null}
          />
        )
        : <pre dir="ltr" data-chat-quote-pending="true"><code>{source}</code></pre>}
      <PageAskStatus
        ask={decline === 'declined' && ask.kind === 'waiting' ? { kind: 'declined' } : ask}
        answeredSummary={ask.kind === 'answered' ? ask.summary : sentSummary ?? undefined}
      />
    </div>
  )
}
