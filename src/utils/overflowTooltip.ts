export interface OverflowTooltipActivatorOptions {
  /** 指定实际承担省略截断的子元素选择器（如图标+文本行中的文本 span）。 */
  targetSelector?: string
  /** 像素误差容忍阈值，默认 1px 以规避高 DPI 亚像素抖动。 */
  tolerancePx?: number
}

const MAX_DESCENDANT_INSPECT_COUNT = 12

/** 折叠空白并去除首尾空格，用于对比 Tooltip 提示文案与元素可见文本是否等价。 */
export function normalizeTooltipText(value?: string | null): string {
  return (value ?? '').replace(/\s+/g, ' ').trim()
}

/** 判断指定元素在当前样式下是否具备横向或纵向裁剪能力（真实浏览器未设 overflow 时默认 visible，不产生裁剪）。 */
function resolveElementClipAxes(target: HTMLElement): { canClipX: boolean; canClipY: boolean } {
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') {
    return { canClipX: true, canClipY: true }
  }

  const style = window.getComputedStyle(target)
  const overflowX = style.overflowX
  const overflowY = style.overflowY
  const lineClamp = style.getPropertyValue('-webkit-line-clamp')?.trim() || ''
  const hasLineClamp = lineClamp !== '' && lineClamp !== 'none' && lineClamp !== '0'

  // jsdom 默认未设置样式时 overflowX/Y 为空字符串，保留兼容；真实浏览器默认显式返回 'visible'。
  return {
    canClipX: overflowX !== 'visible',
    canClipY: overflowY !== 'visible' || hasLineClamp,
  }
}

/**
 * 判断元素的文本内容是否因单行省略或 line-clamp 发生真实截断。
 *
 * - 在真实浏览器中完成排版后返回精确布尔值（含纯 `display: inline` 元素的识别）；
 * - 在无布局引擎的测试环境（如 jsdom，client 尺寸与 bounding rect 均为 0）返回 `undefined`，
 *   由上层按需放行，避免误伤无样式测量的单元测试。
 */
export function isElementTextOverflowing(
  element: HTMLElement | null | undefined,
  options: OverflowTooltipActivatorOptions = {},
): boolean | undefined {
  if (!element) return false
  const target = options.targetSelector
    ? (element.querySelector<HTMLElement>(options.targetSelector) ?? element)
    : element

  if (target.clientWidth === 0 && target.clientHeight === 0) {
    const rect = typeof target.getBoundingClientRect === 'function' ? target.getBoundingClientRect() : null
    // 真实浏览器中纯 inline 元素 clientWidth/Height 为 0 但拥有非零渲染矩形，自身无法裁剪文本
    if (rect && (rect.width > 0 || rect.height > 0)) {
      return false
    }
    return undefined
  }

  const tolerance = options.tolerancePx ?? 1
  const { canClipX, canClipY } = resolveElementClipAxes(target)
  const horizontalOverflow = canClipX && target.clientWidth > 0 && target.scrollWidth - target.clientWidth > tolerance
  const verticalOverflow = canClipY && target.clientHeight > 0 && target.scrollHeight - target.clientHeight > tolerance

  return horizontalOverflow || verticalOverflow
}

/**
 * 检查容器浅层后代是否存在真实的省略截断（适配外层 flex 容器挂 title、内层 span 做 ellipsis 的结构）。
 */
export function hasClippedDescendantOverflow(element: HTMLElement | null | undefined, tolerancePx = 1): boolean {
  if (!element) return false
  const descendants = element.querySelectorAll<HTMLElement>('*')
  const limit = Math.min(descendants.length, MAX_DESCENDANT_INSPECT_COUNT)

  for (let idx = 0; idx < limit; idx += 1) {
    const child = descendants[idx]
    if (child.clientWidth === 0 && child.clientHeight === 0) continue

    const { canClipX, canClipY } = resolveElementClipAxes(child)
    if (!canClipX && !canClipY) continue

    const horizontalOverflow = canClipX && child.clientWidth > 0 && child.scrollWidth - child.clientWidth > tolerancePx
    const verticalOverflow = canClipY && child.clientHeight > 0 && child.scrollHeight - child.clientHeight > tolerancePx
    if (horizontalOverflow || verticalOverflow) return true
  }

  return false
}

/**
 * 判断原生 `title` 提示是否属于冗余展示：当 `title` 与元素自身可见文本一致且内容并未被截断时返回 `true`。
 */
export function shouldSuppressRedundantTitleTooltip(
  element: HTMLElement | null | undefined,
  titleText: string,
  tolerancePx = 1,
): boolean {
  if (!element) return true
  const normalizedTitle = normalizeTooltipText(titleText)
  if (!normalizedTitle) return true

  const normalizedContent = normalizeTooltipText(element.textContent)
  if (!normalizedContent || normalizedTitle !== normalizedContent) {
    return false
  }

  const overflowing = isElementTextOverflowing(element, { tolerancePx })
  if (overflowing !== false) {
    return false
  }

  return !hasClippedDescendantOverflow(element, tolerancePx)
}

/**
 * 包装 Vuetify `VTooltip` 的 activator props：仅当元素文本确实被截断溢出时才将
 * `mouseenter` / `focus` 事件转发给 Tooltip，完整显示的文本悬停不弹多余提示气泡。
 */
export function bindOverflowTooltipActivator(
  activatorProps: Record<string, unknown>,
  options: OverflowTooltipActivatorOptions = {},
): Record<string, unknown> {
  const originalMouseenter = activatorProps.onMouseenter as ((event: MouseEvent) => void) | undefined
  const originalFocus = activatorProps.onFocus as ((event: FocusEvent) => void) | undefined

  const shouldShow = (event: Event): boolean => {
    const overflowing = isElementTextOverflowing(event.currentTarget as HTMLElement | null, options)
    return overflowing !== false
  }

  return {
    ...activatorProps,
    ...(originalMouseenter
      ? {
          onMouseenter: (event: MouseEvent) => {
            if (!shouldShow(event)) return
            originalMouseenter(event)
          },
        }
      : {}),
    ...(originalFocus
      ? {
          onFocus: (event: FocusEvent) => {
            if (!shouldShow(event)) return
            originalFocus(event)
          },
        }
      : {}),
  }
}
