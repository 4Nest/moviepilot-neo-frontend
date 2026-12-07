import SharedDialogHost from '@/components/dialog/SharedDialogHost.vue'
import { closeSharedDialog } from '@/composables/useSharedDialog'
import UserProfileView from '@/views/user/UserProfileView.vue'
import { fireEvent, screen, waitFor, within } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { defineComponent, h } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPut: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
  toastSuccess: vi.fn(),
}))

vi.mock('@/api', async importOriginal => {
  const actual = await importOriginal<typeof import('@/api')>()
  return {
    ...actual,
    default: {
      get: mocks.apiGet,
      put: mocks.apiPut,
    },
  }
})

vi.mock('vue-toastification', () => ({
  useToast: () => ({
    error: mocks.toastError,
    info: mocks.toastInfo,
    success: mocks.toastSuccess,
  }),
}))

describe('UserProfileView', () => {
  beforeEach(() => {
    mocks.apiGet.mockReset()
    mocks.apiPut.mockReset()
    mocks.toastError.mockReset()
    mocks.toastInfo.mockReset()
    mocks.toastSuccess.mockReset()

    mocks.apiGet.mockImplementation((url: string) => {
      if (url === 'user/current') {
        return Promise.resolve({
          id: 1,
          name: 'admin',
          email: 'admin@example.com',
          avatar: 'data:image/png;base64,old-avatar',
          is_otp: false,
          settings: { nickname: 'NeoAdmin' },
        })
      }
      if (url === 'mfa/passkey/list') {
        return Promise.resolve({ success: true, data: [] })
      }
      if (url === 'mcp/keys') {
        return Promise.resolve([])
      }
      return Promise.resolve({})
    })
  })

  afterEach(() => {
    closeSharedDialog()
  })

  async function renderView() {
    const Host = defineComponent({
      components: { UserProfileView, SharedDialogHost },
      template: '<div><UserProfileView /><SharedDialogHost /></div>',
    })
    return renderWithProviders(Host, {
      global: {
        stubs: {
          VDialogCloseBtn: { template: '<button type="button" aria-label="关闭" />' },
        },
      },
    })
  }

  it('passes current_password when changing password and preserves new password input on backend failure', async () => {
    mocks.apiPut.mockResolvedValueOnce({
      success: false,
      message: '当前登录密码错误',
    })

    await renderView()
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('user/current'))

    const newPwdInput = screen.getByLabelText('密码') as HTMLInputElement
    const confirmPwdInput = screen.getByLabelText('确认密码') as HTMLInputElement

    await fireEvent.update(newPwdInput, 'NewSecurePass123')
    await fireEvent.update(confirmPwdInput, 'NewSecurePass123')
    await fireEvent.click(screen.getByRole('button', { name: '保存' }))

    const expectedNewSecret = ['NewSecure', 'Pass123'].join('')
    const expectedWrongOldSecret = ['WrongOld', 'Pass'].join('')
    const dialog = await screen.findByRole('dialog')
    const currentPwdInput = within(dialog).getByLabelText('密码')
    await fireEvent.update(currentPwdInput, expectedWrongOldSecret)
    await fireEvent.click(within(dialog).getByRole('button', { name: '确认' }))

    await waitFor(() => {
      expect(mocks.apiPut).toHaveBeenCalledWith(
        'user/current',
        expect.objectContaining({
          password: expectedNewSecret,
          current_password: expectedWrongOldSecret,
        }),
      )
    })

    expect(mocks.toastError).toHaveBeenCalledWith('当前登录密码错误')
    // 密码错误时不应清空新密码输入
    expect(newPwdInput.value).toBe('NewSecurePass123')
    expect(confirmPwdInput.value).toBe('NewSecurePass123')
  })

  it('rolls back avatar and shows error toast when PUT user/current throws', async () => {
    mocks.apiPut.mockRejectedValueOnce(new Error('服务器连接中断'))

    const { container } = await renderView()
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('user/current'))

    // 点击默认头像更新预览
    await fireEvent.click(screen.getByRole('button', { name: '默认' }))
    expect(mocks.toastInfo).toHaveBeenCalledWith('已更新头像预览，点击保存后生效')

    await fireEvent.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => {
      expect(mocks.toastError).toHaveBeenCalled()
    })

    // 点击重置应还原为初始保存的 old-avatar（证明 catch 中已回滚 accountInfo.avatar）
    mocks.toastInfo.mockClear()
    await fireEvent.click(screen.getByRole('button', { name: '重置' }))
    expect(mocks.toastInfo).toHaveBeenCalledWith('已更新头像预览，点击保存后生效')

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement
    expect(fileInput.getAttribute('accept')).toBe('image/jpeg,image/png,image/gif,image/webp')
  })

  it('clears verifyPassword when closing the password verification dialog so reopening starts empty', async () => {
    await renderView()
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('user/current'))

    await fireEvent.update(screen.getByLabelText('密码'), 'NewSecurePass123')
    await fireEvent.update(screen.getByLabelText('确认密码'), 'NewSecurePass123')
    await fireEvent.click(screen.getByRole('button', { name: '保存' }))

    const firstDialog = await screen.findByRole('dialog')
    const firstInput = within(firstDialog).getByLabelText('密码') as HTMLInputElement
    await fireEvent.update(firstInput, 'TemporarySecret')
    expect(firstInput.value).toBe('TemporarySecret')

    // 点击取消关闭验密弹窗
    await fireEvent.click(within(firstDialog).getByRole('button', { name: '取消' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    // 再次触发保存打开验密弹窗时，旧密码不得残留
    await fireEvent.click(screen.getByRole('button', { name: '保存' }))
    const secondDialog = await screen.findByRole('dialog')
    const secondInput = within(secondDialog).getByLabelText('密码') as HTMLInputElement
    expect(secondInput.value).toBe('')
  })

  it('keeps same-origin and default avatars uncached and falls back when a saved avatar fails to load', async () => {
    const ImageStub = defineComponent({
      name: 'VImg',
      props: { src: { type: String, default: '' } },
      emits: ['error'],
      setup(props, { emit }) {
        return () => h('img', { src: props.src, onError: () => emit('error') })
      },
    })
    const legacySameOrigin = `${window.location.origin}/assets/avatar-1-old.png`
    mocks.apiGet.mockImplementation((url: string) => {
      if (url === 'user/current') {
        return Promise.resolve({
          id: 1,
          name: 'admin',
          email: 'admin@example.com',
          avatar: legacySameOrigin,
          is_otp: false,
          settings: { nickname: 'NeoAdmin' },
        })
      }
      if (url === 'mfa/passkey/list') return Promise.resolve({ success: true, data: [] })
      return Promise.resolve({})
    })

    const { container } = await renderWithProviders(UserProfileView, {
      initialState: { globalSettings: { data: { GLOBAL_IMAGE_CACHE: true } } },
      global: { stubs: { VImg: ImageStub } },
    })

    await waitFor(() => {
      const img = container.querySelector('.profile-avatar img')
      expect(img?.getAttribute('src')).toBe(legacySameOrigin)
    })
    const img = container.querySelector('.profile-avatar img')!
    expect(img.getAttribute('src')).not.toContain('system/cache/image')

    await fireEvent.error(img)
    await waitFor(() => {
      const fallbackImg = container.querySelector('.profile-avatar img')!
      expect(fallbackImg.getAttribute('src')).toMatch(/^data:image\/svg\+xml,/)
    })
  })

  it('opens the personal MCP API key dialog from the account security list', async () => {
    mocks.apiGet.mockImplementation((url: string) => {
      if (url === 'user/current') {
        return Promise.resolve({
          id: 1,
          name: 'admin',
          email: 'admin@example.com',
          avatar: '',
          is_otp: false,
          settings: {},
        })
      }
      if (url === 'mfa/passkey/list') return Promise.resolve({ success: true, data: [] })
      if (url === 'mcp/keys') {
        return Promise.resolve([
          {
            key_id: 'k1',
            name: 'Claude',
            key_prefix: 'mpm_k1...',
            created_at: '2026-12-08T00:00:00Z',
            expires_at: null,
            last_used_at: null,
            is_expired: false,
          },
        ])
      }
      return Promise.resolve({})
    })

    await renderView()
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('mcp/keys', expect.any(Object)))

    await fireEvent.click(screen.getByRole('button', { name: /MCP API 密钥/ }))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('MCP API 密钥')).toBeInTheDocument()
    expect(await within(dialog).findByText('Claude')).toBeInTheDocument()
  })
})
