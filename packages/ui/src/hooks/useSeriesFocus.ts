import * as React from 'react'

import { useDebouncedValue } from './useDebouncedValue'

export type SeriesFocus = {
  focused: number | null
  picked: number | null
  hover: (index: number | null) => void
  rest: (index: number | null) => void
  toggle: (index: number) => void
}


export function useSeriesFocus(count: number): SeriesFocus {
  const [hovered, setHovered] = React.useState<number | null>(null)
  const [picked, setPicked] = React.useState<number | null>(null)
  const applied = useDebouncedValue(hovered, 150)
  const inRange = (index: number | null) => (index !== null && index < count ? index : null)
  return {
    focused: inRange(applied) ?? inRange(picked),
    picked: inRange(picked),
    hover: (index) => setHovered(index),
    rest: (index) => setHovered(index),
    toggle: (index) => setPicked((current) => (current === index ? null : index)),
  }
}
