import SettingPage from '@/pages/setting.vue'
import { fireEvent, screen, waitFor } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { KeepAlive, defineComponent, h, nextTick, reactive, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  openAdvancedTab: vi.fn(),
  openShortcutDialog: vi.fn(),
  route: undefined as unknown as { path: string; query: Record<string, string | undefined> },
  routerPush: vi.fn(),
  routerReplace: vi.fn(),
  toastError: vi.fn(),
}))

vi.mock('vue-toastification', () => ({
  useToast: () => ({ error: mocks.toastError }),
}))

vi.mock('vue-router', async importOriginal => ({
  ...(await importOriginal<typeof import('vue-router')>()),
  useRoute: () => mocks.route,
}))

vi.mock('@/router', () => ({
  default: {
    push: (...args: unknown[]) => mocks.routerPush(...args),
    replace: (...args: unknown[]) => mocks.routerReplace(...args),
  },
}))

vi.mock('@/composables/useDynamicHeaderTab', () => ({
  useDynamicHeaderTab: () => ({
    registerHeaderTab: vi.fn(),
  }),
}))

vi.mock('@/composables/useShortcutTools', () => ({
  useShortcutTools: () => ({
    openShortcutDialog: (...args: unknown[]) => mocks.openShortcutDialog(...args),
    visibleShortcuts: {
      value: [
        { dialog: 'words', icon: 'mdi-text-box-outline', subtitle: '词表', title: '自定义识别词' },
        { dialog: 'scheduler', icon: 'mdi-clipboard-list-outline', subtitle: '服务', title: '定时服务' },
        { dialog: 'cache', icon: 'mdi-database-outline', subtitle: '缓存', title: '缓存管理' },
        { dialog: 'systemTest', icon: 'mdi-cog-outline', subtitle: '检查', title: '系统健康检查' },
      ],
    },
  }),
}))

vi.mock('@/views/setting/AccountSettingSystem.vue', () => ({
  __esModule: true,
  default: defineComponent({
    name: 'AccountSettingSystemStub',
    setup(_props, { expose }) {
      expose({ openAdvancedTab: mocks.openAdvancedTab })
      return () => h('div', { id: 'sec-system-basic' }, '系统设置面板内容')
    },
  }),
}))

vi.mock('@/views/setting/AccountSettingDirectory.vue', () => ({
  __esModule: true,
  default: defineComponent({
    name: 'AccountSettingDirectoryStub',
    setup: () => () => h('div', { id: 'sec-dir-organize' }, '存储与目录面板内容'),
  }),
}))

vi.mock('@/views/setting/AccountSettingRule.vue', () => ({
  __esModule: true,
  default: defineComponent({
    name: 'AccountSettingRuleStub',
    setup: () => () => h('div', '规则面板内容'),
  }),
}))

vi.mock('@/views/setting/AccountSettingSearch.vue', () => ({
  __esModule: true,
  default: defineComponent({
    name: 'AccountSettingSearchStub',
    setup: () => () => h('div', '搜索面板内容'),
  }),
}))

vi.mock('@/views/setting/AccountSettingSubscribe.vue', () => ({
  __esModule: true,
  default: defineComponent({
    name: 'AccountSettingSubscribeStub',
    setup: () => () => h('div', '订阅面板内容'),
  }),
}))

vi.mock('@/views/setting/AccountSettingNotification.vue', () => ({
  __esModule: true,
  default: defineComponent({
    name: 'AccountSettingNotificationStub',
    setup: () => () => h('div', '通知面板内容'),
  }),
}))

