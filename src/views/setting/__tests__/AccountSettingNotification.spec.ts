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
      props: {
        modelValue: Boolean,
        saving: Boolean,
        templateType: { type: String, default: '' },
        content: { type: String, default: '' },
      },
      emits: ['save', 'update:modelValue'],
      setup(props, { emit }) {
        return () =>
          props.modelValue
            ? h(
                'div',
                {
                  'data-testid': 'template-editor-stub',
                  'data-saving': String(Boolean(props.saving)),
                  'data-template-type': props.templateType,
                  'data-content': props.content,
                },
                [h('button', { onClick: () => emit('save', '{"title":"新模板"}'), type: 'button' }, '保存模板')],
              )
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
  ])('局域网 HTTP 下添加 %s 直弹配置弹窗且点保存一步落库', async (channel, fieldLabel) => {
    vi.stubGlobal('crypto', { randomUUID: undefined })
    const wrapper = defineComponent({
      components: { AccountSettingNotification, SharedDialogHost },
      template: '<div><AccountSettingNotification /><SharedDialogHost /></div>',
    })
    await renderWithProviders(wrapper, { global: { stubs: { VImg: true, VDialogCloseBtn: true } } })
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('system/setting/Notifications'))
    await fireEvent.click(screen.getByRole('button', { name: /添加通知渠道/ }))
    await fireEvent.click(await screen.findByText(channel, { selector: '.v-list-item-title' }))
    // 点击添加直接弹出新建配置弹窗，不再先插入空壳卡片，也无需外层二次保存
    const dialog = await screen.findByRole('dialog')
    await fireEvent.update(await within(dialog).findByLabelText(fieldLabel), 'test-channel-value')
    await fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
    await waitFor(() =>
      expect(mocks.apiPost).toHaveBeenCalledWith('system/setting/Notifications', [
        expect.objectContaining({
          id: expect.any(String),
          enabled: true,
          config: expect.objectContaining(
            channel === 'Telegram'
              ? { TELEGRAM_TOKEN: 'test-channel-value', TELEGRAM_RICH_MESSAGE: true }
              : { WECHAT_CORPID: 'test-channel-value' },
          ),
        }),
      ]),
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect((await screen.findByTestId('notif-draggable')).getAttribute('data-item-key')).toBe('id')
    expect(await screen.findByText('通知1', { selector: '.app-card-summary__title' })).toBeInTheDocument()
    expect(mocks.toastError).not.toHaveBeenCalled()
  })

  it('通知发送范围分段胶囊点击即自动保存，失败自动回滚，且通知页仅发送时间保留保存按钮', async () => {
    const { container } = await renderWithProviders(AccountSettingNotification)
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('system/setting/NotificationSwitchs'))

    expect(container.querySelector('.v-table')).toBeNull()
    expect(container.querySelector('.v-radio-group')).toBeNull()
    expect(container.querySelector('.mp-empty-hint')).not.toBeNull()
    expect(container.querySelectorAll('.mp-settings-group .mp-settings-row')).toHaveLength(8)
    // 渠道与发送范围改为直接生效，发送时间的保存按钮已并入卡片头部右侧，全页不再出现底部独立保存栏
    expect(container.querySelectorAll('.mp-card-footer')).toHaveLength(0)
    expect(screen.getByRole('button', { name: '保存' })).toBeInTheDocument()

    const downloadScopeGroup = screen.getByRole('radiogroup', { name: '资源下载' })
    const adminBtn = within(downloadScopeGroup).getByRole('radio', { name: '仅管理员' })
    const allUsersBtn = within(downloadScopeGroup).getByRole('radio', { name: '所有用户' })

    expect(allUsersBtn).toHaveAttribute('aria-checked', 'true')
    expect(adminBtn).toHaveAttribute('aria-checked', 'false')

    await fireEvent.click(adminBtn)
    expect(adminBtn).toHaveAttribute('aria-checked', 'true')
    expect(adminBtn).toHaveClass('is-active')

    await waitFor(() =>
      expect(mocks.apiPost).toHaveBeenCalledWith(
        'system/setting/NotificationSwitchs',
        expect.arrayContaining([expect.objectContaining({ type: '资源下载', action: 'admin' })]),
      ),
    )

    // 保存失败时应报错并自动回滚到上次已确认值
    mocks.apiPost.mockResolvedValueOnce({ success: false, message: '范围保存受限' })
    await fireEvent.click(allUsersBtn)
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('范围保存受限'))
    await waitFor(() => expect(adminBtn).toHaveAttribute('aria-checked', 'true'))
  })

  it('updates duplicate-named channels by id directly on dialog save, keeps dialog open on failure, and keeps template dialog open on save failure', async () => {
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
      if (endpoint.startsWith('system/notification/template/')) {
        return Promise.resolve({
          success: true,
          data: { plain_template: '{}', rich_html: '', raw_template: '{}' },
        })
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

    // 编辑第 2 条同名渠道：先模拟后端校验失败，弹窗应保持打开保留输入
    mocks.apiPost.mockResolvedValueOnce({ success: false, message: 'Token 不能为空' })
    await fireEvent.click(cards[1])
    const dialog = await screen.findByRole('dialog')
    await fireEvent.update(await within(dialog).findByLabelText('名称'), '重名通知-新')
    await fireEvent.update(await within(dialog).findByLabelText('Bot Token'), 'updated-second-tok')
    await fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('Token 不能为空'))
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    // 再次点击弹窗保存成功，直接按 id 精确更新 ch-2 并关闭弹窗，无需外层再保存
    const saveBtn = within(dialog).getByRole('button', { name: '保存' })
    await waitFor(() => expect(saveBtn).not.toBeDisabled())
    mocks.apiPost.mockResolvedValueOnce({ success: true })
    await fireEvent.click(saveBtn)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(mocks.apiPost).toHaveBeenLastCalledWith('system/setting/Notifications', [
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
    ])

    // 打开通知模板编辑弹窗，后端返回 success: false 时报错且不关闭弹窗、不报成功
    mocks.toastSuccess.mockClear()
    mocks.toastError.mockClear()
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

  it('syncs saving prop to template editor dialog and prevents stale openEditor response from overwriting newer selection', async () => {
    let resolveFirstTemplate!: (value: unknown) => void
    const firstTemplatePromise = new Promise(resolve => {
      resolveFirstTemplate = resolve
    })
    let resolveSave!: (value: unknown) => void
    const savePromise = new Promise(resolve => {
      resolveSave = resolve
    })

    mocks.apiGet.mockImplementation((endpoint: string) => {
      if (endpoint === 'system/notification/template/organizeSuccess') {
        return firstTemplatePromise
      }
      if (endpoint === 'system/notification/template/downloadAdded') {
        return Promise.resolve({
          success: true,
          data: {
            plain_template: '{"title":"下载模板"}',
            rich_html: '<p>下载</p>',
            rich_is_generated: true,
            raw_template: '{"title":"下载模板"}',
          },
        })
      }
      return Promise.resolve({ data: { value: null } })
    })

    mocks.apiPost.mockImplementation((endpoint: string) => {
      if (endpoint.startsWith('system/notification/template/')) {
        return savePromise
      }
      return Promise.resolve({ success: true })
    })

    const wrapper = defineComponent({
      components: { AccountSettingNotification, SharedDialogHost },
      template: '<div><AccountSettingNotification /><SharedDialogHost /></div>',
    })
    await renderWithProviders(wrapper, { global: { stubs: { VImg: true, VDialogCloseBtn: true } } })
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('system/setting/NotificationTemplates'))

    // 快速连续点击两张模板卡片（资源入库 -> 资源下载），第二个请求先返回并打开弹窗
    const templateCards = Array.from(document.querySelectorAll('.notification-template-card')) as HTMLElement[]
    expect(templateCards.length).toBeGreaterThanOrEqual(2)
    await fireEvent.click(templateCards[0])
    await fireEvent.click(templateCards[1])

    const editorDialog = await screen.findByTestId('template-editor-stub')
    expect(editorDialog).toHaveAttribute('data-template-type', 'downloadAdded')
    expect(editorDialog).toHaveAttribute('data-content', '{"title":"下载模板"}')
    expect(editorDialog).toHaveAttribute('data-saving', 'false')

    // 第一个旧请求迟到返回，不应覆盖当前已打开的「资源下载」弹窗内容
    resolveFirstTemplate({
      success: true,
      data: {
        plain_template: '{"title":"过期入库模板"}',
        rich_html: '<p>过期</p>',
        rich_is_generated: true,
        raw_template: '{"title":"过期入库模板"}',
      },
    })
    await Promise.resolve()
    await waitFor(() => {
      expect(screen.getByTestId('template-editor-stub')).toHaveAttribute('data-template-type', 'downloadAdded')
      expect(screen.getByTestId('template-editor-stub')).toHaveAttribute('data-content', '{"title":"下载模板"}')
    })

    // 触发保存期间应同步推送 saving=true，失败结束后同步恢复 saving=false
    await fireEvent.click(within(editorDialog).getByRole('button', { name: '保存模板' }))
    await waitFor(() => expect(screen.getByTestId('template-editor-stub')).toHaveAttribute('data-saving', 'true'))

    resolveSave({ success: false, message: '校验失败' })
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('校验失败'))
    await waitFor(() => expect(screen.getByTestId('template-editor-stub')).toHaveAttribute('data-saving', 'false'))
  })
})
