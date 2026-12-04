import VirtualSlideView from '@/components/slide/VirtualSlideView.vue'
import { fireEvent, screen, waitFor } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { defineComponent, nextTick, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('vuetify', async importOriginal => {
  const actual = await importOriginal<typeof import('vuetify')>()
  return {
    ...actual,
    useDisplay: () => ({ mobile: { value: false } }),
  }
})

let resizeCallbacks: ResizeObserverCallback[] = []
let resizeObservers: ResizeObserverMock[] = []

class ResizeObserverMock implements ResizeObserver {
  readonly disconnect = vi.fn()
  readonly observe = vi.fn()
  readonly unobserve = vi.fn()

  constructor(callback: ResizeObserverCallback) {
    resizeCallbacks.push(callback)
    resizeObservers.push(this)
  }
}

const items = Array.from({ length: 20 }, (_, index) => ({ id: index, label: `项目 ${index}` }))

async function renderSlide(overrides: Record<string, unknown> = {}) {
  return renderWithProviders(VirtualSlideView, {
    props: {
      getItemKey: (item: { id: number }) => item.id,
      itemGap: 10,
      itemWidth: 100,
      items,
      overscanItems: 1,
      ...overrides,
    },
    slots: {
      empty: '<p>没有内容</p>',
      item: '<template #item="{ item, index }"><article :data-index="index">{{ item.label }}</article></template>',
      loading: '<p>正在加载</p>',
      title: '<h2>测试轨道</h2>',
    },
  })
}

function configureScroller(container: Element, clientWidth = 220, scrollWidth = 2190) {
  const scroller = container.querySelector<HTMLElement>('.slider-content')
  expect(scroller).not.toBeNull()
  Object.defineProperties(scroller, {
    clientWidth: { configurable: true, value: clientWidth },
    scrollWidth: { configurable: true, value: scrollWidth },
  })
  return scroller as HTMLElement
}

describe('VirtualSlideView', () => {
  beforeEach(() => {
    resizeCallbacks = []
    resizeObservers = []
    vi.stubGlobal('ResizeObserver', ResizeObserverMock)
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn((callback: FrameRequestCallback) => {
        callback(0)
        return 1
      }),
    )
  })

  it('renders loading and empty slots without virtual content', async () => {
    const loading = await renderSlide({ loading: true })
    expect(screen.getByText('正在加载')).toBeInTheDocument()
    expect(loading.container.querySelector('.virtual-track')).not.toBeInTheDocument()
    loading.unmount()

    const empty = await renderSlide({ items: [] })
    expect(screen.getByText('没有内容')).toBeInTheDocument()
    expect(empty.container.querySelector('.virtual-track')).not.toBeInTheDocument()
  })

  it('keeps total width while moving the rendered range with scroll position', async () => {
    const { container } = await renderSlide()
    const scroller = configureScroller(container)
    resizeCallbacks[0]?.([], resizeObservers[0])

    await waitFor(() => expect(container.querySelectorAll('.virtual-slide-item')).toHaveLength(3))
    expect(container.querySelector<HTMLElement>('.virtual-track')).toHaveStyle({ width: '2190px' })
    expect(screen.getByText('项目 0')).toHaveAttribute('data-index', '0')
    expect(screen.getByText('项目 2')).toHaveAttribute('data-index', '2')

    scroller.scrollLeft = 550
    await fireEvent.scroll(scroller)

    await waitFor(() => expect(screen.getByText('项目 4')).toHaveAttribute('data-index', '4'))
    expect(screen.getByText('项目 7')).toHaveAttribute('data-index', '7')
    expect(container.querySelectorAll('.virtual-spacer')).toHaveLength(2)
    expect(container.querySelector('.nav-button-left')).toBeVisible()
  })

  it('matches grid card width and full-page navigation when minItemWidth is provided', async () => {
    const { container, rerender } = await renderSlide({
      itemGap: 8,
      itemWidth: undefined,
      minItemWidth: 104,
      overscanItems: 1,
    })
    const scroller = configureScroller(container, 390, 2600)
    scroller.style.paddingLeft = '8px'
    scroller.style.paddingRight = '8px'
    const scrollTo = vi.fn()
    scroller.scrollTo = scrollTo
    resizeCallbacks[0]?.([], resizeObservers[0])

    // 390px 视口扣除左右 8px 内边距后可用宽 374px，与移动端三列网格一致，单卡宽 (374 - 16) / 3。
    const mobileWidth = (374 - 16) / 3
    await waitFor(() => {
      const renderedWidth = Number.parseFloat(
        (container.querySelector('.virtual-slide-item') as HTMLElement).style.width,
      )
      expect(renderedWidth).toBeCloseTo(mobileWidth, 3)
    })

    // 桌面 1168px 轨道扣除左右 12px 阴影缓冲后可用宽 1144px，与桌面七列网格一致。
    await rerender({ itemGap: 16, minItemWidth: 144 })
    Object.defineProperty(scroller, 'clientWidth', { configurable: true, value: 1168 })
    Object.defineProperty(scroller, 'scrollWidth', { configurable: true, value: 3400 })
    scroller.style.paddingLeft = '12px'
    scroller.style.paddingRight = '12px'
    resizeCallbacks[0]?.([], resizeObservers[0])

    const desktopWidth = (1144 - 96) / 7
    await waitFor(() => {
      const renderedWidth = Number.parseFloat(
        (container.querySelector('.virtual-slide-item') as HTMLElement).style.width,
      )
      expect(renderedWidth).toBeCloseTo(desktopWidth, 3)
    })

    await fireEvent.click(container.querySelector('.nav-button-right') as HTMLElement)
    expect(scrollTo).toHaveBeenCalledWith({
      behavior: 'smooth',
      left: expect.closeTo(7 * (desktopWidth + 16), 3),
      top: 0,
    })
  })

  it('scrolls one viewport smoothly and updates navigation state', async () => {
    vi.useFakeTimers()
    const { container } = await renderSlide()
    const scroller = configureScroller(container)
    const scrollTo = vi.fn(({ left }: ScrollToOptions) => {
      scroller.scrollLeft = left ?? 0
    })
    scroller.scrollTo = scrollTo as typeof scroller.scrollTo
    resizeCallbacks[0]?.([], resizeObservers[0])

    await fireEvent.click(container.querySelector('.nav-button-right') as HTMLElement)
    expect(container.querySelector('.nav-button-right')).toHaveAttribute('aria-label', '下一步')
    expect(container.querySelector('.nav-button-left')).toHaveAttribute('aria-label', '上一步')
    expect(scrollTo).toHaveBeenCalledWith({ behavior: 'smooth', left: 220, top: 0 })
    expect(container.querySelector('.slider-container')).toHaveClass('is-scrolling')

    await fireEvent.scroll(scroller)
    await nextTick()
    scroller.scrollLeft = 1970
    await fireEvent.scroll(scroller)
    await nextTick()
    expect(container.querySelector('.nav-button-right')).not.toBeVisible()

    await fireEvent.click(container.querySelector('.nav-button-left') as HTMLElement)
    expect(scrollTo).toHaveBeenLastCalledWith({ behavior: 'smooth', left: 1760, top: 0 })
    vi.advanceTimersByTime(1500)
    await Promise.resolve()
    expect(container.querySelector('.slider-container')).not.toHaveClass('is-scrolling')
  })

  it('restores the saved offset after KeepAlive activation and releases resources on unmount', async () => {
    const Harness = defineComponent({
      components: { VirtualSlideView },
      setup() {
        const active = ref(true)
        return { active, items }
      },
      template: `
        <button type="button" @click="active = false">停用轨道</button>
        <button type="button" @click="active = true">启用轨道</button>
        <KeepAlive>
          <VirtualSlideView v-if="active" :items="items" :item-width="100" :item-gap="10" :overscan-items="1">
            <template #title><h2>测试轨道</h2></template>
            <template #item="{ item }"><article>{{ item.label }}</article></template>
          </VirtualSlideView>
        </KeepAlive>
      `,
    })
    const removeListener = vi.spyOn(window, 'removeEventListener')
    const { container, unmount } = await renderWithProviders(Harness)
    let scroller = configureScroller(container)
    resizeCallbacks[0]?.([], resizeObservers[0])
    scroller.scrollLeft = 440
    await fireEvent.scroll(scroller)

    await fireEvent.click(screen.getByRole('button', { name: '停用轨道' }))
    scroller.scrollLeft = 0
    await fireEvent.click(screen.getByRole('button', { name: '启用轨道' }))
    scroller = configureScroller(container)

    await waitFor(() => expect(scroller.scrollLeft).toBe(440))
    unmount()
    expect(resizeObservers[0]?.disconnect).toHaveBeenCalledOnce()
    expect(removeListener).toHaveBeenCalledWith('resize', expect.any(Function))
  })

  it('uses default 9rem card width, disables nav when content fits, and clears scroll timer on unmount', async () => {
    vi.useFakeTimers()
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout')
    const { container, unmount } = await renderWithProviders(VirtualSlideView, {
      global: {
        provide: {
          rankingPropsKey: { linkurl: '/discover/movies', title: '全部影片' },
        },
      },
      props: {
        itemGap: 12,
        items: items.slice(0, 2),
      },
      slots: {
        item: '<template #item="{ item }"><article>{{ item.label }}</article></template>',
      },
    })

    expect(screen.getByText('更多')).toBeInTheDocument()
    const scroller = configureScroller(container, 1200, 300)
    resizeCallbacks[0]?.([], resizeObservers[0])

    await nextTick()
    expect(container.querySelector('.virtual-slide-item')).toHaveStyle({ width: '144px' })
    expect(container.querySelector('.nav-button-left')).not.toBeVisible()
    expect(container.querySelector('.nav-button-right')).not.toBeVisible()

    await fireEvent.scroll(scroller)
    unmount()
    expect(clearTimeoutSpy).toHaveBeenCalled()
    vi.useRealTimers()
  })
})
