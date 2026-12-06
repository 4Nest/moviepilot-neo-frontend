import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import GlobalNativeTooltip from '@/components/misc/GlobalNativeTooltip.vue'

function mockBox(
  el: HTMLElement,
  metrics: {
    clientWidth: number
    scrollWidth: number
    clientHeight?: number
    scrollHeight?: number
    top?: number
    left?: number
    width?: number
    height?: number
  },
) {
  const width = metrics.width ?? metrics.clientWidth
  const height = metrics.height ?? metrics.clientHeight ?? 20
  const top = metrics.top ?? 120
  const left = metrics.left ?? 160

  Object.defineProperty(el, 'clientWidth', { configurable: true, value: metrics.clientWidth })
  Object.defineProperty(el, 'scrollWidth', { configurable: true, value: metrics.scrollWidth })
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: metrics.clientHeight ?? 20 })
  Object.defineProperty(el, 'scrollHeight', { configurable: true, value: metrics.scrollHeight ?? 20 })
  el.getBoundingClientRect = () =>
    ({
      top,
      left,
      right: left + width,
      bottom: top + height,
      width,
      height,
      x: left,
      y: top,
      toJSON: () => ({}),
    }) as DOMRect
}

function dispatchPointer(
  target: Element,
  type: 'pointerover' | 'pointermove' | 'pointerout' | 'pointerdown',
  init: { clientX?: number; pointerType?: string; relatedTarget?: EventTarget | null } = {},
) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX ?? 180,
    relatedTarget: init.relatedTarget ?? null,
  })
  Object.defineProperty(event, 'pointerType', {
    configurable: true,
    value: init.pointerType ?? 'mouse',
  })
  target.dispatchEvent(event)
}

