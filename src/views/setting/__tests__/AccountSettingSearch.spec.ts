import AccountSettingSearch from '@/views/setting/AccountSettingSearch.vue'
import { fireEvent, screen, waitFor } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}))

vi.mock('@/api', async importOriginal => {
  const actual = await importOriginal<typeof import('@/api')>()
  return {
    ...actual,
    default: { get: mocks.apiGet, post: mocks.apiPost },
  }
})
vi.mock('vue-toastification', () => ({
  useToast: () => ({ error: mocks.toastError, success: mocks.toastSuccess }),
}))
vi.mock('@/composables/useSilentSettingRefresh', () => ({ useSilentSettingRefresh: vi.fn() }))

describe('AccountSettingSearch', () => {
  beforeEach(() => {
    mocks.apiGet.mockReset()
    mocks.apiPost.mockReset()
    mocks.toastError.mockReset()
    mocks.toastSuccess.mockReset()

    mocks.apiGet.mockImplementation((path: string) => {
      if (path === 'site/') return Promise.resolve([])
      if (path === 'system/setting/UserFilterRuleGroups') return Promise.resolve({ data: { value: [] } })
      if (path === 'system/setting/public/IndexerSites') return Promise.resolve({ data: { value: [] } })
      if (path === 'system/setting/SEARCH_SOURCE')
        return Promise.resolve({ success: true, data: { value: 'themoviedb' } })
      if (path === 'system/setting/SearchFilterRuleGroups')
        return Promise.resolve({ success: true, data: { value: [] } })
      if (path === 'system/env') {
        return Promise.resolve({
          success: true,
          data: {
            SEARCH_MULTIPLE_NAME: false,
            TORRENT_TAG: 'MOVIEPILOT',
          },
        })
      }
      return Promise.resolve({ success: true, data: {} })
    })
    mocks.apiPost.mockResolvedValue({ success: true })
  })

  it('defaults SEARCH_RESOURCE_PAGES to 3 in search settings and saves updated or fallback value', async () => {
    const { container } = await renderWithProviders(AccountSettingSearch)

    expect(screen.queryByLabelText('远程搜索自动下载用户')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('下载站点字幕')).not.toBeInTheDocument()
    expect(container.querySelectorAll('.mp-switch-card')).toHaveLength(1)
    // 默认搜索站点已改为点选即时保存，基础参数保存按钮已并入卡片头部右侧，不再占底部单独一行
    expect(container.querySelectorAll('.mp-card-footer')).toHaveLength(0)
    const pagesInput = (await screen.findByLabelText('搜索资源获取页数')) as HTMLInputElement
    await waitFor(() => expect(pagesInput.value).toBe('3'))

    await fireEvent.update(pagesInput, '5')
    await fireEvent.click(screen.getAllByRole('button', { name: '保存' })[0])

    await waitFor(() =>
      expect(mocks.apiPost).toHaveBeenCalledWith(
        'system/env',
        expect.objectContaining({
          SEARCH_RESOURCE_PAGES: 5,
        }),
      ),
    )

    await fireEvent.update(pagesInput, '0')
    await fireEvent.click(screen.getAllByRole('button', { name: '保存' })[0])

    await waitFor(() =>
      expect(mocks.apiPost).toHaveBeenLastCalledWith(
        'system/env',
        expect.objectContaining({
          SEARCH_RESOURCE_PAGES: 3,
        }),
      ),
    )
    expect(mocks.toastSuccess).toHaveBeenCalledWith('搜索基础设置保存成功')
  })

  it('safely splits empty or null SEARCH_SOURCE into an empty array without empty-string chips', async () => {
    mocks.apiGet.mockImplementation((path: string) => {
      if (path === 'site/') return Promise.resolve([])
      if (path === 'system/setting/SEARCH_SOURCE') return Promise.resolve({ success: true, data: { value: '' } })
      if (path === 'system/setting/SearchFilterRuleGroups')
        return Promise.resolve({ success: true, data: { value: null } })
      if (path === 'system/env') return Promise.resolve({ success: true, data: {} })
      return Promise.resolve({ success: true, data: { value: [] } })
    })

    const { container } = await renderWithProviders(AccountSettingSearch)
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('system/setting/SEARCH_SOURCE'))
    expect(container.querySelectorAll('.v-chip')).toHaveLength(0)

    await fireEvent.click(screen.getAllByRole('button', { name: '保存' })[0])
    await waitFor(() => {
      expect(mocks.apiPost).toHaveBeenCalledWith('system/setting/SEARCH_SOURCE', '')
      expect(mocks.apiPost).toHaveBeenCalledWith('system/setting/SearchFilterRuleGroups', [])
    })
  })

  it('blocks saving and disables site controls when SEARCH_SOURCE or IndexerSites GET requests fail, and auto-saves/rolls back on site toggle', async () => {
    const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {})
    mocks.apiGet.mockImplementation((path: string) => {
      if (path === 'site/') return Promise.resolve([{ id: 1, name: '站点A', is_active: true }])
      if (path === 'system/setting/SEARCH_SOURCE') return Promise.reject(new Error('source load failed'))
      if (path === 'system/setting/public/IndexerSites') return Promise.reject(new Error('indexer load failed'))
      if (path === 'system/env') return Promise.resolve({ success: true, data: {} })
      return Promise.resolve({ success: true, data: { value: [] } })
    })

    try {
      const { unmount } = await renderWithProviders(AccountSettingSearch)
      await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('system/setting/SEARCH_SOURCE'))
      await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('system/setting/public/IndexerSites'))

      const saveButtons = screen.getAllByRole('button', { name: '保存' })
      expect(saveButtons).toHaveLength(1)
      expect(saveButtons[0]).toBeDisabled()
      await fireEvent.click(saveButtons[0])

      // IndexerSites 加载失败时，站点点选、全选与清空按钮均应禁用且不提交空覆盖
      const siteBtn = await screen.findByRole('button', { name: '站点A' })
      expect(siteBtn).toBeDisabled()
      expect(screen.getByRole('button', { name: '全选' })).toBeDisabled()
      expect(screen.getByRole('button', { name: '清空' })).toBeDisabled()
      await fireEvent.click(siteBtn)
      expect(mocks.apiPost).not.toHaveBeenCalled()
      unmount()

      // 加载正常时，点击站点立即落库，保存失败自动回滚
      mocks.apiGet.mockImplementation((path: string) => {
        if (path === 'site/') return Promise.resolve([{ id: 1, name: '站点A', is_active: true }])
        if (path === 'system/setting/public/IndexerSites')
          return Promise.resolve({ success: true, data: { value: [] } })
        if (path === 'system/setting/SEARCH_SOURCE')
          return Promise.resolve({ success: true, data: { value: 'themoviedb' } })
        if (path === 'system/setting/SearchFilterRuleGroups')
          return Promise.resolve({ success: true, data: { value: [] } })
        if (path === 'system/env') return Promise.resolve({ success: true, data: {} })
        return Promise.resolve({ success: true, data: { value: [] } })
      })
      await renderWithProviders(AccountSettingSearch)
      const activeSiteBtn = await screen.findByRole('button', { name: '站点A' })
      await waitFor(() => expect(activeSiteBtn).not.toBeDisabled())

      await fireEvent.click(activeSiteBtn)
      await waitFor(() => expect(mocks.apiPost).toHaveBeenCalledWith('system/setting/IndexerSites', [1]))
      expect(activeSiteBtn).toHaveAttribute('aria-pressed', 'true')

      mocks.apiPost.mockResolvedValueOnce({ success: false, message: '站点保存失败' })
      await fireEvent.click(activeSiteBtn)
      await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('站点保存失败'))
      await waitFor(() => expect(activeSiteBtn).toHaveAttribute('aria-pressed', 'true'))
    } finally {
      consoleLog.mockRestore()
    }
  })
})
