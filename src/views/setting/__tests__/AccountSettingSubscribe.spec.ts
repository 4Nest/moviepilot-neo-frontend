import AccountSettingSubscribe from '@/views/setting/AccountSettingSubscribe.vue'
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

vi.mock('@/views/setting/SubscribeAutoFillSetting.vue', () => ({
  default: { template: '<div data-testid="auto-fill-stub" />' },
}))

describe('AccountSettingSubscribe', () => {
  beforeEach(() => {
    mocks.apiGet.mockReset()
    mocks.apiPost.mockReset()
    mocks.toastError.mockReset()
    mocks.toastSuccess.mockReset()

    mocks.apiGet.mockImplementation((url: string) => {
      if (url === 'site/') return Promise.resolve([])
      if (url === 'system/setting/UserFilterRuleGroups') return Promise.resolve({ data: { value: null } })
      if (url === 'system/setting/RssSites') return Promise.resolve({ data: { value: null } })
      if (url === 'system/setting/SubscribeFilterRuleGroups')
        return Promise.resolve({ success: true, data: { value: null } })
      if (url === 'system/setting/BestVersionFilterRuleGroups')
        return Promise.resolve({ success: true, data: { value: null } })
      if (url === 'system/env') return Promise.resolve({ success: true, data: {} })
      return Promise.resolve({ success: true, data: {} })
    })
    mocks.apiPost.mockResolvedValue({ success: true })
  })

  it('defaults SUBSCRIBE_MODE to spider and normalizes null array settings to []', async () => {
    await renderWithProviders(AccountSettingSubscribe)
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('system/env'))

    const saveButtons = screen.getAllByRole('button', { name: '保存' })
    await fireEvent.click(saveButtons[0])

    await waitFor(() => {
      expect(mocks.apiPost).toHaveBeenCalledWith('system/setting/SubscribeFilterRuleGroups', [])
      expect(mocks.apiPost).toHaveBeenCalledWith('system/setting/BestVersionFilterRuleGroups', [])
      expect(mocks.apiPost).toHaveBeenCalledWith(
        'system/env',
        expect.objectContaining({
          LOCAL_EXISTS_SEARCH: true,
          SUBSCRIBE_MODE: 'spider',
        }),
      )
    })
  })

  it('disables saving and shows an alert when loadSystemSettings fails to prevent overwriting system/env', async () => {
    const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {})
    mocks.apiGet.mockImplementation((url: string) => {
      if (url === 'system/env') return Promise.reject({ response: { data: { message: '环境变量读取失败' } } })
      if (url === 'site/') return Promise.resolve([])
      return Promise.resolve({ success: true, data: { value: [] } })
    })

    await renderWithProviders(AccountSettingSubscribe)

    expect(await screen.findByTestId('subscribe-setting-load-error')).toHaveTextContent('环境变量读取失败')
    const saveButtons = screen.getAllByRole('button', { name: '保存' })
    expect(saveButtons[0]).toBeDisabled()
    await fireEvent.click(saveButtons[0])
    expect(mocks.apiPost).not.toHaveBeenCalled()
    consoleLog.mockRestore()
  })

  it('filters inactive/removed sites from selectedRssSites, auto-saves on toggle, and surfaces backend save errors', async () => {
    mocks.apiGet.mockImplementation((url: string) => {
      if (url === 'site/') {
        return Promise.resolve([
          { id: 1, name: '启用站', is_active: true },
          { id: 2, name: '停用站', is_active: false },
          { id: 3, name: '新启用站', is_active: true },
        ])
      }
      if (url === 'system/setting/RssSites') {
        return Promise.resolve({ success: true, data: { value: [1, 2, 999] } })
      }
      if (url === 'system/env') return Promise.resolve({ success: true, data: { LOCAL_EXISTS_SEARCH: true } })
      return Promise.resolve({ success: true, data: { value: [] } })
    })
    mocks.apiPost.mockImplementation((url: string) => {
      if (url === 'system/env') return Promise.resolve({ success: false, message: '环境变量写入受限' })
      return Promise.resolve({ success: true })
    })

    await renderWithProviders(AccountSettingSubscribe)

    // 停用/移除站点已被过滤，计数显示 1 / 2 而非 3 / 2；且 RSS 站点卡片无冗余保存按钮
    expect(await screen.findByText('已选 1 / 2')).toBeInTheDocument()
    const saveButtons = screen.getAllByRole('button', { name: '保存' })
    expect(saveButtons).toHaveLength(1)

    // 点选新站点立即自动落库并携带清洗后的启用站点列表
    await fireEvent.click(screen.getByRole('button', { name: '新启用站' }))
    await waitFor(() => expect(mocks.apiPost).toHaveBeenCalledWith('system/setting/RssSites', [1, 3]))

    await fireEvent.click(saveButtons[0])
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('环境变量写入受限'))
  })

  it('hardens #sec-sub-basic form and all select/autocomplete controls against browser and password-manager autofill', async () => {
    mocks.apiGet.mockImplementation((url: string) => {
      if (url === 'site/') return Promise.resolve([])
      if (url === 'system/env') {
        return Promise.resolve({
          success: true,
          data: { SUBSCRIBE_MODE: 'spider', SUBSCRIBE_SEARCH: true, SUBSCRIBE_SEARCH_INTERVAL: 24 },
        })
      }
      return Promise.resolve({ success: true, data: { value: [] } })
    })

    const { container } = await renderWithProviders(AccountSettingSubscribe)
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('system/env'))

    const basicCard = container.querySelector('#sec-sub-basic') as HTMLElement
    expect(basicCard).not.toBeNull()
    const basicForm = basicCard.querySelector('form') as HTMLFormElement
    expect(basicForm).toHaveAttribute('autocomplete', 'off')
    expect(basicForm).toHaveAttribute('data-1p-ignore')
    expect(basicForm).toHaveAttribute('data-lpignore', 'true')
    expect(basicForm).toHaveAttribute('data-bwignore', 'true')
    expect(basicForm).toHaveAttribute('data-form-type', 'other')

    for (const expectedName of [
      'mp-subscribe-setting-mode',
      'mp-subscribe-setting-rss-interval',
      'mp-subscribe-setting-filter-groups',
      'mp-subscribe-setting-best-version-groups',
      'mp-subscribe-setting-search-interval',
    ]) {
      const input = basicForm.querySelector<HTMLInputElement>(`input[name="${expectedName}"]`)
      expect(input).not.toBeNull()
      expect(input).toHaveAttribute('autocomplete', 'off')
    }
  })

  it('disables saving and RSS site toggles when SubscribeFilterRuleGroups or RssSites fails to load to prevent empty overwrites', async () => {
    const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {})
    mocks.apiGet.mockImplementation((url: string) => {
      if (url === 'site/') return Promise.resolve([{ id: 1, name: '启用站', is_active: true }])
      if (url === 'system/setting/SubscribeFilterRuleGroups') return Promise.reject(new Error('rule load failed'))
      if (url === 'system/setting/RssSites') return Promise.reject(new Error('rss sites failed'))
      if (url === 'system/env') return Promise.resolve({ success: true, data: {} })
      return Promise.resolve({ success: true, data: { value: [] } })
    })

    try {
      await renderWithProviders(AccountSettingSubscribe)
      await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('system/setting/SubscribeFilterRuleGroups'))
      await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('system/setting/RssSites'))

      const saveButtons = screen.getAllByRole('button', { name: '保存' })
      expect(saveButtons).toHaveLength(1)
      expect(saveButtons[0]).toBeDisabled()
      await fireEvent.click(saveButtons[0])

      const siteBtn = await screen.findByRole('button', { name: '启用站' })
      expect(siteBtn).toBeDisabled()
      expect(screen.getByRole('button', { name: '全选' })).toBeDisabled()
      expect(screen.getByRole('button', { name: '清空' })).toBeDisabled()
      await fireEvent.click(siteBtn)
      expect(mocks.apiPost).not.toHaveBeenCalled()
    } finally {
      consoleLog.mockRestore()
    }
  })
})
