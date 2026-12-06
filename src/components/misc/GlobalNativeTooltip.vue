<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref } from 'vue'
import { shouldSuppressRedundantTitleTooltip } from '@/utils/overflowTooltip'

const props = withDefaults(
  defineProps<{
    /** 悬停触发延迟（毫秒），与全局 VTooltip 默认值保持一致。 */
    openDelay?: number
    /** 移出关闭延迟（毫秒），与全局 VTooltip 默认值保持一致。 */
    closeDelay?: number
  }>(),
  {
    openDelay: 420,
    closeDelay: 60,
  },
)

const TOOLTIP_ID = 'mp-global-native-tooltip'
const VIEWPORT_PADDING = 8
const TARGET_GAP = 8
const WIDE_TARGET_THRESHOLD = 320

const visible = ref(false)
const tooltipText = ref('')
const placement = ref<'top' | 'bottom'>('top')
const positionStyle = ref<Record<string, string>>({
  left: '0px',
  top: '0px',
})
const tooltipRef = ref<HTMLElement | null>(null)

let activeHost: HTMLElement | null = null
let savedTitle = ''
let triggerSource: 'pointer' | 'focus' = 'pointer'
let lastPointerX: number | null = null
let openTimer: number | null = null
let closeTimer: number | null = null
let titleObserver: MutationObserver | null = null
let describedByAdded = false

function clearOpenTimer() {
  if (openTimer !== null) {
    window.clearTimeout(openTimer)
    openTimer = null
  }
}

function clearCloseTimer() {
  if (closeTimer !== null) {
    window.clearTimeout(closeTimer)
    closeTimer = null
  }
}

function disconnectTitleObserver() {
  if (titleObserver) {
    titleObserver.disconnect()
    titleObserver = null
  }
}

function resolveElementFromTarget(target: EventTarget | null): HTMLElement | null {
  if (target instanceof HTMLElement) return target
  if (target instanceof Element) return target.closest<HTMLElement>('*')
  if (target instanceof Node) return target.parentElement
  return null
}

/** 判断目标是否已经由 Vuetify `VTooltip` 接管，避免同时出现双层提示气泡。 */
function isManagedByVuetifyTooltip(host: HTMLElement): boolean {
  const describedBy = host.getAttribute('aria-describedby')
  if (describedBy && /\bv-tooltip-\d+\b/.test(describedBy)) {
    return true
  }
  return false
}

/** 向上查找最近的原生 `title` 宿主或当前正被接管的宿主元素。 */
function findTooltipHost(start: HTMLElement | null): HTMLElement | null {
  let node: HTMLElement | null = start
  while (node && node !== document.documentElement) {
    if (node.dataset?.mpNativeTooltip === 'off') return null
    if (node === activeHost) return activeHost

    const rawTitle = node.getAttribute('title')
    if (rawTitle && rawTitle.trim().length > 0) {
      return node
    }
    // 命中内层 Vuetify VTooltip 触发器时停止继续向上查找，避免外层容器的 title 与之重叠弹出
    if (isManagedByVuetifyTooltip(node)) {
      return null
    }
    node = node.parentElement
  }
  return null
}

function removeDescribedByFromHost(host: HTMLElement) {
  if (!describedByAdded) return
  describedByAdded = false
  if (host.getAttribute('aria-describedby') === TOOLTIP_ID) {
    host.removeAttribute('aria-describedby')
  }
}

function restoreActiveHostTitle() {
  disconnectTitleObserver()
  if (!activeHost) return

  const host = activeHost
  const titleToRestore = savedTitle
  activeHost = null
  savedTitle = ''

  removeDescribedByFromHost(host)

  if (host.isConnected && titleToRestore && !host.hasAttribute('title')) {
    host.setAttribute('title', titleToRestore)
  }
}

function hideTooltip(immediate = false) {
  clearOpenTimer()
  clearCloseTimer()

  if (immediate || props.closeDelay <= 0) {
    visible.value = false
    restoreActiveHostTitle()
    return
  }

  restoreActiveHostTitle()
  closeTimer = window.setTimeout(() => {
    closeTimer = null
    if (!activeHost) {
      visible.value = false
    }
  }, props.closeDelay)
}

