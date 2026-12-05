import RuleTestView from '@/views/system/RuleTestView.vue'
import { screen } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { renderWithProviders } from '@tests/support/render'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
}))

vi.mock('@/api', () => ({
  default: {
    get: (...args: unknown[]) => mocks.apiGet(...args),
  },
}))

describe('RuleTestView request error recovery', () => {
  beforeEach(() => {
    mocks.apiGet.mockReset()
  })

  it('restores button text and renders inline error alert when rule test request fails', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.apiGet.mockImplementation((url: string) => {
      if (url === 'system/setting/UserFilterRuleGroups') {
        return Promise.resolve({
          success: true,
          data: {
            value: [{ name: '默认规则组', rule_string: '4K > 1080P' }],
          },
        })
      }
      if (url === 'system/ruletest') {
        return Promise.reject(new Error('规则测试服务异常'))
      }
      return Promise.resolve({ success: true, data: {} })
    })

    try {
      await renderWithProviders(RuleTestView)
      const user = userEvent.setup()

      await user.type(screen.getByLabelText('标题'), 'Test.Movie.2026.2160p')
      // 选择下拉框中的「默认规则组」
      const selectInput = screen.getByLabelText('规则组')
      await user.click(selectInput)
      await user.click(await screen.findByText('默认规则组'))

      await user.click(screen.getByRole('button', { name: '测试' }))

      expect(await screen.findByRole('alert')).toHaveTextContent('规则测试服务异常')
      expect(screen.getByRole('button', { name: '测试' })).toBeEnabled()
      expect(screen.queryByRole('button', { name: '测试中...' })).not.toBeInTheDocument()
    } finally {
      consoleErrorSpy.mockRestore()
    }
  })
})
