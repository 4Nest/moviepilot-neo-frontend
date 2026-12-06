import { defineComponent, h } from 'vue'
import { useDisplay } from 'vuetify'
import { VDialog as VuetifyDialog } from 'vuetify/components/VDialog'
import { nativeChromeActive } from '@/native/layout'

const DEFAULT_ROOT_FONT_SIZE = 16

/**
 * 判断传入的 fullscreen 属性是否已请求全屏展示。
 */
function isFullscreenRequested(value: unknown) {
  return value !== undefined && value !== null && value !== false
}

/**
 * 获取文档根字号，用于把 rem/em 宽度限制换算成像素。
 */
function getRootFontSize() {
  if (typeof window === 'undefined') return DEFAULT_ROOT_FONT_SIZE

  const rootFontSize = Number.parseFloat(window.getComputedStyle(document.documentElement).fontSize)
  return Number.isFinite(rootFontSize) ? rootFontSize : DEFAULT_ROOT_FONT_SIZE
}

/**
 * 将弹窗宽度限制换算成像素，无法可靠解析的复杂表达式返回空值。
 */
function parseDialogWidthLimit(value: unknown, viewportWidth: number) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value !== 'string') return undefined

  const trimmedValue = value.trim()
  if (!trimmedValue) return undefined

  const numericValue = Number(trimmedValue)
  if (Number.isFinite(numericValue)) return numericValue

  const lengthMatch = trimmedValue.match(/^(-?\d*\.?\d+)(px|rem|em|vw|%)$/i)
  if (!lengthMatch) return undefined

  const [, rawAmount, rawUnit] = lengthMatch
  const amount = Number(rawAmount)
  if (!Number.isFinite(amount)) return undefined

  const unit = rawUnit.toLowerCase()
  if (unit === 'px') return amount
  if (unit === 'rem' || unit === 'em') return amount * getRootFontSize()
  if (unit === 'vw') return (viewportWidth * amount) / 100
  if (unit === '%') return (viewportWidth * amount) / 100

  return undefined
}

/**
 * 判断弹窗是否声明了显式宽度约束（用于区分响应式业务弹窗与工作流编排等整屏画布）。
 */
function hasExplicitWidthConstraint(maxWidth: unknown, width: unknown) {
  return [maxWidth, width].some(
    value =>
      (typeof value === 'number' && Number.isFinite(value)) || (typeof value === 'string' && value.trim().length > 0),
  )
}

/**
 * 决策最终是否启用全屏模式：
 * - 无宽度约束的整屏画布弹窗（如工作流编排器）始终保持全屏；
 * - 有宽度约束的响应式弹窗仅在原生 App 壳层下启用全屏以交由系统 Sheet 接管，
 *   普通移动浏览器 / PWA 统一改为四周留白的浮动卡片。
 */
function resolveFullscreen(
  fullscreen: unknown,
  maxWidth: unknown,
  width: unknown,
  viewportWidth: number,
  allowResponsiveFullscreen: boolean,
) {
  if (!isFullscreenRequested(fullscreen)) return false

  if (!hasExplicitWidthConstraint(maxWidth, width)) return true

  if (!allowResponsiveFullscreen) return false

  const widthLimits = [maxWidth, width]
    .map(value => parseDialogWidthLimit(value, viewportWidth))
    .filter((value): value is number => value !== undefined)

  if (!widthLimits.length) return true

  return viewportWidth <= Math.min(...widthLimits)
}

export default defineComponent({
  name: 'AppDialog',
  inheritAttrs: false,
  /**
   * 渲染项目统一弹窗：普通移动网页以留白浮动卡片呈现，原生壳层与无宽度上限的整屏画布维持全屏。
   */
  setup(_, { attrs, slots }) {
    const display = useDisplay()

    return () => {
      const maxWidth = attrs.maxWidth ?? attrs['max-width']
      const resolvedFullscreen = resolveFullscreen(
        attrs.fullscreen,
        maxWidth,
        attrs.width,
        display.width.value,
        nativeChromeActive.value,
      )

      const nativeSheet = nativeChromeActive.value && window.MoviePilotNative?.sheetsVersion === 1
      return h(
        VuetifyDialog,
        {
          ...attrs,
          fullscreen: resolvedFullscreen,
          ...(nativeSheet ? { transition: false } : {}),
        },
        slots,
      )
    }
  },
})
