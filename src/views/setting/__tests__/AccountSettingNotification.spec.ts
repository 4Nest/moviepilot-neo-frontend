import AccountSettingNotification from '@/views/setting/AccountSettingNotification.vue'
import SharedDialogHost from '@/components/dialog/SharedDialogHost.vue'
import { closeSharedDialog } from '@/composables/useSharedDialog'
import { fireEvent, screen, waitFor, within } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { defineComponent, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}))

vi.mock('@/components/dialog/NotificationTemplateEditorDialog.vue', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    __esModule: true,
    default: defineComponent({
      name: 'NotificationTemplateEditorDialogStub',
      props: { modelValue: Boolean },
      emits: ['save', 'update:modelValue'],
      setup(props, { emit }) {
        return () =>
          props.modelValue
            ? h('div', { 'data-testid': 'template-editor-stub' }, [
                h('button', { onClick: () => emit('save', '{"title":"新模板"}'), type: 'button' }, '保存模板'),
              ])
            : null
      },
    }),
  }
})

vi.mock('@/api', () => ({
  default: { get: mocks.apiGet, post: mocks.apiPost },
  getApiErrorMessage: () => '',
}))
vi.mock('vue-toastification', () => ({
  useToast: () => ({ error: mocks.toastError, success: mocks.toastSuccess }),
}))
vi.mock('@/composables/useSilentSettingRefresh', () => ({ useSilentSettingRefresh: vi.fn() }))
vi.mock('@/composables/useCardAccentColor', () => ({
  useCardAccentColor: () => ({ accentRgb: ref('141, 81, 249'), imageRef: ref(), updateAccentColor: vi.fn() }),
}))
vi.mock('vuedraggable', async () => {
  const { defineComponent } = await import('vue')
  return {
    default: defineComponent({
      props: ['modelValue', 'itemKey'],
      template:
        '<div data-testid="notif-draggable" :data-item-key="itemKey"><slot v-for="element in modelValue" name="item" :element="element" /></div>',
    }),
  }
})

