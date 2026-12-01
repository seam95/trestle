import React from "react"

import {
  peekCompletionReceipt,
  subscribeCompletionReceipts,
  type CompletionReceipt,
} from "./completion-receipts"
import { acknowledgeCompletion } from "./session-unread"

const canAcknowledge = (): boolean => (
  typeof document !== "undefined"
  && typeof window !== "undefined"
  && document.visibilityState === "visible"
  && document.hasFocus()
)

export function useCompletionAck(sessionId: string | null, atEnd: boolean): void {
  const [receipt, setReceipt] = React.useState<CompletionReceipt | null>(
    () => (sessionId ? peekCompletionReceipt(sessionId) : null),
  )

  React.useEffect(() => {
    if (!sessionId) {
      setReceipt(null)
      return
    }
    const sync = () => setReceipt(peekCompletionReceipt(sessionId))
    sync()
    return subscribeCompletionReceipts(sync)
  }, [sessionId])

  React.useEffect(() => {
    if (!sessionId || !atEnd || !receipt) return
    const acknowledge = () => {
      if (!canAcknowledge()) return
      void acknowledgeCompletion(sessionId, receipt.completionId)
    }
    acknowledge()
    document.addEventListener("visibilitychange", acknowledge)
    window.addEventListener("focus", acknowledge)
    return () => {
      document.removeEventListener("visibilitychange", acknowledge)
      window.removeEventListener("focus", acknowledge)
    }
  }, [sessionId, atEnd, receipt])
}
