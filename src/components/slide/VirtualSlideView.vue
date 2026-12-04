<script lang="ts" setup>
import SlideViewTitle from '@/components/slide/SlideViewTitle.vue'
import { useI18n } from '@/composables/useChineseText'
import { calculatePosterCardWidth } from '@/utils/posterCardLayout'
import { useDisplay } from 'vuetify'

const { t } = useI18n()

const props = withDefaults(
  defineProps<{
    items: any[]
    /** 显式指定像素宽度；优先于自动分列与默认的 9rem 海报宽度。 */
    itemWidth?: number
    /** 自动分列允许的最小条目宽度（CSS 像素）；传入后按可用宽度与网格列表保持同宽。 */
    minItemWidth?: number
    itemGap?: number
    overscanItems?: number
    getItemKey?: (item: any, index: number) => string | number
    loading?: boolean
  }>(),
  {
    itemWidth: undefined,
    minItemWidth: undefined,
    itemGap: 16,
    overscanItems: 4,
    getItemKey: undefined,
    loading: false,
  },
)

const display = useDisplay()
const isTouch = computed(() => display.mobile.value)
const injectedProps: any = inject('rankingPropsKey', { linkurl: '', title: '' })

const slideContentRef = ref<HTMLElement | null>(null)
const disabled = ref(0)
const slideScrollLeft = ref(0)
const isScrolling = ref(false)
const startIndex = ref(0)
const endIndex = ref(0)
const rootFontSize = ref(16)
const contentViewportWidth = ref(0)

let resizeObserver: ResizeObserver | null = null
let scrollTimeout: ReturnType<typeof setTimeout> | null = null

const scrollTimeoutDuration = 1500

/**
 * 读取滚动容器的左右内边距，确保轨道可用宽度与网格内容区对齐。
 */
function getHorizontalPadding(element: HTMLElement) {
  if (typeof window === 'undefined') {
    return 0
  }

  const style = window.getComputedStyle(element)
  const paddingLeft = Number.parseFloat(style.paddingLeft) || 0
  const paddingRight = Number.parseFloat(style.paddingRight) || 0

  return paddingLeft + paddingRight
}

/**
 * 计算滚动容器扣除左右内边距后的真实内容视口宽度。
 */
function getContentViewportWidth(element: HTMLElement | null) {
  if (!element || element.clientWidth <= 0) {
    return 0
  }

  return Math.max(0, element.clientWidth - getHorizontalPadding(element))
}

/**
 * 在首帧尚未测得容器宽度时，基于视口宽度提供稳定的回退内容宽度。
 */
function getFallbackContentViewportWidth() {
  const minFallback = props.minItemWidth ?? rootFontSize.value * 9

  if (typeof window === 'undefined') {
    return minFallback
  }

  const viewportWidth = document.documentElement.clientWidth || window.innerWidth || 0

  return Math.max(viewportWidth - 16, minFallback)
}

const resolvedItemWidth = computed(() => {
  if (props.itemWidth !== undefined) {
    return props.itemWidth
  }

  if (props.minItemWidth !== undefined) {
    const availableWidth = contentViewportWidth.value || getFallbackContentViewportWidth()
    return calculatePosterCardWidth(availableWidth, props.minItemWidth, props.itemGap)
  }

  return rootFontSize.value * 9
})
const itemStep = computed(() => resolvedItemWidth.value + props.itemGap)
const visibleItems = computed(() => props.items.slice(startIndex.value, endIndex.value))

const leadingSpaceWidth = computed(() => startIndex.value * itemStep.value)

const visibleItemsWidth = computed(() => {
  if (!visibleItems.value.length) {
    return 0
  }

  return (
    visibleItems.value.length * resolvedItemWidth.value + Math.max(visibleItems.value.length - 1, 0) * props.itemGap
  )
})

const totalContentWidth = computed(() => {
  if (!props.items.length) {
    return 0
  }

  return props.items.length * resolvedItemWidth.value + Math.max(props.items.length - 1, 0) * props.itemGap
})

const trailingSpaceWidth = computed(() => {
  return Math.max(totalContentWidth.value - leadingSpaceWidth.value - visibleItemsWidth.value, 0)
})

