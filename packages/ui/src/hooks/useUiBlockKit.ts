import * as React from 'react'

import { KIT_SHARED_CSS, kitVariables } from '@/components/chat/lib/visualKit'
import type { Theme } from '@/types/theme'

function addKitStyles() {
  if (document.querySelector('style[data-tr-visual-kit]')) return
  const style = document.createElement('style')
  style.dataset.trVisualKit = ''
  style.textContent = KIT_SHARED_CSS
  document.head.append(style)
}

export function useUiBlockKit(
  blockRef: React.RefObject<HTMLElement | null>,
  theme: Theme,
  parsedKind: string,
): void {
  React.useInsertionEffect(addKitStyles, [])
  React.useLayoutEffect(() => {
    const element = blockRef.current
    if (!element) return
    for (const [name, color] of Object.entries(kitVariables(theme))) element.style.setProperty(name, color)
  }, [blockRef, parsedKind, theme])
}
