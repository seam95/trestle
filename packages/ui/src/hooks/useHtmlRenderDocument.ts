import * as React from 'react'

import type { ChatQuoteAnchor } from '@/lib/chatQuoteAnchor'
import { openExternalUrl } from '@/lib/url'
import { dispatchFrameScroll } from '@/components/chat/lib/scroll/timelineScrollIntent'
import { dispatchFrameSelection } from '@/components/chat/message/frameSelection'
import {
  clearOtherPageSelections,
  registerPageFrame,
  type PageFrameHandle,
  type PageQuoteMark,
} from '@/components/chat/message/pageQuoteBridge'
import {
  buildHtmlRenderDocument,
  htmlRenderAnswerStateMessage,
  htmlRenderClearSelectionMessage,
  htmlRenderMarksMessage,
  htmlRenderPointerMessage,
  htmlRenderRevealMessage,
  htmlRenderSubmitReply,
  htmlRenderThemeMessage,
  readHtmlRenderFrameMessage,
  type HtmlRenderAnswerState,
  type HtmlRenderSubmission,
} from '@/components/chat/message/parts/htmlRender'
import { useHtmlRenderTheme } from './useHtmlRenderTheme'

const NO_RECT = { top: 0, left: 0, width: 0, height: 0 }

export interface HtmlRenderDocumentOptions {
  partId: string
  html: string
  contained: boolean
  answerState: HtmlRenderAnswerState
  declineLabel: string
  frameRef: React.RefObject<HTMLIFrameElement | null>
  onSubmit?: (submission: HtmlRenderSubmission) => Promise<void>
  onDecline?: () => void
  onDeclinePlaced?: (placed: boolean) => void
  onContentHeight?: (height: number) => void
}

export function useHtmlRenderDocument({
  partId, html, contained, answerState, declineLabel, frameRef, onSubmit, onDecline, onDeclinePlaced, onContentHeight,
}: HtmlRenderDocumentOptions) {
  const theme = useHtmlRenderTheme()
  const [initialTheme] = React.useState(theme)
  const [initialAnswerState] = React.useState(answerState)
  const [initialDeclineLabel] = React.useState(declineLabel)
  const srcDoc = React.useMemo(
    () => buildHtmlRenderDocument(html, initialTheme, {
      contained,
      answerState: initialAnswerState,
      declineLabel: initialDeclineLabel,
    }),
    [contained, html, initialAnswerState, initialDeclineLabel, initialTheme],
  )
  const loadedRef = React.useRef(false)
  const pendingRevealRef = React.useRef<ChatQuoteAnchor | null>(null)
  const submitRef = React.useRef({ answerState, onSubmit, onDecline, onDeclinePlaced })

  const postState = React.useCallback(() => {
    frameRef.current?.contentWindow?.postMessage(htmlRenderThemeMessage(theme), '*')
    frameRef.current?.contentWindow?.postMessage(htmlRenderAnswerStateMessage(answerState), '*')
  }, [answerState, frameRef, theme])
  React.useEffect(postState, [postState])
  React.useLayoutEffect(() => {
    submitRef.current = { answerState, onSubmit, onDecline, onDeclinePlaced }
  }, [answerState, onDecline, onDeclinePlaced, onSubmit])

  const pointerOverRef = React.useRef(false)
  const postPointer = React.useCallback((over: boolean) => {
    pointerOverRef.current = over
    frameRef.current?.contentWindow?.postMessage(htmlRenderPointerMessage(over), '*')
  }, [frameRef])

  const [shown, setShown] = React.useState(false)
  const handleLoad = React.useCallback(() => {
    setShown(true)
    loadedRef.current = true
    postState()
    if (pointerOverRef.current) postPointer(true)
    const pending = pendingRevealRef.current
    pendingRevealRef.current = null
    if (pending) frameRef.current?.contentWindow?.postMessage(htmlRenderRevealMessage(pending), '*')
  }, [frameRef, postPointer, postState])

  React.useEffect(() => {
    const frame = frameRef.current
    if (!frame) return
    const handle: PageFrameHandle = {
      partId,
      reveal: (anchor) => {
        frame.scrollIntoView({ block: 'center', inline: 'nearest' })
        if (loadedRef.current) frame.contentWindow?.postMessage(htmlRenderRevealMessage(anchor), '*')
        else pendingRevealRef.current = anchor
      },
      setMarks: (marks: readonly PageQuoteMark[]) => {
        frame.contentWindow?.postMessage(htmlRenderMarksMessage(marks), '*')
      },
      clearSelection: () => {
        frame.contentWindow?.postMessage(htmlRenderClearSelectionMessage(), '*')
        dispatchFrameSelection(frame, { text: '', rect: NO_RECT, dismiss: true })
      },
    }
    const unregister = registerPageFrame(handle)
    return () => unregister()
  }, [frameRef, partId])

  React.useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const frame = frameRef.current
      if (!frame || event.source !== frame.contentWindow) return
      const message = readHtmlRenderFrameMessage(event)
      if (message?.kind === 'size') {
        setShown(true)
        onContentHeight?.(message.height)
      }
      if (message?.kind === 'open-link') void openExternalUrl(message.url)
      if (message?.kind === 'scroll') dispatchFrameScroll(frame, message.direction)
      if (message?.kind === 'submit') {
        const reply = (error?: string) => frame.contentWindow?.postMessage(htmlRenderSubmitReply(message.id, error), '*')
        const { answerState: current, onSubmit: deliver } = submitRef.current
        if (!deliver || !current.waiting) return reply('This page is not waiting for an answer')
        if (navigator.userActivation && !navigator.userActivation.isActive) return reply('pialo.submit works only from a click')
        if (!message.submission.summary) return reply('summary is required: the choice in a few words')
        deliver(message.submission).then(() => reply(), (error) => reply(error instanceof Error ? error.message : String(error)))
      }
      if (message?.kind === 'decline') {
        const { answerState: current, onDecline: decline } = submitRef.current
        if (!decline || !current.waiting || (navigator.userActivation && !navigator.userActivation.isActive)) {
          frame.contentWindow?.postMessage(htmlRenderAnswerStateMessage(current), '*')
        } else {
          decline()
        }
      }
      if (message?.kind === 'decline-placed') submitRef.current.onDeclinePlaced?.(message.placed)
      if (message?.kind === 'selection') {
        if (message.text || message.dismiss) {
          window.getSelection()?.removeAllRanges()
          clearOtherPageSelections(partId, Boolean(message.text))
        }
        dispatchFrameSelection(frame, {
          text: message.text,
          rect: message.rect,
          anchor: message.anchor ? { ...message.anchor, page: { partId } } : undefined,
          clear: () => frame.contentWindow?.postMessage(htmlRenderClearSelectionMessage(), '*'),
        })
      }
      if (message?.kind === 'selection-escape') {
        frame.contentWindow?.postMessage(htmlRenderClearSelectionMessage(), '*')
        dispatchFrameSelection(frame, { text: '', rect: NO_RECT, dismiss: true })
      }
    }
    window.addEventListener('message', handleMessage)
    return () => window.removeEventListener('message', handleMessage)
  }, [frameRef, onContentHeight, partId])

  return { srcDoc, shown, theme, handleLoad, postPointer }
}