describe('setting workbench page', () => {
  beforeEach(() => {
    mocks.openAdvancedTab.mockReset()
    mocks.openShortcutDialog.mockReset()
    mocks.routerPush.mockReset()
    mocks.routerReplace.mockReset()
    mocks.toastError.mockReset()
    mocks.route = reactive({ path: '/setting', query: {} })
  })

  it('switches setting domains via topbar navigation without redundant stage banner or broken setup entry', async () => {
    const { container } = await renderWithProviders(SettingPage)

    expect(await screen.findByText('系统设置面板内容')).toBeInTheDocument()
    expect(container.querySelector('.settings-topbar')).not.toBeNull()
    expect(container.querySelector('.settings-sidebar')).toBeNull()
    expect(container.querySelector('.settings-stage-banner')).toBeNull()
    expect(screen.queryByRole('button', { name: /配置向导/ })).toBeNull()
    expect(screen.queryByRole('button', { name: '站点' })).toBeNull()

    const dirNavBtn = screen.getAllByRole('button').find(btn => btn.textContent?.includes('存储 & 目录'))
    expect(dirNavBtn).toBeDefined()
    await fireEvent.click(dirNavBtn!)

    expect(await screen.findByText('存储与目录面板内容')).toBeInTheDocument()
    expect(mocks.routerReplace).toHaveBeenCalledWith({
      path: '/setting',
      query: { tab: 'directory' },
    })

    const searchInput = screen.getByLabelText('快速查找设置项')
    await fireEvent.focus(searchInput)
    await fireEvent.update(searchInput, '配置向导')
    expect(await screen.findByText('未找到匹配的设置模块')).toBeInTheDocument()
    expect(mocks.routerPush).not.toHaveBeenCalled()

    await fireEvent.update(searchInput, '自定义识别词')
    const wordsHit = await screen.findByText('自定义识别词')
    await fireEvent.mouseDown(wordsHit)
    expect(mocks.openShortcutDialog).toHaveBeenCalledWith(expect.objectContaining({ dialog: 'words' }))
  })

  it('supports instant search jump to deep advanced system tabs and subview sections', async () => {
    await renderWithProviders(SettingPage)
    await screen.findByText('系统设置面板内容')

    const searchInput = screen.getByLabelText('快速查找设置项')
    await fireEvent.focus(searchInput)
    await fireEvent.update(searchInput, 'doh')

    const networkHit = await screen.findByText('高级设置 · 网络与代理')
    await fireEvent.mouseDown(networkHit)

    await waitFor(() => {
      expect(mocks.openAdvancedTab).toHaveBeenCalledWith('network')
    })

    await fireEvent.focus(searchInput)
    await fireEvent.update(searchInput, 'RECOGNIZE_SOURCE')

    const mediaHit = await screen.findByText('高级设置 · 媒体与 TMDB')
    await fireEvent.mouseDown(mediaHit)

    await waitFor(() => {
      expect(mocks.openAdvancedTab).toHaveBeenCalledWith('media')
    })

    // 站点配置虽已迁入 /site，但设置页全局搜索仍应直达 /site?tab=setting&section=sec-site-sync
    await fireEvent.focus(searchInput)
    await fireEvent.update(searchInput, 'cookiecloud')

    const siteSyncHit = await screen.findByText('CookieCloud 同步')
    await fireEvent.mouseDown(siteSyncHit)
    expect(mocks.routerPush).toHaveBeenCalledWith({
      path: '/site',
      query: { tab: 'setting', section: 'sec-site-sync' },
    })
  })

  it('redirects legacy /setting?tab=site URLs to /site?tab=setting', async () => {
    mocks.route = reactive({ path: '/setting', query: { tab: 'site' } })
    await renderWithProviders(SettingPage)

    await waitFor(() => {
      expect(mocks.routerReplace).toHaveBeenCalledWith({
        path: '/site',
        query: { tab: 'setting' },
      })
    })
  })

  it('ignores ?tab= changes from other routes while KeepAlive-cached and does not scroll other pages', async () => {
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 320 })
    const showSetting = ref(true)

    const Host = defineComponent({
      setup() {
        return () => h(KeepAlive, null, { default: () => (showSetting.value ? h(SettingPage) : h('div', 'other')) })
      },
    })

    await renderWithProviders(Host)
    expect(await screen.findByText('系统设置面板内容')).toBeInTheDocument()

    // 切离设置页进入其他带同名 ?tab=site 的路由，后台 setting 实例不得切换页签、重定向或调用 window.scrollTo
    mocks.route.path = '/subscribe/tv'
    mocks.route.query.tab = 'site'
    showSetting.value = false
    await nextTick()
    await nextTick()

    expect(scrollToSpy).not.toHaveBeenCalled()
    expect(mocks.routerReplace).not.toHaveBeenCalled()

    // 切回设置页（无 tab 参数），仍停留在原先的 system 页签
    mocks.route.path = '/setting'
    mocks.route.query.tab = undefined
    showSetting.value = true
    await nextTick()

    expect(screen.getByText('系统设置面板内容')).toBeInTheDocument()
    scrollToSpy.mockRestore()
  })

  it('cancels stale search blur timer on quick refocus so dropdown stays open', async () => {
    vi.useFakeTimers()
    try {
      await renderWithProviders(SettingPage)
      await vi.runAllTimersAsync()

      const searchInput = screen.getByLabelText('快速查找设置项')
      await fireEvent.focus(searchInput)
      await fireEvent.update(searchInput, 'doh')
      expect(screen.getByText('高级设置 · 网络与代理')).toBeInTheDocument()

      // 失焦后 80ms 内立即重新聚焦，旧 160ms blur 定时器应被清除，下拉不得被误关闭
      await fireEvent.blur(searchInput)
      vi.advanceTimersByTime(80)
      await fireEvent.focus(searchInput)
      vi.advanceTimersByTime(200)

      expect(screen.getByText('高级设置 · 网络与代理')).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('rolls back tab selection and shows error toast when switching to a failed async setting chunk', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.resetModules()
    vi.doMock('@/views/setting/AccountSettingNotification.vue', () => {
      throw new Error('chunk 404')
    })

    try {
      const { default: FreshSettingPage } = await import('@/pages/setting.vue')
      await renderWithProviders(FreshSettingPage)
      expect(await screen.findByText('系统设置面板内容')).toBeInTheDocument()

      const notifyBtn = screen.getAllByRole('button').find(btn => btn.textContent?.includes('通知'))
      expect(notifyBtn).toBeDefined()
      await fireEvent.click(notifyBtn!)

      await waitFor(() => {
        expect(mocks.toastError).toHaveBeenCalledWith('设置面板加载失败，请稍后重试')
      })
      const systemBtn = screen.getAllByRole('button').find(btn => btn.textContent?.includes('系统'))
      expect(systemBtn).toHaveClass('is-active')
      expect(notifyBtn).not.toHaveClass('is-active')
      expect(screen.getByText('系统设置面板内容')).toBeInTheDocument()
    } finally {
      vi.doUnmock('@/views/setting/AccountSettingNotification.vue')
      vi.resetModules()
    }
  })

  it('shows retry error state when initial setting tab chunk fails and recovers on retry', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    let shouldFail = true
    vi.resetModules()
    vi.doMock('@/views/setting/AccountSettingSystem.vue', () => {
      if (shouldFail) {
        throw new Error('initial chunk 404')
      }
      return {
        __esModule: true,
        default: defineComponent({
          name: 'RecoveredSystemStub',
          setup: () => () => h('div', '恢复后的系统面板'),
        }),
      }
    })

    try {
      const { default: FreshSettingPage } = await import('@/pages/setting.vue')
      await renderWithProviders(FreshSettingPage)

      expect(await screen.findByTestId('setting-tab-load-error')).toBeInTheDocument()
      expect(mocks.toastError).toHaveBeenCalledWith('设置面板加载失败，请点击重试')

      shouldFail = false
      await fireEvent.click(screen.getByRole('button', { name: /重试/ }))
      expect(await screen.findByText('恢复后的系统面板')).toBeInTheDocument()
      expect(screen.queryByTestId('setting-tab-load-error')).not.toBeInTheDocument()
    } finally {
      vi.doUnmock('@/views/setting/AccountSettingSystem.vue')
      vi.resetModules()
    }
  })
})
