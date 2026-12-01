import type { Theme } from '@/types/theme'
import { getReadableThemeColors } from '@/lib/theme/readableColors'

const CHART_SERIES = {
  dark: ['#60a5fa', '#2dd4bf', '#a78bfa', '#f472b6', '#a3e635'],
  light: ['#2563eb', '#0d9488', '#7c3aed', '#db2777', '#65a30d'],
} as const

const SERIES_COUNT = 6

export const chartSeriesColors = (theme: Theme): string[] => [theme.colors.primary.base, ...CHART_SERIES[theme.metadata.variant]]

export const seriesColor = (index: number) => `var(--tr-series-${(index % SERIES_COUNT) + 1})`

const TONES = ['success', 'warning', 'error', 'info'] as const

export const TILE_TONES = {
  dark: { '--tr-tile-tone': '3%', '--tr-tile-inset-tone': '4.5%', '--tr-tile-hover-tone': '5.5%' },
  light: { '--tr-tile-tone': '4%', '--tr-tile-inset-tone': '6%', '--tr-tile-hover-tone': '7%' },
} as const

export function kitVariables(theme: Theme) {
  const readable = getReadableThemeColors(theme)
  const { status } = theme.colors
  return {
    ...Object.fromEntries(chartSeriesColors(theme).map((color, index) => [`--tr-series-${index + 1}`, color])),
    '--tr-tone-success': status.success,
    '--tr-tone-warning': status.warning,
    '--tr-tone-error': status.error,
    '--tr-tone-info': status.info,
    '--tr-success-text': readable.tinted.success,
    '--tr-warning-text': readable.tinted.warning,
    '--tr-error-text': readable.tinted.error,
    '--tr-info-text': readable.tinted.info,
    ...TILE_TONES[theme.metadata.variant],
  }
}

const rem = (amount: number) => `calc(var(--tr-rem,1rem) * ${amount})`

export const KIT_SHARED_CSS = `.tr-box{box-sizing:border-box;padding:${rem(0.625)} ${rem(0.75)};border-radius:${rem(0.75)};background-color:color-mix(in srgb,var(--foreground) var(--tr-tile-tone),transparent)}`
  + `.tr-box .tr-box{background-color:color-mix(in srgb,var(--foreground) var(--tr-tile-inset-tone),transparent)}`
  + '.tr-badge{display:inline-flex;align-items:center;padding:.0625em .5em;border-radius:999px;background-color:color-mix(in srgb,var(--foreground) 6%,transparent);color:var(--muted-foreground);font-size:.8125em;font-weight:500;line-height:1.45;white-space:nowrap}'
  + '.tr-badge[data-tone]{background-color:color-mix(in srgb,var(--tr-tone) 15%,transparent);color:var(--tr-tone-text)}'
  + TONES.map((tone) => `.tr-badge[data-tone=${tone}]{--tr-tone:var(--tr-tone-${tone});--tr-tone-text:var(--tr-${tone}-text)}`).join('')
  + '.tr-dot{display:inline-block;width:.5em;height:.5em;border-radius:50%;background-color:var(--color,var(--tr-series-1));vertical-align:.1em}'
  + '.tr-track,.tr-bar{background-color:color-mix(in srgb,var(--foreground) 6%,transparent)}'
  + `.tr-bar{display:block;height:${rem(0.375)};border-radius:999px;overflow:hidden}`
  + '.tr-bar::before{content:"";display:block;width:var(--value,0%);max-width:100%;height:100%;border-radius:inherit;background-color:var(--color,var(--tr-series-1))}'
