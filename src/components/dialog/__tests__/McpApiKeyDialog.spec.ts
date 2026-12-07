import McpApiKeyDialog from '@/components/dialog/McpApiKeyDialog.vue'
import { fireEvent, screen, waitFor, within } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  apiDelete: vi.fn(),
  copyToClipboard: vi.fn(),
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
      delete: mocks.apiDelete,
    },
  }
})

vi.mock('@/@core/utils/navigator', () => ({
  copyToClipboard: (...args: unknown[]) => mocks.copyToClipboard(...args),
}))

vi.mock('vue-toastification', () => ({
  useToast: () => ({
    error: mocks.toastError,
    success: mocks.toastSuccess,
  }),
}))

describe('McpApiKeyDialog', () => {
  beforeEach(() => {
    mocks.apiGet.mockReset()
    mocks.apiPost.mockReset()
    mocks.apiDelete.mockReset()
    mocks.copyToClipboard.mockReset()
    mocks.toastError.mockReset()
    mocks.toastSuccess.mockReset()
  })

  it('loads key list, creates a key with one-time plaintext copy, clears secret on close, and revokes with confirmation', async () => {
    mocks.copyToClipboard.mockResolvedValue(true)
    mocks.apiGet
      .mockResolvedValueOnce([
        {
          key_id: 'key-old',
          name: 'Old Client',
          key_prefix: 'mpm_old12345...',
          created_at: '2026-12-01T00:00:00Z',
          expires_at: null,
          last_used_at: null,
          is_expired: false,
        },
      ])
      .mockResolvedValueOnce([
        {
          key_id: 'key-new',
          name: 'Claude Desktop',
          key_prefix: 'mpm_new98765...',
          created_at: '2026-12-08T00:00:00Z',
          expires_at: '2027-01-07T00:00:00Z',
          last_used_at: null,
          is_expired: false,
        },
        {
          key_id: 'key-old',
          name: 'Old Client',
          key_prefix: 'mpm_old12345...',
          created_at: '2026-12-01T00:00:00Z',
          expires_at: null,
          last_used_at: null,
          is_expired: false,
        },
      ])
      .mockResolvedValueOnce([
        {
          key_id: 'key-new',
          name: 'Claude Desktop',
          key_prefix: 'mpm_new98765...',
          created_at: '2026-12-08T00:00:00Z',
          expires_at: '2027-01-07T00:00:00Z',
          last_used_at: null,
          is_expired: false,
        },
      ])

    mocks.apiPost.mockResolvedValueOnce({
      key_id: 'key-new',
      name: 'Claude Desktop',
      key_prefix: 'mpm_new98765...',
      created_at: '2026-12-08T00:00:00Z',
      expires_at: '2027-01-07T00:00:00Z',
      last_used_at: null,
      is_expired: false,
      api_key: 'mpm_new98765.secret-once-token',
    })
    mocks.apiDelete.mockResolvedValueOnce({ success: true })

    const { rerender } = await renderWithProviders(McpApiKeyDialog, {
      props: { modelValue: true },
      global: {
        stubs: {
          VDialogCloseBtn: { template: '<button type="button" aria-label="关闭" />' },
        },
      },
    })

    // 列表加载并展示接入地址
    expect(await screen.findByText('Old Client')).toBeInTheDocument()
    expect(screen.getByTestId('mcp-endpoint-url').textContent).toContain('/api/v1/mcp')

    // 创建新密钥并展示一次性明文
    const nameInput = screen.getByLabelText('备注名称')
    await fireEvent.update(nameInput, 'Claude Desktop')
    await fireEvent.click(screen.getByRole('button', { name: '创建密钥' }))

    expect(await screen.findByTestId('mcp-created-secret-banner')).toBeInTheDocument()
    expect(screen.getByTestId('mcp-created-secret-value')).toHaveTextContent('mpm_new98765.secret-once-token')

    await fireEvent.click(screen.getByRole('button', { name: '复制密钥' }))
    expect(mocks.copyToClipboard).toHaveBeenCalledWith('mpm_new98765.secret-once-token')

    // 吊销旧密钥需要二次确认
    const oldRow = screen.getByTestId('mcp-key-row-key-old')
    await fireEvent.click(within(oldRow).getByRole('button', { name: '吊销密钥' }))
    expect(mocks.apiDelete).not.toHaveBeenCalled()
    await fireEvent.click(within(oldRow).getByRole('button', { name: '确认吊销' }))

    await waitFor(() => {
      expect(mocks.apiDelete).toHaveBeenCalledWith('mcp/keys/key-old', expect.any(Object))
    })

    // 关闭再重开时清空明文密钥
    await rerender({ modelValue: false })
    mocks.apiGet.mockResolvedValueOnce([])
    await rerender({ modelValue: true })
    await waitFor(() => {
      expect(screen.queryByTestId('mcp-created-secret-banner')).not.toBeInTheDocument()
    })
  })

  it('shows retry action when loading MCP keys fails', async () => {
    mocks.apiGet.mockRejectedValueOnce(new Error('服务不可用')).mockResolvedValueOnce([])

    await renderWithProviders(McpApiKeyDialog, {
      props: { modelValue: true },
      global: {
        stubs: {
          VDialogCloseBtn: { template: '<button type="button" aria-label="关闭" />' },
        },
      },
    })

    expect(await screen.findByText('服务不可用')).toBeInTheDocument()
    await fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByText('暂未创建个人 MCP API 密钥')).toBeInTheDocument()
  })
})
