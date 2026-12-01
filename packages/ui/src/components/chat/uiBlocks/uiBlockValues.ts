import * as React from 'react'
import { z } from 'zod'

import { blockNode, tones, type BlockValue } from './catalog'

export type Tone = (typeof tones)[number]
export type NodeProps = { props: BlockValue }

export const toneText = {
  neutral: 'text-muted-foreground',
  info: 'text-[var(--status-info)]',
  success: 'text-[var(--status-success)]',
  warning: 'text-[var(--status-warning)]',
  error: 'text-[var(--status-error)]',
} satisfies Record<Tone, string>

export const toneFill = {
  neutral: 'tr-tile',
  info: 'bg-[var(--status-info-background)]',
  success: 'bg-[var(--status-success-background)]',
  warning: 'bg-[var(--status-warning-background)]',
  error: 'bg-[var(--status-error-background)]',
} satisfies Record<Tone, string>

const numberFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 20 })

export const formatNumber = (value: number) => numberFormat.format(value).replace(/,/g, ' ')
export const unitSuffix = (unit?: string) => (!unit ? '' : /^[%°]/.test(unit) ? unit : ` ${unit}`)
export const unitLeads = (unit?: string) => unit === '$' || unit === '£'
export const formatWithUnit = (value: number, unit?: string) => (
  unitLeads(unit) ? `${unit}${formatNumber(value)}` : `${formatNumber(value)}${unitSuffix(unit)}`
)
export const number = z.number()
export const display = (value: string | number) => {
  const parsed = number.safeParse(value)
  return parsed.success ? formatNumber(parsed.data) : String(value)
}

export function useBlockProps<S extends z.ZodType>(schema: S, props: BlockValue): z.infer<S> | null {
  const parsed = schema.safeParse(props)
  const last = React.useRef<z.infer<S> | null>(null)
  if (parsed.success) last.current = parsed.data
  return last.current
}

export const isButtonNode = (value: BlockValue) => blockNode.safeParse(value).data?.typeName === 'Button'
