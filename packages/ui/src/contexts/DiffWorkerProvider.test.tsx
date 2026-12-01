import { expect, test } from 'bun:test'

import { settleOptionalWarmup } from './DiffWorkerProvider'

test('an optional warm-up failure is reported instead of escaping', async () => {
  const warnings: string[] = []
  const originalWarn = console.warn
  console.warn = (...args: Parameters<typeof console.warn>) => {
    warnings.push(args.map(String).join(' '))
  }
  try {
    await settleOptionalWarmup(Promise.reject(new Error('engine unavailable')), 'Chat highlights are unavailable:')
    expect(warnings.join('\n')).toContain('engine unavailable')
  } finally {
    console.warn = originalWarn
  }
})

test('an optional warm-up success stays silent', async () => {
  const warnings: string[] = []
  const originalWarn = console.warn
  console.warn = (...args: Parameters<typeof console.warn>) => {
    warnings.push(args.map(String).join(' '))
  }
  try {
    await settleOptionalWarmup(Promise.resolve(), 'Chat highlights are unavailable:')
    expect(warnings).toEqual([])
  } finally {
    console.warn = originalWarn
  }
})
