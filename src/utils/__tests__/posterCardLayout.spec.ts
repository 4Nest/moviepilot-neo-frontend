import {
  POSTER_CARD_DESKTOP_GAP,
  POSTER_CARD_DESKTOP_MIN_WIDTH,
  POSTER_CARD_MOBILE_GAP,
  POSTER_CARD_MOBILE_MIN_WIDTH,
  calculatePosterCardColumns,
  calculatePosterCardWidth,
} from '@/utils/posterCardLayout'
import { describe, expect, it } from 'vitest'

describe('posterCardLayout', () => {
  it('computes mobile 2-column and wide-mobile 3-column poster widths consistently', () => {
    expect(calculatePosterCardColumns(304, POSTER_CARD_MOBILE_MIN_WIDTH, POSTER_CARD_MOBILE_GAP)).toBe(2)
    expect(calculatePosterCardWidth(304, POSTER_CARD_MOBILE_MIN_WIDTH, POSTER_CARD_MOBILE_GAP)).toBeCloseTo(146, 3)

    expect(calculatePosterCardColumns(359, POSTER_CARD_MOBILE_MIN_WIDTH, POSTER_CARD_MOBILE_GAP)).toBe(2)
    expect(calculatePosterCardWidth(359, POSTER_CARD_MOBILE_MIN_WIDTH, POSTER_CARD_MOBILE_GAP)).toBeCloseTo(173.5, 3)

    expect(calculatePosterCardColumns(374, POSTER_CARD_MOBILE_MIN_WIDTH, POSTER_CARD_MOBILE_GAP)).toBe(2)
    expect(calculatePosterCardWidth(374, POSTER_CARD_MOBILE_MIN_WIDTH, POSTER_CARD_MOBILE_GAP)).toBeCloseTo(181, 3)

    expect(calculatePosterCardColumns(414, POSTER_CARD_MOBILE_MIN_WIDTH, POSTER_CARD_MOBILE_GAP)).toBe(2)
    expect(calculatePosterCardWidth(414, POSTER_CARD_MOBILE_MIN_WIDTH, POSTER_CARD_MOBILE_GAP)).toBeCloseTo(201, 3)

    expect(calculatePosterCardColumns(480, POSTER_CARD_MOBILE_MIN_WIDTH, POSTER_CARD_MOBILE_GAP)).toBe(3)
    expect(calculatePosterCardWidth(480, POSTER_CARD_MOBILE_MIN_WIDTH, POSTER_CARD_MOBILE_GAP)).toBeCloseTo(152, 3)
  })

  it('computes desktop poster widths identically to ProgressiveCardGrid', () => {
    expect(calculatePosterCardColumns(736, POSTER_CARD_DESKTOP_MIN_WIDTH, POSTER_CARD_DESKTOP_GAP)).toBe(4)
    expect(calculatePosterCardWidth(736, POSTER_CARD_DESKTOP_MIN_WIDTH, POSTER_CARD_DESKTOP_GAP)).toBeCloseTo(172, 3)

    expect(calculatePosterCardColumns(1144, POSTER_CARD_DESKTOP_MIN_WIDTH, POSTER_CARD_DESKTOP_GAP)).toBe(7)
    expect(calculatePosterCardWidth(1144, POSTER_CARD_DESKTOP_MIN_WIDTH, POSTER_CARD_DESKTOP_GAP)).toBeCloseTo(
      (1144 - 96) / 7,
      3,
    )
  })

  it('falls back safely when available width is non-positive or invalid', () => {
    expect(calculatePosterCardColumns(0, 144, 16)).toBe(1)
    expect(calculatePosterCardWidth(0, 144, 16)).toBe(144)
    expect(calculatePosterCardWidth(Number.NaN, 104, 8)).toBe(104)
  })
})
