import { formatSeasonLabel } from '@/@core/utils/season'
import { describe, expect, it } from 'vitest'

describe('formatSeasonLabel', () => {
  it('formats specials and positive seasons consistently', () => {
    expect(formatSeasonLabel(0, '特别篇')).toBe('特别篇')
    expect(formatSeasonLabel(-0, '特别篇')).toBe('特别篇')
    expect(formatSeasonLabel('0', '特别篇')).toBe('特别篇')
    expect(formatSeasonLabel(1, '特别篇')).toBe('S01')
    expect(formatSeasonLabel('12', '特别篇')).toBe('S12')
  })

  it('safely returns empty string for NaN, Infinity, negative, blank, and non-numeric values', () => {
    expect(formatSeasonLabel(Number.NaN, '特别篇')).toBe('')
    expect(formatSeasonLabel(Number.POSITIVE_INFINITY, '特别篇')).toBe('')
    expect(formatSeasonLabel(Number.NEGATIVE_INFINITY, '特别篇')).toBe('')
    expect(formatSeasonLabel(-1, '特别篇')).toBe('')
    expect(formatSeasonLabel('abc', '特别篇')).toBe('')
    expect(formatSeasonLabel('   ', '特别篇')).toBe('')
    expect(formatSeasonLabel('', '特别篇')).toBe('')
    expect(formatSeasonLabel(null, '特别篇')).toBe('')
    expect(formatSeasonLabel(undefined, '特别篇')).toBe('')
  })
})