describe('通知渠道设置', () => {
  beforeEach(() => {
    mocks.apiGet.mockReset()
    mocks.apiPost.mockReset()
    mocks.apiGet.mockResolvedValue({ data: { value: null } })
    mocks.apiPost.mockResolvedValue({ success: true })
    mocks.toastError.mockReset()
    mocks.toastSuccess.mockReset()
  })

  afterEach(() => {
    closeSharedDialog()
    vi.unstubAllGlobals()
  })

  it.each([
    ['Telegram', 'Bot Token'],
    ['企业微信', '企业ID'],
  ])('局域网 HTTP 下可添加、配置并保存 %s', async (channel, fieldLabel) => {
    vi.stubGlobal('crypto', { randomUUID: undefined })
    const wrapper = defineComponent({
      components: { AccountSettingNotification, SharedDialogHost },
      template: '<div><AccountSettingNotification /><SharedDialogHost /></div>',
    })
    await renderWithProviders(wrapper, { global: { stubs: { VImg: true, VDialogCloseBtn: true } } })
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('system/setting/Notifications'))
    await fireEvent.click(screen.getByRole('button', { name: /添加通知渠道/ }))
    await fireEvent.click(await screen.findByText(channel, { selector: '.v-list-item-title' }))
    await fireEvent.click(await screen.findByText('通知1', { selector: '.app-card-summary__title' }))
    expect(screen.getByTestId('notif-draggable').getAttribute('data-item-key')).toBe('id')
    const dialog = await screen.findByRole('dialog')
    await fireEvent.update(await within(dialog).findByLabelText(fieldLabel), 'test-channel-value')
    await fireEvent.click(within(dialog).getByRole('button', { name: '确认' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await fireEvent.click(screen.getAllByRole('button', { name: '保存' })[0])
    await waitFor(() =>
      expect(mocks.apiPost).toHaveBeenCalledWith('system/setting/Notifications', [
        expect.objectContaining({
          id: expect.any(String),
          config: expect.objectContaining({
            [channel === 'Telegram' ? 'TELEGRAM_TOKEN' : 'WECHAT_CORPID']: 'test-channel-value',
          }),
        }),
      ]),
    )
    expect(mocks.toastError).not.toHaveBeenCalled()
  })

  it('通知发送范围使用分段胶囊列表替代圆圈表格，支持切换范围并保存', async () => {
    const { container } = await renderWithProviders(AccountSettingNotification)
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('system/setting/NotificationSwitchs'))

    expect(container.querySelector('.v-table')).toBeNull()
    expect(container.querySelector('.v-radio-group')).toBeNull()
    expect(container.querySelector('.mp-empty-hint')).not.toBeNull()
    expect(container.querySelectorAll('.mp-settings-group .mp-settings-row')).toHaveLength(8)
    expect(container.querySelectorAll('.mp-card-footer')).toHaveLength(3)

    const downloadScopeGroup = screen.getByRole('radiogroup', { name: '资源下载' })
    const adminBtn = within(downloadScopeGroup).getByRole('radio', { name: '仅管理员' })
    const allUsersBtn = within(downloadScopeGroup).getByRole('radio', { name: '所有用户' })

    expect(allUsersBtn).toHaveAttribute('aria-checked', 'true')
    expect(adminBtn).toHaveAttribute('aria-checked', 'false')

    await fireEvent.click(adminBtn)
    expect(adminBtn).toHaveAttribute('aria-checked', 'true')
    expect(adminBtn).toHaveClass('is-active')

    const scopeCard = screen.getByText('通知发送范围').closest('.v-card') as HTMLElement
    expect(scopeCard).not.toBeNull()
    await fireEvent.click(within(scopeCard).getByRole('button', { name: '保存' }))

    await waitFor(() =>
      expect(mocks.apiPost).toHaveBeenCalledWith(
        'system/setting/NotificationSwitchs',
        expect.arrayContaining([expect.objectContaining({ type: '资源下载', action: 'admin' })]),
      ),
    )
  })

  it('updates duplicate-named channels by id without overwriting the first channel and keeps template dialog open on save failure', async () => {
    mocks.apiGet.mockImplementation((endpoint: string) => {
      if (endpoint === 'system/setting/Notifications') {
        return Promise.resolve({
          data: {
            value: [
              {
                id: 'ch-1',
                name: '重名通知',
                type: 'telegram',
                enabled: true,
                config: { TELEGRAM_TOKEN: 'first-tok' },
              },
              {
                id: 'ch-2',
                name: '重名通知',
                type: 'telegram',
                enabled: true,
                config: { TELEGRAM_TOKEN: 'second-tok' },
              },
            ],
          },
        })
      }
      if (endpoint === 'system/setting/NotificationTemplates') {
        return Promise.resolve({ data: { value: { organizeSuccess: '{}' } } })
      }
      return Promise.resolve({ data: { value: null } })
    })

    const wrapper = defineComponent({
      components: { AccountSettingNotification, SharedDialogHost },
      template: '<div><AccountSettingNotification /><SharedDialogHost /></div>',
    })
    await renderWithProviders(wrapper, { global: { stubs: { VImg: true, VDialogCloseBtn: true } } })

    const cards = await screen.findAllByText('重名通知', { selector: '.app-card-summary__title' })
    expect(cards).toHaveLength(2)

    // 编辑第 2 条同名渠道的名称与 Bot Token，按 id 精确更新 ch-2，不应覆写第 1 条 ch-1
    await fireEvent.click(cards[1])
    const dialog = await screen.findByRole('dialog')
    await fireEvent.update(await within(dialog).findByLabelText('名称'), '重名通知-新')
    await fireEvent.update(await within(dialog).findByLabelText('Bot Token'), 'updated-second-tok')
    await fireEvent.click(within(dialog).getByRole('button', { name: '确认' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    await fireEvent.click(screen.getAllByRole('button', { name: '保存' })[0])
    await waitFor(() =>
      expect(mocks.apiPost).toHaveBeenCalledWith('system/setting/Notifications', [
        expect.objectContaining({
          id: 'ch-1',
          name: '重名通知',
          config: expect.objectContaining({ TELEGRAM_TOKEN: 'first-tok' }),
        }),
        expect.objectContaining({
          id: 'ch-2',
          name: '重名通知-新',
          config: expect.objectContaining({ TELEGRAM_TOKEN: 'updated-second-tok' }),
        }),
      ]),
    )

    // 打开通知模板编辑弹窗，后端返回 success: false 时报错且不关闭弹窗、不报成功
    mocks.toastSuccess.mockClear()
    mocks.apiPost.mockResolvedValueOnce({ success: false, message: '模板格式无效' })
    const templateCard = document.querySelector('.notification-template-card') as HTMLElement
    expect(templateCard).not.toBeNull()
    await fireEvent.click(templateCard)
    const editorDialog = await screen.findByTestId('template-editor-stub')
    await fireEvent.click(within(editorDialog).getByRole('button', { name: '保存模板' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('模板格式无效'))
    expect(screen.getByTestId('template-editor-stub')).toBeInTheDocument()
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
  })
})
