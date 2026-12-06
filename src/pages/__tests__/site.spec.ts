import SitePage from '@/pages/site.vue'
import { fireEvent, screen, waitFor } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { defineComponent, h, KeepAlive, nextTick, ref, type Ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  registerHeaderTab: vi.fn(),
  refreshSites: vi.fn(),
  refreshStats: vi.fn(),
}))

vi.mock('@/composables/useDynamicHeaderTab', () => ({
  useDynamicHeaderTab: () => ({
    registerHeaderTab: (...args: unknown[]) => mocks.registerHeaderTab(...args),
  }),
}))

vi.mock('@/views/setting/AccountSettingSite.vue', () => ({
  __esModule: true,
  default: defineComponent({
    name: 'AccountSettingSiteStub',
    emits: ['sites-changed', 'stats-changed'],
    setup(_props, { emit }) {
      return () =>
        h('section', { 'aria-label': '站点配置视图' }, [
          h('span', '站点配置内容'),
          h('button', { type: 'button', onClick: () => emit('sites-changed') }, '触发站点重载'),
          h('button', { type: 'button', onClick: () => emit('stats-changed') }, '触发统计刷新'),
        ])
    },
  }),
}))

const SiteCardListViewStub = defineComponent({
  name: 'SiteCardListView',
  props: {
    hideTitle: Boolean,
  },
  setup(props, { expose }) {
    expose({
      refresh: mocks.refreshSites,
      refreshStats: mocks.refreshStats,
    })
    return () => h('section', { 'aria-label': '站点列表视图', 'data-hide-title': String(props.hideTitle) }, '站点列表')
  },
})

describe('site page', () => {
  beforeEach(() => {
    mocks.registerHeaderTab.mockReset()
    mocks.refreshSites.mockReset()
    mocks.refreshStats.mockReset()
  })

  it('registers list and setting header tabs and defaults to the site list view', async () => {
    await renderWithProviders(SitePage, {
      initialRoute: '/site',
      global: {
        stubs: { SiteCardListView: SiteCardListViewStub },
      },
    })

    const listRegion = screen.getByRole('region', { name: '站点列表视图' })
    expect(listRegion).toBeInTheDocument()
    expect(listRegion).toHaveAttribute('data-hide-title', 'true')
    expect(screen.queryByRole('region', { name: '站点配置视图' })).not.toBeInTheDocument()

    const headerConfig = mocks.registerHeaderTab.mock.calls.at(-1)?.[0] as {
      items: Ref<Array<{ tab: string; title: string }>>
      modelValue: Ref<string>
    }
    expect(headerConfig.items.value.map(item => item.tab)).toEqual(['list', 'setting'])
    expect(headerConfig.modelValue.value).toBe('list')

    headerConfig.modelValue.value = 'setting'
    await nextTick()
    expect(await screen.findByRole('region', { name: '站点配置视图' })).toBeInTheDocument()

    await fireEvent.click(screen.getByRole('button', { name: '触发站点重载' }))
    await fireEvent.click(screen.getByRole('button', { name: '触发统计刷新' }))
    expect(mocks.refreshSites).toHaveBeenCalledOnce()
    expect(mocks.refreshStats).toHaveBeenCalledOnce()
  })

  it('opens directly on the site setting tab when navigated with ?tab=setting', async () => {
    await renderWithProviders(SitePage, {
      initialRoute: '/site?tab=setting',
      global: {
        stubs: { SiteCardListView: SiteCardListViewStub },
      },
    })

    await waitFor(() => {
      expect(screen.getByRole('region', { name: '站点配置视图' })).toBeInTheDocument()
    })
  })

  it('scrolls and pulses target section from query, syncs route updates, resets scroll when returning to list, and cleans up on deactivate/unmount', async () => {
    const scrollIntoView = vi.fn()
    const scrollTo = vi.fn()
    Object.defineProperty(window, 'scrollY', { value: 240, configurable: true })
    vi.stubGlobal('scrollTo', scrollTo)

    const targetEl = document.createElement('div')
    targetEl.id = 'site-sync-section'
    targetEl.scrollIntoView = scrollIntoView
    document.body.appendChild(targetEl)

    const KeepAliveSiteHost = defineComponent({
      name: 'KeepAliveSiteHost',
      components: { SitePage },
      setup() {
        const active = ref(true)
        return () =>
          h('div', [
            h('button', { type: 'button', onClick: () => (active.value = false) }, '停用页面'),
            h('button', { type: 'button', onClick: () => (active.value = true) }, '激活页面'),
            h(KeepAlive, null, {
              default: () => (active.value ? h(SitePage) : null),
            }),
          ])
      },
    })

    try {
      const { router, unmount } = await renderWithProviders(KeepAliveSiteHost, {
        initialRoute: '/site?tab=setting&section=site-sync-section',
        global: {
          stubs: { SiteCardListView: SiteCardListViewStub },
        },
      })

      await waitFor(() => expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' }))
      expect(targetEl.classList.contains('mp-setting-card--pulse')).toBe(true)

      // 停用 KeepAlive 时清理脉冲类与定时器，重新激活后同步当前路由
      await fireEvent.click(screen.getByRole('button', { name: '停用页面' }))
      expect(targetEl.classList.contains('mp-setting-card--pulse')).toBe(false)

      await fireEvent.click(screen.getByRole('button', { name: '激活页面' }))
      await waitFor(() => expect(targetEl.classList.contains('mp-setting-card--pulse')).toBe(true))

      // 通过头部 Tab 切回站点列表应清理 tab/section query 并回到顶部
      const headerConfig = mocks.registerHeaderTab.mock.calls.at(-1)?.[0] as {
        modelValue: Ref<string>
      }
      headerConfig.modelValue.value = 'list'
      await waitFor(() => expect(router.currentRoute.value.query.tab).toBeUndefined())
      expect(router.currentRoute.value.query.section).toBeUndefined()
      expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'auto' })

      // 路由 query 外部变化切回 setting
      await router.replace({ path: '/site', query: { tab: 'setting' } })
      await waitFor(() => expect(headerConfig.modelValue.value).toBe('setting'))

      unmount()
    } finally {
      targetEl.remove()
      vi.unstubAllGlobals()
    }
  })
})
