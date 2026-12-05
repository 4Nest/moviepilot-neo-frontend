import MediaServerInfoDialog from '@/components/dialog/MediaServerInfoDialog.vue'
import { fireEvent, screen } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  toastError: vi.fn(),
}))

vi.mock('@/api', () => ({
  default: {
    get: (...args: unknown[]) => mocks.apiGet(...args),
  },
}))

vi.mock('vue-toastification', () => ({
  useToast: () => ({
    error: mocks.toastError,
  }),
}))

describe('MediaServerInfoDialog secret masking and validation', () => {
  beforeEach(() => {
    mocks.apiGet.mockReset().mockResolvedValue([])
    mocks.toastError.mockReset()
  })

  it.each([
    ['emby', 'API密钥', { apikey: 'emby-secret' }],
    ['jellyfin', 'API密钥', { apikey: 'jf-secret' }],
    ['plex', 'X-Plex-Token', { token: 'plex-secret' }],
    ['mediavault', 'API密钥', { apikey: 'mv-secret' }],
  ] as const)('masks %s secret field as password by default', async (type, label, config) => {
    await renderWithProviders(MediaServerInfoDialog, {
      props: {
        modelValue: true,
        mediaserver: {
          name: `Test-${type}`,
          type,
          enabled: true,
          config: { ...config },
        },
        mediaservers: [],
      },
      global: {
        stubs: {
          VDialogCloseBtn: true,
        },
      },
    })

    const secretInput = (await screen.findByLabelText(label)) as HTMLInputElement
    expect(secretInput.type).toBe('password')
  })

  it('rejects whitespace-only name and negative sync_interval without emitting change', async () => {
    const server = {
      name: 'Emby主服',
      type: 'emby',
      enabled: true,
      config: { apikey: 'secret' },
      sync_interval: 10,
      sync_libraries: ['all'],
    }
    const { emitted } = await renderWithProviders(MediaServerInfoDialog, {
      props: {
        modelValue: true,
        mediaserver: server,
        mediaservers: [server],
      },
      global: {
        stubs: {
          VDialogCloseBtn: true,
        },
      },
    })

    const nameInput = (await screen.findByLabelText('名称')) as HTMLInputElement
    await fireEvent.update(nameInput, '   ')
    await fireEvent.click(screen.getByRole('button', { name: '确认' }))
    expect(mocks.toastError).toHaveBeenCalled()
    expect(emitted().change).toBeUndefined()

    mocks.toastError.mockClear()
    await fireEvent.update(nameInput, 'Emby主服')
    const intervalInput = screen.getAllByLabelText(/同步间隔/)[0] as HTMLInputElement
    await fireEvent.update(intervalInput, '-3')
    await fireEvent.click(screen.getByRole('button', { name: '确认' }))
    expect(mocks.toastError).toHaveBeenCalledWith('同步间隔必须为大于等于 0 的整数')
    expect(emitted().change).toBeUndefined()
  })
})
