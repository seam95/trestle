import * as React from 'react'

import { dispatchTabStep } from '@/components/chat/lib/scroll/timelineScrollIntent'

export function useTabStepFocus(
  active: string,
  panel: React.RefObject<HTMLElement | null>,
  block: React.RefObject<HTMLElement | null>,
  stepped: React.RefObject<boolean>,
): void {
  React.useEffect(() => {
    if (!stepped.current) return
    stepped.current = false
    panel.current?.focus({ preventScroll: true })
    dispatchTabStep(block.current)
  }, [active, block, panel, stepped])
}
