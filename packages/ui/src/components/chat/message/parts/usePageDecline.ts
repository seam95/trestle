import * as React from 'react'
import { toast } from 'sonner'

import { useI18n } from '@/lib/i18n'
import { answerRenderedPage } from '@/lib/renderPageAnswer'

export type PageDecline = 'idle' | 'sending' | 'declined'

export function usePageDecline(sessionId: string, callId: string, later = false): [PageDecline, () => void] {
  const { t } = useI18n()
  const [state, setState] = React.useState<PageDecline>('idle')
  const decline = React.useCallback(async () => {
    setState('sending')
    const result = await answerRenderedPage({ sessionId, callId, later, declined: true })
    if (result.ok) {
      setState('declined')
      return
    }
    setState('idle')
    toast.error(t('chat.htmlRender.answerFailed'), { description: result.error })
  }, [callId, later, sessionId, t])
  return [state, () => void decline()]
}
