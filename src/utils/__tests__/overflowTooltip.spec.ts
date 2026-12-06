import { describe, expect, it, vi } from 'vitest'
import {
  bindOverflowTooltipActivator,
  hasClippedDescendantOverflow,
  isElementTextOverflowing,
  normalizeTooltipText,
  shouldSuppressRedundantTitleTooltip,
} from '@/utils/overflowTooltip'

function mockElementMetrics(
  el: HTMLElement,
  metrics: {
    clientWidth: number
    scrollWidth: number
    clientHeight?: number
    scrollHeight?: number
    rectWidth?: number
    rectHeight?: number
  },
) {
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: metrics.clientWidth })
  Object.defineProperty(el, 'scrollWidth', { configurable: true, value: metrics.scrollWidth })
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: metrics.clientHeight ?? 20 })
  Object.defineProperty(el, 'scrollHeight', { configurable: true, value: metrics.scrollHeight ?? 20 })
  if (metrics.rectWidth !== undefined || metrics.rectHeight !== undefined) {
    el.getBoundingClientRect = () =>
      ({
        width: metrics.rectWidth ?? metrics.clientWidth,
        height: metrics.rectHeight ?? metrics.clientHeight ?? 20,
        top: 0,
        right: metrics.rectWidth ?? metrics.clientWidth,
        bottom: metrics.rectHeight ?? metrics.clientHeight ?? 20,
        left: 0,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect
  }
}

describe('overflowTooltip', () => {
  it('handles nullish elements and normalizes whitespace safely', () => {
    expect(normalizeTooltipText('  hello \n  world  ')).toBe('hello world')
    expect(normalizeTooltipText(null)).toBe('')
    expect(isElementTextOverflowing(null)).toBe(false)
    expect(hasClippedDescendantOverflow(null)).toBe(false)
    expect(shouldSuppressRedundantTitleTooltip(null, 'text')).toBe(true)
    expect(shouldSuppressRedundantTitleTooltip(document.createElement('div'), '   ')).toBe(true)
  })

  it('suppresses hover/focus tooltip when full text already fits without truncation', () => {
    const el = document.createElement('div')
    mockElementMetrics(el, { clientWidth: 260, scrollWidth: 260 })

    expect(isElementTextOverflowing(el)).toBe(false)

    const onMouseenter = vi.fn()
    const onFocus = vi.fn()
    const bound = bindOverflowTooltipActivator({ onMouseenter, onFocus })

    ;(bound.onMouseenter as (event: MouseEvent) => void)({ currentTarget: el } as unknown as MouseEvent)
    ;(bound.onFocus as (event: FocusEvent) => void)({ currentTarget: el } as unknown as FocusEvent)

    expect(onMouseenter).not.toHaveBeenCalled()
    expect(onFocus).not.toHaveBeenCalled()

    // 仅绑定单侧事件或无事件时不注入多余属性
    expect(bindOverflowTooltipActivator({ id: 'keep' })).toEqual({ id: 'keep' })
  })

  it('forwards hover/focus tooltip when text overflows horizontally or vertically (line-clamp)', () => {
    const horizontalEl = document.createElement('div')
    mockElementMetrics(horizontalEl, { clientWidth: 200, scrollWidth: 320 })
    expect(isElementTextOverflowing(horizontalEl)).toBe(true)

    const verticalEl = document.createElement('div')
    mockElementMetrics(verticalEl, { clientWidth: 200, scrollWidth: 200, clientHeight: 38, scrollHeight: 58 })
    expect(isElementTextOverflowing(verticalEl)).toBe(true)

    const onMouseenter = vi.fn()
    const onFocus = vi.fn()
    const bound = bindOverflowTooltipActivator({ onMouseenter, onFocus })

    ;(bound.onMouseenter as (event: MouseEvent) => void)({ currentTarget: horizontalEl } as unknown as MouseEvent)
    ;(bound.onFocus as (event: FocusEvent) => void)({ currentTarget: verticalEl } as unknown as FocusEvent)

    expect(onMouseenter).toHaveBeenCalledOnce()
    expect(onFocus).toHaveBeenCalledOnce()
  })

  it('measures inner targetSelector element and gracefully falls back in unmeasured jsdom', () => {
    const wrapper = document.createElement('div')
    const inner = document.createElement('span')
    inner.className = 'text-inner'
    wrapper.appendChild(inner)

    // 未排版测量（clientWidth/clientHeight 与 rect 均为 0）时返回 undefined 并放行兼容测试环境
    expect(isElementTextOverflowing(wrapper, { targetSelector: '.text-inner' })).toBeUndefined()
    // targetSelector 未命中时回退至宿主自身
    expect(isElementTextOverflowing(wrapper, { targetSelector: '.missing' })).toBeUndefined()

    mockElementMetrics(wrapper, { clientWidth: 300, scrollWidth: 300 })
    mockElementMetrics(inner, { clientWidth: 240, scrollWidth: 380 })
    expect(isElementTextOverflowing(wrapper, { targetSelector: '.text-inner' })).toBe(true)

    mockElementMetrics(inner, { clientWidth: 240, scrollWidth: 240 })
    expect(isElementTextOverflowing(wrapper, { targetSelector: '.text-inner' })).toBe(false)
  })

  it('treats visible non-clipping inline and overflow-visible elements as non-overflowing', () => {
    const inlineSpan = document.createElement('span')
    mockElementMetrics(inlineSpan, {
      clientWidth: 0,
      scrollWidth: 0,
      clientHeight: 0,
      scrollHeight: 0,
      rectWidth: 180,
      rectHeight: 18,
    })
    expect(isElementTextOverflowing(inlineSpan)).toBe(false)

    const wrappedPath = document.createElement('div')
    wrappedPath.style.overflowX = 'visible'
    wrappedPath.style.overflowY = 'visible'
    mockElementMetrics(wrappedPath, { clientWidth: 360, scrollWidth: 360, clientHeight: 34, scrollHeight: 38 })
    expect(isElementTextOverflowing(wrappedPath)).toBe(false)
  })

  it('suppresses redundant title only when visible text equals title and nothing is clipped', () => {
    const pathEl = document.createElement('span')
    pathEl.textContent = '/media/Link/Show/Episode01.mkv'
    pathEl.style.overflowX = 'visible'
    pathEl.style.overflowY = 'visible'
    mockElementMetrics(pathEl, { clientWidth: 420, scrollWidth: 420, clientHeight: 36, scrollHeight: 36 })

    // 路径已完整显示且与 title 一致 -> 静默抑制
    expect(shouldSuppressRedundantTitleTooltip(pathEl, '/media/Link/Show/Episode01.mkv')).toBe(true)
    // 文案不同（如相对时间 -> 完整时间戳） -> 允许展示
    expect(shouldSuppressRedundantTitleTooltip(pathEl, '2026-12-06 07:35:12')).toBe(false)

    // 真实省略截断 -> 允许展示
    const truncatedEl = document.createElement('div')
    truncatedEl.textContent = 'Very Long Media Title S01E01'
    truncatedEl.style.overflowX = 'hidden'
    mockElementMetrics(truncatedEl, { clientWidth: 120, scrollWidth: 260 })
    expect(shouldSuppressRedundantTitleTooltip(truncatedEl, 'Very Long Media Title S01E01')).toBe(false)

    // 外层 flex 未截断但内层 span 省略截断 -> 允许展示
    const flexRow = document.createElement('div')
    const unmeasuredChild = document.createElement('i')
    const visibleChild = document.createElement('span')
    visibleChild.style.overflowX = 'visible'
    visibleChild.style.overflowY = 'visible'
    mockElementMetrics(visibleChild, { clientWidth: 16, scrollWidth: 16 })
    const innerSpan = document.createElement('span')
    innerSpan.textContent = '/very/long/library/path'
    innerSpan.style.overflowX = 'hidden'
    flexRow.append(unmeasuredChild, visibleChild, innerSpan)
    mockElementMetrics(flexRow, { clientWidth: 200, scrollWidth: 200 })
    mockElementMetrics(innerSpan, { clientWidth: 160, scrollWidth: 300 })
    expect(hasClippedDescendantOverflow(flexRow)).toBe(true)
    expect(shouldSuppressRedundantTitleTooltip(flexRow, '/very/long/library/path')).toBe(false)

    // 未溢出后代返回 false
    mockElementMetrics(innerSpan, { clientWidth: 160, scrollWidth: 160 })
    expect(hasClippedDescendantOverflow(flexRow)).toBe(false)
  })
})
