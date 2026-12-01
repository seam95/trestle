import * as React from 'react'

const STEP_MIN_WIDTH_REM = 7

export function useStepsFitRow(count: number): readonly [React.RefObject<HTMLDivElement | null>, boolean] {
  const ref = React.useRef<HTMLDivElement>(null)
  const [fits, setFits] = React.useState(true)
  React.useLayoutEffect(() => {
    const element = ref.current
    const view = element?.ownerDocument.defaultView
    if (!element || !view || count === 0) return
    const check = () => {
      const rem = Number.parseFloat(view.getComputedStyle(element.ownerDocument.documentElement).fontSize) || 16
      setFits(element.clientWidth >= count * STEP_MIN_WIDTH_REM * rem)
    }
    check()
    const observer = new ResizeObserver(check)
    observer.observe(element)
    return () => observer.disconnect()
  }, [count])
  return [ref, fits] as const
}
