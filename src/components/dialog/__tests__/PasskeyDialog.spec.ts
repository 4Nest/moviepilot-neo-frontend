import PasskeyDialog from '@/components/dialog/PasskeyDialog.vue'
import { fireEvent, screen, waitFor } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}))

vi.mock('@/api', () => ({
  default: {
    get: (...args: unknown[]) => mocks.apiGet(...args),
    post: (...args: unknown[]) => mocks.apiPost(...args),
  },
}))

vi.mock('vue-toastification', () => ({
  useToast: () => ({
    error: (...args: unknown[]) => mocks.toastError(...args),
    success: (...args: unknown[]) => mocks.toastSuccess(...args),
  }),
}))

describe('PasskeyDialog concurrency guard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.apiGet.mockResolvedValue({ success: true, data: [] })
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true })
    Object.defineProperty(window, 'PublicKeyCredential', { configurable: true, value: {} })
  })

  it('prevents concurrent register/start calls on rapid double submission and binds transaction token locally', async () => {
    let resolveStart!: (val: unknown) => void
    mocks.apiPost.mockImplementation((url: string) => {
      if (url === 'mfa/passkey/register/start') {
        return new Promise(resolve => {
          resolveStart = resolve
        })
      }
      return Promise.resolve({ success: true })
    })

    const createCredMock = vi.fn().mockResolvedValue({
      id: 'cred-1',
      rawId: new Uint8Array([1, 2, 3]).buffer,
      type: 'public-key',
      response: {
        attestationObject: new Uint8Array([4, 5]).buffer,
        clientDataJSON: new Uint8Array([6, 7]).buffer,
        getTransports: () => ['internal'],
      },
    })
    Object.defineProperty(navigator, 'credentials', {
      configurable: true,
      value: { create: createCredMock },
    })

    await renderWithProviders(PasskeyDialog, {
      props: { modelValue: true },
    })

    const input = await screen.findByLabelText(/密钥名称|PassKey/i)
    await fireEvent.update(input, 'My MacBook')

    const form = input.closest('form')!
    // 连续触发两次提交，入口锁应阻断第二次 register/start
    await fireEvent.submit(form)
    await fireEvent.submit(form)

    const startCalls = mocks.apiPost.mock.calls.filter(([url]) => url === 'mfa/passkey/register/start')
    expect(startCalls).toHaveLength(1)

    resolveStart({
      success: true,
      data: {
        options: JSON.stringify({
          challenge: 'YWJjZA',
          user: { id: 'YWJjZA', name: 'admin', displayName: 'admin' },
        }),
        transaction_token: 'local-tx-token-1',
      },
    })

    await waitFor(() => {
      expect(mocks.apiPost).toHaveBeenCalledWith(
        'mfa/passkey/register/finish',
        expect.objectContaining({
          transaction_token: 'local-tx-token-1',
          name: 'My MacBook',
        }),
      )
    })
  })
})