describe('GlobalNativeTooltip', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it('intercepts native title immediately, shows themed tooltip after openDelay, and restores title on leave', async () => {
    const wrapper = mount(GlobalNativeTooltip)
    const button = document.createElement('button')
    const icon = document.createElement('span')
    icon.textContent = '今天 07:35'
    button.appendChild(icon)
    button.setAttribute('title', '2026-12-06 07:35:12')
    mockBox(button, { clientWidth: 80, scrollWidth: 80 })
    document.body.appendChild(button)

    dispatchPointer(button, 'pointerover')

    // 悬停瞬间立即移除原生 title，杜绝浏览器默认黑框，同时在 420ms 之前不秒弹
    expect(button.hasAttribute('title')).toBe(false)
    expect(document.querySelector('.mp-global-native-tooltip')).toBeNull()

    // 在同一宿主内移动到子元素时保持活跃不重置
    dispatchPointer(button, 'pointerout', { relatedTarget: icon })
    dispatchPointer(icon, 'pointerover')
    dispatchPointer(icon, 'pointermove', { clientX: 190 })

    await vi.advanceTimersByTimeAsync(419)
    await nextTick()
    expect(document.querySelector('.mp-global-native-tooltip')).toBeNull()

    await vi.advanceTimersByTimeAsync(1)
    await nextTick()

    const tooltip = document.querySelector('.mp-global-native-tooltip')
    expect(tooltip).not.toBeNull()
    expect(tooltip?.textContent?.trim()).toBe('2026-12-06 07:35:12')
    expect(button.getAttribute('aria-describedby')).toBe('mp-global-native-tooltip')

    dispatchPointer(button, 'pointerout', { relatedTarget: document.body })
    // 移出后立即还原原生 title，保证业务 DOM 与无障碍语义无损
    expect(button.getAttribute('title')).toBe('2026-12-06 07:35:12')
    expect(button.hasAttribute('aria-describedby')).toBe(false)

    await vi.advanceTimersByTimeAsync(60)
    await nextTick()
    expect(document.querySelector('.mp-global-native-tooltip')).toBeNull()

    wrapper.unmount()
  })

  it('suppresses tooltip when text is fully visible and matches title, but opens when truncated', async () => {
    const wrapper = mount(GlobalNativeTooltip)

    // 1. 完整折行展示的路径（与历史记录页面一致）：既屏蔽原生黑框，又不弹组件浮层
    const fullPath = document.createElement('span')
    fullPath.textContent = '/Users/nest/Downloads/Link/Show/Episode01.mkv'
    fullPath.setAttribute('title', '/Users/nest/Downloads/Link/Show/Episode01.mkv')
    fullPath.style.overflowX = 'visible'
    fullPath.style.overflowY = 'visible'
    mockBox(fullPath, { clientWidth: 460, scrollWidth: 460, clientHeight: 36, scrollHeight: 36 })
    document.body.appendChild(fullPath)

    dispatchPointer(fullPath, 'pointerover')
    expect(fullPath.hasAttribute('title')).toBe(false)

    await vi.advanceTimersByTimeAsync(600)
    await nextTick()
    expect(document.querySelector('.mp-global-native-tooltip')).toBeNull()

    dispatchPointer(fullPath, 'pointerout', { relatedTarget: document.body })
    expect(fullPath.getAttribute('title')).toBe('/Users/nest/Downloads/Link/Show/Episode01.mkv')

    // 2. 真实截断省略的标题：延迟后正常弹出组件浮层
    const truncatedTitle = document.createElement('div')
    truncatedTitle.textContent = 'Very Long Media Title S01E15 2160p WEB-DL'
    truncatedTitle.setAttribute('title', 'Very Long Media Title S01E15 2160p WEB-DL')
    truncatedTitle.style.overflowX = 'hidden'
    mockBox(truncatedTitle, { clientWidth: 140, scrollWidth: 320 })
    document.body.appendChild(truncatedTitle)

    dispatchPointer(truncatedTitle, 'pointerover')
    await vi.advanceTimersByTimeAsync(420)
    await nextTick()

    const tooltip = document.querySelector('.mp-global-native-tooltip')
    expect(tooltip?.textContent?.trim()).toBe('Very Long Media Title S01E15 2160p WEB-DL')

    wrapper.unmount()
  })

  it('defers to Vuetify VTooltip without rendering duplicate tooltip and respects opt-out attribute', async () => {
    const wrapper = mount(GlobalNativeTooltip)

    const outer = document.createElement('div')
    outer.setAttribute('title', '外层说明')
    mockBox(outer, { clientWidth: 300, scrollWidth: 300 })

    const vuetifyBtn = document.createElement('button')
    vuetifyBtn.setAttribute('aria-describedby', 'v-tooltip-42')
    vuetifyBtn.setAttribute('title', '重复原生提示')
    mockBox(vuetifyBtn, { clientWidth: 32, scrollWidth: 32 })

    const vuetifyOnlyBtn = document.createElement('button')
    vuetifyOnlyBtn.setAttribute('aria-describedby', 'v-tooltip-43')
    const optOutBtn = document.createElement('button')
    optOutBtn.dataset.mpNativeTooltip = 'off'
    optOutBtn.setAttribute('title', '显式禁用')

    const icon = document.createElement('span')
    vuetifyBtn.appendChild(icon)
    outer.append(vuetifyBtn, vuetifyOnlyBtn, optOutBtn)
    document.body.appendChild(outer)

    // 1. 悬停已有 VTooltip 且误挂原生 title 的按钮：剥离原生 title 防止双气泡，不重复渲染全局浮层
    dispatchPointer(icon, 'pointerover')
    expect(vuetifyBtn.hasAttribute('title')).toBe(false)
    await vi.advanceTimersByTimeAsync(500)
    await nextTick()
    expect(document.querySelector('.mp-global-native-tooltip')).toBeNull()

    // 2. 悬停仅有 VTooltip 的子按钮：停止冒泡到外层 outer，不会误弹外层说明
    dispatchPointer(vuetifyOnlyBtn, 'pointerover')
    expect(vuetifyBtn.getAttribute('title')).toBe('重复原生提示')
    await vi.advanceTimersByTimeAsync(500)
    await nextTick()
    expect(document.querySelector('.mp-global-native-tooltip')).toBeNull()

    // 3. 显式标记 data-mp-native-tooltip="off" 的元素不接管
    dispatchPointer(optOutBtn, 'pointerover')
    expect(optOutBtn.getAttribute('title')).toBe('显式禁用')

    wrapper.unmount()
  })

  it('syncs reactive title updates while hovering and closes on Escape, pointerdown, scroll, resize, or detach', async () => {
    const wrapper = mount(GlobalNativeTooltip)
    const btn = document.createElement('button')
    btn.setAttribute('title', '复制路径')
    mockBox(btn, { clientWidth: 28, scrollWidth: 28 })
    document.body.appendChild(btn)

    // 触摸设备不触发 hover tooltip
    dispatchPointer(btn, 'pointerover', { pointerType: 'touch' })
    expect(btn.getAttribute('title')).toBe('复制路径')
    await vi.advanceTimersByTimeAsync(500)
    expect(document.querySelector('.mp-global-native-tooltip')).toBeNull()

    // 鼠标悬停并展示
    dispatchPointer(btn, 'pointerover', { pointerType: 'mouse' })
    await vi.advanceTimersByTimeAsync(420)
    await nextTick()
    expect(document.querySelector('.mp-global-native-tooltip')?.textContent?.trim()).toBe('复制路径')

    // 悬停期间业务响应式修改 title -> 浮层同步更新，且原生 title 继续屏蔽
    btn.setAttribute('title', '已复制')
    await Promise.resolve()
    await nextTick()
    expect(btn.hasAttribute('title')).toBe(false)
    expect(document.querySelector('.mp-global-native-tooltip')?.textContent?.trim()).toBe('已复制')

    // 悬停期间清空 title -> 自动隐藏浮层，随后又写入新 title -> 重新调度展示
    btn.setAttribute('title', '')
    await Promise.resolve()
    await nextTick()
    expect(document.querySelector('.mp-global-native-tooltip')).toBeNull()

    btn.setAttribute('title', '再次复制')
    await Promise.resolve()
    await vi.advanceTimersByTimeAsync(420)
    await nextTick()
    expect(document.querySelector('.mp-global-native-tooltip')?.textContent?.trim()).toBe('再次复制')

    // 按 Escape 立即隐藏并还原最新 title
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()
    expect(document.querySelector('.mp-global-native-tooltip')).toBeNull()
    expect(btn.getAttribute('title')).toBe('再次复制')

    // pointerdown / scroll / window resize 立即隐藏
    dispatchPointer(btn, 'pointerover')
    await vi.advanceTimersByTimeAsync(420)
    await nextTick()
    expect(document.querySelector('.mp-global-native-tooltip')).not.toBeNull()
    dispatchPointer(btn, 'pointerdown')
    await nextTick()
    expect(document.querySelector('.mp-global-native-tooltip')).toBeNull()

    dispatchPointer(btn, 'pointerover')
    await vi.advanceTimersByTimeAsync(420)
    await nextTick()
    document.dispatchEvent(new Event('scroll', { bubbles: true }))
    await nextTick()
    expect(document.querySelector('.mp-global-native-tooltip')).toBeNull()

    dispatchPointer(btn, 'pointerover')
    await vi.advanceTimersByTimeAsync(420)
    await nextTick()
    window.dispatchEvent(new Event('resize'))
    await nextTick()
    expect(document.querySelector('.mp-global-native-tooltip')).toBeNull()

    // 悬停等待期间宿主移出 DOM 时安全取消
    dispatchPointer(btn, 'pointerover')
    btn.remove()
    await vi.advanceTimersByTimeAsync(420)
    await nextTick()
    expect(document.querySelector('.mp-global-native-tooltip')).toBeNull()

    wrapper.unmount()
  })

  it('supports keyboard focus-visible, zero-delay mode, wide-target pointer anchor, and bottom flip', async () => {
    const wrapper = mount(GlobalNativeTooltip, {
      props: { openDelay: 0, closeDelay: 0 },
    })

    // 贴近视口顶部的超宽目标（触发向下翻转与跟随指针 X）
    const wideRow = document.createElement('div')
    wideRow.setAttribute('title', '系统设置详细说明')
    mockBox(wideRow, { clientWidth: 520, scrollWidth: 520, top: 2, left: 20, width: 520, height: 32 })
    document.body.appendChild(wideRow)

    dispatchPointer(wideRow, 'pointerover', { clientX: 220 })
    await nextTick()
    await nextTick()

    const tip = document.querySelector<HTMLElement>('.mp-global-native-tooltip')
    expect(tip).not.toBeNull()
    expect(tip?.className).toContain('mp-global-native-tooltip--bottom')

    dispatchPointer(wideRow, 'pointerout', { relatedTarget: document.body })
    await nextTick()
    expect(document.querySelector('.mp-global-native-tooltip')).toBeNull()

    // 键盘 focus-visible 触发与 focusout 隐藏
    const focusBtn = document.createElement('button')
    focusBtn.setAttribute('title', '键盘提示')
    mockBox(focusBtn, { clientWidth: 40, scrollWidth: 40, top: 200, left: 100 })
    const matchesSpy = vi.spyOn(focusBtn, 'matches').mockReturnValue(true)
    document.body.appendChild(focusBtn)

    focusBtn.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    await nextTick()
    await nextTick()
    expect(document.querySelector('.mp-global-native-tooltip')?.textContent?.trim()).toBe('键盘提示')

    focusBtn.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: document.body }))
    await nextTick()
    expect(document.querySelector('.mp-global-native-tooltip')).toBeNull()

    // 非 focus-visible 不弹出
    matchesSpy.mockReturnValue(false)
    focusBtn.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    await nextTick()
    expect(document.querySelector('.mp-global-native-tooltip')).toBeNull()

    wrapper.unmount()
  })
})
