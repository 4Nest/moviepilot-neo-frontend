import AccountSettingSite from '@/views/setting/AccountSettingSite.vue'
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
    default: {
      get: mocks.apiGet,
      post: mocks.apiPost,
    },
  }
})

vi.mock('vue-toastification', () => ({
  useToast: () => ({ error: mocks.toastError, success: mocks.toastSuccess }),
}))

vi.mock('@/composables/useSilentSettingRefresh', () => ({
  useSilentSettingRefresh: vi.fn(),
}))

describe('AccountSettingSite', () => {
  beforeEach(() => {
    mocks.apiGet.mockReset()
    mocks.apiPost.mockReset()
    mocks.toastError.mockReset()
    mocks.toastSuccess.mockReset()

    mocks.apiGet.mockImplementation((url: string) => {
      if (url === 'system/env') return Promise.resolve({ success: true, data: {} })
      if (url === 'site/statistic' || url === 'site/') return Promise.resolve([])
      return Promise.resolve({ success: true })
    })
  })

  it('recovers resetSites button state in finally and shows error toast when reset throws', async () => {
    mocks.apiGet.mockImplementation((url: string) => {
      if (url === 'site/reset') return Promise.reject(new Error('站点数据库正忙'))
      if (url === 'site/statistic' || url === 'site/') return Promise.resolve([])
      return Promise.resolve({ success: true, data: {} })
    })

    await renderWithProviders(AccountSettingSite)
    const confirmCheckbox = await screen.findByRole('checkbox', { name: /确认删除所有站点数据/ })
    await fireEvent.click(confirmCheckbox)

    const resetBtn = screen.getByRole('button', { name: '重置站点数据' })
    expect(resetBtn).not.toBeDisabled()
    await fireEvent.click(resetBtn)

    await waitFor(() => {
      expect(mocks.toastError).toHaveBeenCalledWith(expect.stringContaining('站点数据库正忙'))
    })
    expect(resetBtn).not.toBeDisabled()
    expect(resetBtn.textContent).toContain('重置站点数据')
  })

  it('uses getApiErrorMessage when saving site settings fails and isolates loading locks per card', async () => {
    mocks.apiPost.mockRejectedValueOnce({
      response: { data: { detail: 'CookieCloud 地址格式错误' } },
    })

    const { container } = await renderWithProviders(AccountSettingSite)
    expect(container.querySelectorAll('.mp-card-footer')).toHaveLength(0)
    const saveButtons = await screen.findAllByRole('button', { name: '保存' })
    expect(saveButtons).toHaveLength(3)

    await fireEvent.click(saveButtons[0])

    await waitFor(() => {
      expect(mocks.toastError).toHaveBeenCalledWith('设置保存失败：CookieCloud 地址格式错误！')
    })
  })

  it('saves sentinel circuit breaker settings and resets open circuit sites', async () => {
    let circuitCleared = false
    mocks.apiGet.mockImplementation((url: string) => {
      if (url === 'system/env') {
        return Promise.resolve({
          success: true,
          data: {
            SITE_CIRCUIT_BREAKER_ENABLED: true,
            SITE_SENTINEL_ALERT: true,
            SITE_CIRCUIT_BREAKER_THRESHOLD: 4,
            SITE_CIRCUIT_BREAKER_COOLDOWN: 45,
          },
        })
      }
      if (url === 'site/') {
        return Promise.resolve([{ id: 1, name: '测试站点', domain: 'broken.example.org' }])
      }
      if (url === 'site/statistic') {
        return Promise.resolve(
          circuitCleared
            ? []
            : [
                {
                  domain: 'broken.example.org',
                  circuit_open: true,
                  circuit_until: '2026-12-03 18:00:00',
                  consecutive_fails: 4,
                  last_error: '502 Bad Gateway',
                },
              ],
        )
      }
      return Promise.resolve({ success: true })
    })
    mocks.apiPost.mockImplementation((url: string) => {
      if (url === 'site/circuit/reset') {
        circuitCleared = true
        return Promise.resolve({ success: true, message: '已解除 broken.example.org 的熔断与异常状态' })
      }
      return Promise.resolve({ success: true })
    })

    await renderWithProviders(AccountSettingSite)

    expect(await screen.findByText('测试站点')).toBeInTheDocument()
    expect(screen.getByText('熔断保护中')).toBeInTheDocument()

    const saveButtons = await screen.findAllByRole('button', { name: '保存' })
    await fireEvent.click(saveButtons[2])
    await waitFor(() => {
      expect(mocks.apiPost).toHaveBeenCalledWith('system/env', {
        SITE_CIRCUIT_BREAKER_ENABLED: true,
        SITE_SENTINEL_ALERT: true,
        SITE_CIRCUIT_BREAKER_THRESHOLD: 4,
        SITE_CIRCUIT_BREAKER_COOLDOWN: 45,
      })
    })

    const resetOneBtn = screen.getByRole('button', { name: '解除' })
    await fireEvent.click(resetOneBtn)
    await waitFor(() => {
      expect(mocks.apiPost).toHaveBeenCalledWith('site/circuit/reset', null, {
        params: { domain: 'broken.example.org' },
      })
    })
    expect(await screen.findByText(/所有站点运行健康/)).toBeInTheDocument()
  })

  it('masks COOKIECLOUD_KEY as password by default and clamps invalid circuit breaker thresholds', async () => {
    mocks.apiPost.mockResolvedValue({ success: true })
    const { container } = await renderWithProviders(AccountSettingSite)

    // COOKIECLOUD_KEY（用户KEY）默认采用密文输入框
    const keyInputs = (await screen.findAllByLabelText(/用户KEY/i)) as HTMLInputElement[]
    expect(keyInputs[0].type).toBe('password')

    // 熔断阈值输入非法值 0 时，提交不会向后端发送 0（前端安全收口到合法区间）
    const sentinelInputs = container.querySelectorAll<HTMLInputElement>('input[type="number"]')
    expect(sentinelInputs.length).toBeGreaterThanOrEqual(1)
    await fireEvent.update(sentinelInputs[0], '0')
    const saveButtons = screen.getAllByRole('button', { name: '保存' })
    await fireEvent.click(saveButtons[2])
    await waitFor(() => expect(mocks.apiPost).toHaveBeenCalledWith('system/env', expect.any(Object)))
    expect(mocks.apiPost).not.toHaveBeenCalledWith(
      'system/env',
      expect.objectContaining({ SITE_CIRCUIT_BREAKER_THRESHOLD: 0 }),
    )
  })
})