/**
 * 获取容器宽度不可用时的兜底视口宽度。
 */
function getFallbackViewportWidth() {
  if (typeof window === 'undefined') {
    return itemStep.value * Math.max(props.overscanItems, 1)
  }

  // keep-alive 激活的首帧偶尔测不到容器宽度，先按视口宽度渲染一屏，避免右侧短暂空白。
  return Math.max(window.innerWidth, itemStep.value * Math.max(props.overscanItems, 1))
}

/**
 * 解析虚拟列表项的稳定 key。
 */
function resolveItemKey(item: any, index: number) {
  if (props.getItemKey) {
    return props.getItemKey(item, startIndex.value + index)
  }

  return startIndex.value + index
}

/**
 * 重置滚动状态指示计时器。
 */
function resetScrollIndicatorTimer() {
  isScrolling.value = true
  if (scrollTimeout) {
    clearTimeout(scrollTimeout)
  }

  scrollTimeout = setTimeout(() => {
    isScrolling.value = false
  }, scrollTimeoutDuration)
}

/**
 * 根据当前滚动位置更新虚拟渲染范围。
 */
function updateVisibleRange() {
  const element = slideContentRef.value
  if (!element) {
    startIndex.value = 0
    endIndex.value = 0
    return
  }

  const viewportWidth = contentViewportWidth.value || element.clientWidth || getFallbackViewportWidth()
  if (!viewportWidth || !props.items.length) {
    startIndex.value = 0
    endIndex.value = Math.min(props.items.length, props.overscanItems)
    return
  }

  const firstVisible = Math.max(0, Math.floor(element.scrollLeft / itemStep.value) - props.overscanItems)
  const lastVisible = Math.min(
    props.items.length,
    Math.ceil((element.scrollLeft + viewportWidth) / itemStep.value) + props.overscanItems,
  )

  startIndex.value = firstVisible
  endIndex.value = Math.max(firstVisible + 1, lastVisible)
}

/**
 * 同步左右导航按钮的可用状态。
 */
function updateDisabledState() {
  const element = slideContentRef.value
  if (!element) return

  slideScrollLeft.value = element.scrollLeft
  const usableWidth = contentViewportWidth.value || element.clientWidth

  if (!props.items.length || totalContentWidth.value <= usableWidth + 0.5) {
    disabled.value = 3
  } else if (element.scrollLeft === 0) {
    disabled.value = 0
  } else if (element.scrollLeft >= element.scrollWidth - element.clientWidth - 2) {
    disabled.value = 2
  } else {
    disabled.value = 1
  }
}

/**
 * 同步虚拟列表布局与导航状态。
 */
function syncLayoutState() {
  // 浏览器字体设置会改变 rem，虚拟占位和滚动步长必须跟随真实卡片尺寸。
  const fontSize = Number.parseFloat(window.getComputedStyle(document.documentElement).fontSize)
  rootFontSize.value = Number.isFinite(fontSize) && fontSize > 0 ? fontSize : 16
  const measuredWidth = getContentViewportWidth(slideContentRef.value)
  if (measuredWidth > 0) {
    contentViewportWidth.value = measuredWidth
  }
  updateVisibleRange()
  updateDisabledState()
}

/**
 * 按当前可视范围向左或向右滚动一屏。
 */
function slideNext(next: boolean) {
  const element = slideContentRef.value
  if (!element) return

  const usableWidth = contentViewportWidth.value || element.clientWidth
  const visibleCount = Math.max(1, Math.floor((usableWidth + props.itemGap + 0.5) / itemStep.value))
  const currentIndex =
    element.scrollLeft === 0 ? 0 : Math.trunc((element.scrollLeft + itemStep.value / 2) / itemStep.value)
  let targetLeft = 0

  if (next) {
    targetLeft = Math.min((currentIndex + visibleCount) * itemStep.value, element.scrollWidth - element.clientWidth)
  } else {
    targetLeft = Math.max((currentIndex - visibleCount) * itemStep.value, 0)
  }

  element.scrollTo({
    behavior: 'smooth',
    left: targetLeft,
    top: 0,
  })

  resetScrollIndicatorTimer()
}

/**
 * 处理内容滚动并刷新滚动指示状态。
 */
