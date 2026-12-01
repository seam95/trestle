import * as React from 'react'

import { dispatchPageWaiting } from '@/components/chat/lib/scroll/timelineScrollIntent'

export function usePageWaitingDispatch(
  blockRef: React.RefObject<HTMLElement | null>,
  waiting: boolean,
  height?: number,
): void {
  React.useEffect(() => {
    if (waiting) dispatchPageWaiting(blockRef.current)
  }, [blockRef, height, waiting])
}