function updateTooltipPosition() {
  if (!activeHost || !activeHost.isConnected || !tooltipRef.value) return

  const targetRect = activeHost.getBoundingClientRect()
  const tipRect = tooltipRef.value.getBoundingClientRect()
  const viewportWidth = window.innerWidth || document.documentElement.clientWidth
  const viewportHeight = window.innerHeight || document.documentElement.clientHeight

  // 超宽整行目标（如设置项整行）跟随鼠标 X，其余元素居中对齐目标中点
  let anchorCenterX = targetRect.left + targetRect.width / 2
  if (triggerSource === 'pointer' && lastPointerX !== null && targetRect.width > WIDE_TARGET_THRESHOLD) {
    const minAnchor = targetRect.left + Math.min(24, targetRect.width / 2)
    const maxAnchor = targetRect.right - Math.min(24, targetRect.width / 2)
    anchorCenterX = Math.min(Math.max(lastPointerX, minAnchor), maxAnchor)
  }

  const maxLeft = Math.max(VIEWPORT_PADDING, viewportWidth - tipRect.width - VIEWPORT_PADDING)
  const clampedLeft = Math.min(Math.max(anchorCenterX - tipRect.width / 2, VIEWPORT_PADDING), maxLeft)

  const topAbove = targetRect.top - tipRect.height - TARGET_GAP
  const topBelow = targetRect.bottom + TARGET_GAP
  let resolvedPlacement: 'top' | 'bottom' = 'top'
  let resolvedTop = topAbove

  if (topAbove < VIEWPORT_PADDING && topBelow + tipRect.height <= viewportHeight - VIEWPORT_PADDING) {
    resolvedPlacement = 'bottom'
    resolvedTop = topBelow
  } else if (topAbove < VIEWPORT_PADDING) {
    const spaceAbove = targetRect.top - VIEWPORT_PADDING
    const spaceBelow = viewportHeight - targetRect.bottom - VIEWPORT_PADDING
    if (spaceBelow >= spaceAbove) {
      resolvedPlacement = 'bottom'
      resolvedTop = topBelow
    }
  }

  const maxTop = Math.max(VIEWPORT_PADDING, viewportHeight - tipRect.height - VIEWPORT_PADDING)
  const clampedTop = Math.min(Math.max(resolvedTop, VIEWPORT_PADDING), maxTop)

  placement.value = resolvedPlacement
  positionStyle.value = {
    left: `${Math.round(clampedLeft)}px`,
    top: `${Math.round(clampedTop)}px`,
  }
}

async function revealTooltipForActiveHost() {
  if (!activeHost || !activeHost.isConnected) {
    hideTooltip(true)
    return
  }

  if (isManagedByVuetifyTooltip(activeHost) || shouldSuppressRedundantTitleTooltip(activeHost, savedTitle)) {
    visible.value = false
    return
  }

  tooltipText.value = savedTitle
  visible.value = true

  if (!activeHost.hasAttribute('aria-describedby')) {
    activeHost.setAttribute('aria-describedby', TOOLTIP_ID)
    describedByAdded = true
  }

  await nextTick()
  updateTooltipPosition()
}

function scheduleOpenForActiveHost() {
  clearOpenTimer()
  if (!activeHost || !savedTitle) return

  if (isManagedByVuetifyTooltip(activeHost) || shouldSuppressRedundantTitleTooltip(activeHost, savedTitle)) {
    visible.value = false
    return
  }

  if (props.openDelay <= 0) {
    void revealTooltipForActiveHost()
    return
  }

  openTimer = window.setTimeout(() => {
    openTimer = null
    void revealTooltipForActiveHost()
  }, props.openDelay)
}

function attachTitleObserver(host: HTMLElement) {
  disconnectTitleObserver()
  if (typeof MutationObserver === 'undefined') return

  titleObserver = new MutationObserver(() => {
    if (host !== activeHost) return
    const nextRawTitle = host.getAttribute('title')
    if (nextRawTitle === null) return

    // 悬停期间若业务代码响应式更新了 `:title`，立即接管新文案并继续屏蔽原生气泡
    host.removeAttribute('title')
    savedTitle = nextRawTitle.trim()

    if (!savedTitle || isManagedByVuetifyTooltip(host) || shouldSuppressRedundantTitleTooltip(host, savedTitle)) {
      clearOpenTimer()
      visible.value = false
      removeDescribedByFromHost(host)
      return
    }

    if (visible.value) {
      tooltipText.value = savedTitle
      void nextTick().then(updateTooltipPosition)
    } else if (openTimer === null) {
      scheduleOpenForActiveHost()
    }
  })

  titleObserver.observe(host, {
    attributes: true,
    attributeFilter: ['title'],
  })
}

function activateHost(host: HTMLElement, source: 'pointer' | 'focus') {
  clearCloseTimer()
  if (host === activeHost) return

  restoreActiveHostTitle()
  clearOpenTimer()
  visible.value = false

  const rawTitle = host.getAttribute('title')?.trim() ?? ''
  if (!rawTitle) return

  activeHost = host
  savedTitle = rawTitle
  triggerSource = source

  // 立即剥离原生 title 属性，阻止浏览器默认黑框弹出；移出时原样恢复
  host.removeAttribute('title')
  attachTitleObserver(host)
  scheduleOpenForActiveHost()
}