function handleContentScroll() {
  syncLayoutState()
  resetScrollIndicatorTimer()
}

onMounted(() => {
  syncLayoutState()

  resizeObserver = new ResizeObserver(() => {
    syncLayoutState()
  })

  if (slideContentRef.value) {
    resizeObserver.observe(slideContentRef.value)
  }

  window.addEventListener('resize', syncLayoutState)
})

onUnmounted(() => {
  if (scrollTimeout) {
    clearTimeout(scrollTimeout)
    scrollTimeout = null
  }

  window.removeEventListener('resize', syncLayoutState)
  resizeObserver?.disconnect()
  resizeObserver = null
})

onActivated(() => {
  if (slideContentRef.value && slideScrollLeft.value !== 0) {
    slideContentRef.value.scrollLeft = slideScrollLeft.value
  }

  nextTick(syncLayoutState)
  requestAnimationFrame(syncLayoutState)
})

watch(
  () => [props.items.length, props.itemWidth, props.minItemWidth, props.itemGap],
  () => {
    nextTick(syncLayoutState)
  },
  { immediate: true },
)
</script>

<template>
  <div
    class="slider-container"
    :class="{ 'is-scrolling': isScrolling }"
    :style="{ '--slider-item-width': `${resolvedItemWidth}px` }"
  >
    <div class="slider-header">
      <slot name="title">
        <SlideViewTitle />
      </slot>
      <RouterLink v-if="injectedProps.linkurl" :to="injectedProps.linkurl" class="view-all-button">
        <span>更多</span>
        <svg width="16" height="16" viewBox="0 0 24 24" class="arrow-svg">
          <path d="M8.59,16.58L13.17,12L8.59,7.41L10,6L16,12L10,18L8.59,16.58Z" />
        </svg>
      </RouterLink>
    </div>

    <div class="slider-content-wrapper">
      <div class="slider-content-container">
        <div ref="slideContentRef" class="slider-content" tabindex="0" @scroll="handleContentScroll">
          <template v-if="loading">
            <div class="loading-track" :style="{ gap: `${itemGap}px` }">
              <slot name="loading" :item-width="resolvedItemWidth" />
            </div>
          </template>
          <template v-else-if="items.length > 0">
            <div class="virtual-track" :style="{ width: `${totalContentWidth}px` }">
              <div v-if="leadingSpaceWidth > 0" class="virtual-spacer" :style="{ width: `${leadingSpaceWidth}px` }" />

              <template v-for="(item, index) in visibleItems" :key="resolveItemKey(item, index)">
                <div
                  class="virtual-slide-item"
                  :style="{
                    marginInlineEnd: index === visibleItems.length - 1 ? '0px' : `${itemGap}px`,
                    width: `${resolvedItemWidth}px`,
                  }"
                >
                  <slot name="item" :item="item" :index="startIndex + index" :item-width="resolvedItemWidth" />
                </div>
              </template>

              <div v-if="trailingSpaceWidth > 0" class="virtual-spacer" :style="{ width: `${trailingSpaceWidth}px` }" />
            </div>
          </template>
          <template v-else>
            <slot name="empty" />
          </template>
        </div>
      </div>

      <VBtn
        v-show="disabled !== 0 && disabled !== 3 && !isTouch"
        class="nav-button nav-button-left"
        variant="tonal"
        icon="mdi-chevron-left"
        color="white"
        :aria-label="t('common.previous')"
        @click.stop="slideNext(false)"
      />

      <VBtn
        v-show="disabled !== 2 && disabled !== 3 && !isTouch"
        class="nav-button nav-button-right"
        variant="tonal"
        icon="mdi-chevron-right"
        color="white"
        :aria-label="t('common.next')"
        @click.stop="slideNext(true)"
      />
    </div>
  </div>
</template>

<style lang="scss" scoped>
/* stylelint-disable selector-pseudo-class-no-unknown */
.slider-container {
  position: relative;
  isolation: isolate;
  margin-block-end: 8px;

  --slider-shadow-bleed-start: 28px;
  --slider-shadow-bleed-end: 56px;
  --slider-shadow-bleed-inline: 12px;
}