function handlePointerOver(event: PointerEvent) {
  if (event.pointerType === 'touch') return
  lastPointerX = event.clientX

  const host = findTooltipHost(resolveElementFromTarget(event.target))
  if (!host) {
    if (activeHost) hideTooltip(false)
    return
  }

  activateHost(host, 'pointer')
}

function handlePointerMove(event: PointerEvent) {
  if (event.pointerType === 'touch') return
  lastPointerX = event.clientX
}

function handlePointerOut(event: PointerEvent) {
  if (event.pointerType === 'touch' || !activeHost) return

  const related = resolveElementFromTarget(event.relatedTarget)
  if (related && activeHost.contains(related)) return

  hideTooltip(false)
}

function handleFocusIn(event: FocusEvent) {
  const el = resolveElementFromTarget(event.target)
  if (!el) return

  // 仅键盘聚焦可见时触发，避免鼠标点击按钮后留下常驻 Tooltip
  try {
    if (!el.matches(':focus-visible')) return
  } catch {
    return
  }

  const host = findTooltipHost(el)
  if (!host) return
  activateHost(host, 'focus')
}

function handleFocusOut(event: FocusEvent) {
  if (!activeHost) return
  const related = resolveElementFromTarget(event.relatedTarget)
  if (related && activeHost.contains(related)) return
  hideTooltip(true)
}

function handlePointerDown() {
  if (activeHost || visible.value) hideTooltip(true)
}

function handleScrollOrWheel() {
  if (activeHost || visible.value) hideTooltip(true)
}

function handleKeyDown(event: KeyboardEvent) {
  if (event.key === 'Escape' && (activeHost || visible.value)) {
    hideTooltip(true)
  }
}

function handleWindowBlurOrResize() {
  if (activeHost || visible.value) hideTooltip(true)
}

onMounted(() => {
  document.addEventListener('pointerover', handlePointerOver, true)
  document.addEventListener('pointermove', handlePointerMove, { capture: true, passive: true })
  document.addEventListener('pointerout', handlePointerOut, true)
  document.addEventListener('pointerdown', handlePointerDown, true)
  document.addEventListener('focusin', handleFocusIn, true)
  document.addEventListener('focusout', handleFocusOut, true)
  document.addEventListener('scroll', handleScrollOrWheel, { capture: true, passive: true })
  document.addEventListener('wheel', handleScrollOrWheel, { capture: true, passive: true })
  document.addEventListener('keydown', handleKeyDown, true)
  window.addEventListener('blur', handleWindowBlurOrResize)
  window.addEventListener('resize', handleWindowBlurOrResize)
})

onUnmounted(() => {
  document.removeEventListener('pointerover', handlePointerOver, true)
  document.removeEventListener('pointermove', handlePointerMove, true)
  document.removeEventListener('pointerout', handlePointerOut, true)
  document.removeEventListener('pointerdown', handlePointerDown, true)
  document.removeEventListener('focusin', handleFocusIn, true)
  document.removeEventListener('focusout', handleFocusOut, true)
  document.removeEventListener('scroll', handleScrollOrWheel, true)
  document.removeEventListener('wheel', handleScrollOrWheel, true)
  document.removeEventListener('keydown', handleKeyDown, true)
  window.removeEventListener('blur', handleWindowBlurOrResize)
  window.removeEventListener('resize', handleWindowBlurOrResize)
  hideTooltip(true)
})
</script>

<template>
  <Teleport to="body">
    <Transition name="mp-popover-transition">
      <div
        v-if="visible && tooltipText"
        :id="TOOLTIP_ID"
        ref="tooltipRef"
        role="tooltip"
        class="mp-global-native-tooltip"
        :class="`mp-global-native-tooltip--${placement}`"
        :style="positionStyle"
      >
        {{ tooltipText }}
      </div>
    </Transition>
  </Teleport>
</template>

<style lang="scss">
// 与 Vuetify VTooltip 视觉规范保持完全一致，确保全站原生 title 提示与组件 Tooltip 统一。
.mp-global-native-tooltip {
  position: fixed;
  z-index: 3200;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 6px;
  background: #1c1f29;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.34);
  color: #f4f6fb;
  font-size: 0.8125rem;
  font-weight: 400;
  line-height: 1.45;
  max-inline-size: min(480px, calc(100vw - 24px));
  overflow-wrap: anywhere;
  padding-block: 6px;
  padding-inline: 12px;
  pointer-events: none;
  white-space: pre-wrap;
  word-break: break-word;

  &--top {
    transform-origin: bottom center;
  }

  &--bottom {
    transform-origin: top center;
  }
}
</style>