.slider-header {
  // 阴影缓冲区会把滚动区域上移，标题层级需高于滚动区域以保留按钮点击。
  position: relative;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-block-end: 12px;
  padding-block: 0;
  padding-inline: 0;

  & > :first-child {
    flex-grow: 1;
    min-inline-size: 0;
  }
}

.view-all-button {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  border-radius: 8px;
  background-color: transparent;
  color: rgb(var(--v-theme-primary));
  font-size: 0.85rem;
  font-weight: 500;
  margin-inline-end: -6px;
  padding-block: 4px;
  padding-inline: 6px;
  text-decoration: none;
  transition: all 0.25s ease;

  .arrow-svg {
    fill: currentcolor;
    margin-inline-start: 2px;
    transition: transform 0.3s ease;
  }

  &:hover {
    border-color: rgba(var(--v-theme-primary), 0.5);
    background-color: rgba(var(--v-theme-primary), 0.08);
    transform: translateY(-1px);

    .arrow-svg {
      transform: translateX(3px);
    }
  }

  span {
    margin-inline-end: 4px;
  }
}

.slider-content-wrapper {
  position: relative;
  z-index: 1;
  inline-size: 100%;
}

.slider-content-container {
  position: relative;
  inline-size: 100%;
}

.slider-content {
  // 横向滚动会让纵向 visible 被浏览器计算成可裁剪区域，这里用负外边距配合内边距保留阴影缓冲且对齐页面左右基准线。
  margin-block: calc(var(--slider-shadow-bleed-start) * -1) calc(var(--slider-shadow-bleed-end) * -1);
  margin-inline: calc(var(--slider-shadow-bleed-inline) * -1);
  -ms-overflow-style: none !important;
  overflow: auto hidden;
  overscroll-behavior-x: contain !important;
  padding-block: var(--slider-shadow-bleed-start) var(--slider-shadow-bleed-end);
  padding-inline: var(--slider-shadow-bleed-inline);
  scroll-behavior: smooth;
  scrollbar-width: none !important;

  &::-webkit-scrollbar {
    display: none;
  }
}

@media (width < 600px) {
  .slider-content {
    // 移动端贴齐页面外层 8px 安全留白，轨道内容宽度与无内边距的 3 列网格保持一致。
    margin-inline: -8px;
    padding-inline: 8px;
  }
}

.virtual-track {
  display: flex;
  inline-size: max-content;
}

.loading-track {
  display: flex;
  inline-size: max-content;
  min-inline-size: 100%;
}

.virtual-slide-item,
.virtual-spacer,
.loading-track > * {
  flex: 0 0 auto;
}

.virtual-slide-item,
.loading-track > * {
  padding-block-end: 12px;
}

.nav-button {
  position: absolute;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 1px solid rgba(255, 255, 255, 16%);
  border-radius: 50%;
  background: rgba(22, 23, 29, 88%) !important;
  block-size: 40px;
  box-shadow: 0 8px 22px rgba(0, 0, 0, 28%);
  color: rgb(255, 255, 255);
  cursor: pointer;
  inline-size: 40px;
  inset-block-start: 50%;
  opacity: 0;
  pointer-events: none;
  transform: translateY(-50%);
  transition:
    opacity 0.3s ease,
    transform 0.3s cubic-bezier(0.25, 0.8, 0.25, 1),
    background-color 0.3s ease,
    box-shadow 0.3s ease,
    border-color 0.3s ease;

  :deep(.v-icon) {
    filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 55%));
    font-size: 28px;
    opacity: 1;
    transition: transform 0.3s ease;
  }

  &:hover {
    border-color: rgba(255, 255, 255, 28%);
    background: rgba(8, 18, 28, 68%) !important;
    box-shadow: 0 10px 26px rgba(0, 0, 0, 28%);
    color: rgb(255, 255, 255);
    transform: translateY(-50%) scale(1.05);

    :deep(.v-icon) {
      transform: scale(1.08);
    }
  }
}

.nav-button-left {
  inset-inline-start: 8px;
}

.nav-button-right {
  inset-inline-end: 8px;
}

.slider-container.is-scrolling .nav-button {
  opacity: 1;
  pointer-events: auto;
}

@media (hover: hover) {
  .slider-container:hover .nav-button {
    opacity: 1;
    pointer-events: auto;
  }
}
</style>
