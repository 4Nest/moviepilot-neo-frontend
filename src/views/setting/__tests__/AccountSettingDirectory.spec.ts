import SharedDialogHost from '@/components/dialog/SharedDialogHost.vue'
import { closeSharedDialog } from '@/composables/useSharedDialog'
import AccountSettingDirectory from '@/views/setting/AccountSettingDirectory.vue'
import { fireEvent, screen, waitFor, within } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { defineComponent } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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
  useToast: () => ({
    error: mocks.toastError,
    success: mocks.toastSuccess,
  }),
}))

vi.mock('@/composables/useSilentSettingRefresh', () => ({
  useSilentSettingRefresh: vi.fn(),
}))

vi.mock('@/components/cards/DirectoryCard.vue', async () => {
  const { defineComponent } = await import('vue')
  return { default: defineComponent({ name: 'DirectoryCardStub', template: '<div />' }) }
})

vi.mock('@/components/cards/StorageCard.vue', async () => {
  const { defineComponent } = await import('vue')
  return { default: defineComponent({ name: 'StorageCardStub', template: '<div />' }) }
})

vi.mock('vuedraggable', async () => {
  const { defineComponent, h } = await import('vue')

  return {
    default: defineComponent({
      name: 'DraggableStub',
      setup(_props, { slots }) {
        return () => h('div', slots.default?.())
      },
    }),
  }
})

const AceEditorStub = defineComponent({
  name: 'VAceEditor',
  props: {
    value: { type: String, default: '' },
  },
  template: '<div />',
})

function mockSettings(settingValue: boolean | null) {
  mocks.apiGet.mockImplementation((endpoint: string) => {
    if (endpoint === 'system/setting/public/Directories') return { data: { value: [] } }
    if (endpoint === 'system/setting/public/Storages') return { data: { value: [] } }
    if (endpoint === 'media/category') return {}
    if (endpoint === 'system/env') return { data: {}, success: true }
    if (endpoint === 'system/setting/MountedLocalDiskDeleteEmptyDirs') {
      return { data: { value: settingValue }, success: true }
    }
    throw new Error(`Unexpected GET ${endpoint}`)
  })
  mocks.apiPost.mockResolvedValue({ success: true })
}

async function renderDirectorySettings() {
  return renderWithProviders(AccountSettingDirectory, {
    global: {
      stubs: {
        VAceEditor: AceEditorStub,
      },
    },
  })
}

vi.mock('@/components/dialog/CategoryEditDialog.vue', async () => {
  const { defineComponent, h } = await import('vue')
  // 分类弹窗替身:模拟原文保存(仅 emit save)与可视化保存(emit save + close)两条路径
  // __esModule 确保 defineAsyncComponent 正确解包 default 导出
  return {
    __esModule: true,
    default: defineComponent({
      name: 'CategoryEditDialogStub',
      emits: ['close', 'save'],
      setup(_, { emit }) {
        return () =>
          h('div', { 'data-testid': 'category-edit-dialog-stub' }, [
            h('button', { onClick: () => emit('save') }, '仅保存原文'),
            h(
              'button',
              {
                onClick: () => {
                  emit('save')
                  emit('close')
                },
              },
              '可视化保存',
            ),
          ])
      },
    }),
  }
})

describe('mounted local disk empty directory cleanup setting', () => {
  beforeEach(() => {
    mocks.apiGet.mockReset()
    mocks.apiPost.mockReset()
    mocks.toastError.mockReset()
    mocks.toastSuccess.mockReset()
  })

  it('defaults to enabled when no saved value exists', async () => {
    mockSettings(null)

    await renderDirectorySettings()

    expect(await screen.findByRole('checkbox', { name: '挂载盘删除空目录' })).toBeChecked()
  })

  it('saves the disabled value with the organization settings', async () => {
    mockSettings(true)
    await renderDirectorySettings()
    const cleanupSwitch = await screen.findByRole('checkbox', { name: '挂载盘删除空目录' })
    await fireEvent.click(cleanupSwitch)

    const organizeCard = screen.getByText('整理 & 刮削').closest('.v-card')
    expect(organizeCard).not.toBeNull()
    await fireEvent.click(within(organizeCard as HTMLElement).getByRole('button', { name: '保存' }))

    await waitFor(() => {
      expect(mocks.apiPost).toHaveBeenCalledWith('system/setting/MountedLocalDiskDeleteEmptyDirs', false)
    })
    expect(mocks.toastSuccess).toHaveBeenCalledWith('整理选项设置保存成功')
  })

  it('keeps rename changes local until the organize settings are saved', async () => {
    mockSettings(true)
    await renderDirectorySettings()
    await screen.findByRole('button', { name: '重置默认' })
    mocks.apiPost.mockClear()

    await fireEvent.click(screen.getByRole('button', { name: '重置默认' }))

    expect(mocks.apiPost).not.toHaveBeenCalled()

    const organizeCard = screen.getByText('整理 & 刮削').closest('.v-card')
    expect(organizeCard).not.toBeNull()
    await fireEvent.click(within(organizeCard as HTMLElement).getByRole('button', { name: '保存' }))

    await waitFor(() => {
      expect(mocks.apiPost).toHaveBeenCalledWith(
        'system/env',
        expect.objectContaining({
          MOVIE_RENAME_FORMAT: expect.stringContaining('{{title}}'),
          TV_RENAME_FORMAT: null,
        }),
      )
    })
  })

  it('shows .mp-empty-hint when storages/directories are empty and does not auto-save when adding a storage', async () => {
    mockSettings(true)
    const { container } = await renderDirectorySettings()
    await screen.findByRole('checkbox', { name: '挂载盘删除空目录' })

    expect(container.querySelectorAll('.mp-empty-hint').length).toBeGreaterThanOrEqual(2)
    mocks.apiPost.mockClear()

    await fireEvent.click(screen.getByRole('button', { name: /添加存储/ }))
    await fireEvent.click(await screen.findByText('阿里云盘'))

    expect(mocks.apiPost).not.toHaveBeenCalledWith('system/setting/Storages', expect.anything())
  })
})

describe('分类策略弹窗关闭行为', () => {
  beforeEach(() => {
    mocks.apiGet.mockReset()
    mocks.apiPost.mockReset()
    mocks.toastError.mockReset()
    mocks.toastSuccess.mockReset()
  })

  afterEach(() => {
    closeSharedDialog()
  })

  async function openCategoryDialogStub() {
    mockSettings(null)
    const wrapper = defineComponent({
      components: { AccountSettingDirectory, SharedDialogHost },
      template: '<div><AccountSettingDirectory /><SharedDialogHost /></div>',
    })
    renderWithProviders(wrapper, {
      global: {
        stubs: {
          VAceEditor: AceEditorStub,
        },
      },
    })
    await fireEvent.click(await screen.findByRole('button', { name: '分类策略' }))
    return screen.findByTestId('category-edit-dialog-stub')
  }

  it('原文保存仅触发 save 事件时弹窗保持打开并刷新分类配置', async () => {
    const stub = await openCategoryDialogStub()
    mocks.apiGet.mockClear()

    await fireEvent.click(within(stub).getByRole('button', { name: '仅保存原文' }))

    await waitFor(() => {
      expect(mocks.apiGet).toHaveBeenCalledWith('media/category')
    })
    expect(screen.getByTestId('category-edit-dialog-stub')).toBeInTheDocument()
  })

  it('可视化保存触发 save + close 事件后弹窗关闭', async () => {
    const stub = await openCategoryDialogStub()

    await fireEvent.click(within(stub).getByRole('button', { name: '可视化保存' }))

    await waitFor(() => {
      expect(screen.queryByTestId('category-edit-dialog-stub')).not.toBeInTheDocument()
    })
    expect(mocks.apiGet).toHaveBeenCalledWith('media/category')
  })
})

describe('DirectoryCard 流水线行与双列展开表单', () => {
  it('折叠态展示优先级序号、源→目标路径流向与模式胶囊，展开态展示别名框与双小节表单', async () => {
    const actualModule = await vi.importActual<{ default: ReturnType<typeof defineComponent> }>(
      '@/components/cards/DirectoryCard.vue',
    )
    mocks.apiGet.mockResolvedValue({ transtype: { link: '硬链接', move: '移动' } })

    const directory = {
      name: '电影下载目录',
      storage: 'local',
      download_path: '/downloads/movies',
      priority: 0,
      monitor_type: 'downloader',
      library_storage: 'local',
      library_path: '/media/movies',
      media_type: '',
      media_category: '',
      transfer_type: 'link',
      overwrite_mode: 'never',
    }

    const { container } = await renderWithProviders(actualModule.default, {
      props: {
        directory,
        index: 0,
        categories: {},
        storages: [{ name: '本地存储', type: 'local', config: {} }],
      },
      global: {
        stubs: {
          VPathField: {
            props: ['label', 'modelValue'],
            template: '<input :aria-label="label" :value="modelValue" />',
          },
        },
      },
    })

    expect(container.querySelector('.directory-card__icon-badge')).not.toBeNull()
    expect(container.querySelector('.directory-card__footer')).toBeNull()
    expect(container.querySelector('.directory-card__order')?.textContent?.trim()).toBe('1')
    expect(screen.getByText('电影下载目录')).toBeInTheDocument()
    expect(screen.getByText('/downloads/movies')).toBeInTheDocument()
    expect(screen.getByText('/media/movies')).toBeInTheDocument()
    expect(screen.getByText(/下载器监控/)).toBeInTheDocument()
    // 折叠态不常驻渲染别名输入框，保持行面干净
    expect(container.querySelector('.directory-card__alias-input')).toBeNull()

    const expandBtn = screen.getByRole('button', { name: /展开/ })
    await fireEvent.click(expandBtn)

    expect(await screen.findByText('资源下载目录')).toBeInTheDocument()
    expect(screen.getByText('媒体库入库与整理')).toBeInTheDocument()
    expect(container.querySelector('.directory-card__alias-input')).not.toBeNull()
  })

  it('新建目录传 defaultExpanded 时默认展开立即可编辑', async () => {
    const actualModule = await vi.importActual<{ default: ReturnType<typeof defineComponent> }>(
      '@/components/cards/DirectoryCard.vue',
    )
    const directory = {
      name: '目录2',
      storage: 'local',
      download_path: '',
      priority: 1,
      monitor_type: '',
      media_type: '',
      media_category: '',
      transfer_type: '',
    }

    await renderWithProviders(actualModule.default, {
      props: {
        directory,
        index: 1,
        defaultExpanded: true,
        categories: {},
        storages: [{ name: '本地存储', type: 'local', config: {} }],
      },
      global: {
        stubs: {
          VPathField: {
            props: ['label', 'modelValue'],
            template: '<input :aria-label="label" :value="modelValue" />',
          },
        },
      },
    })

    expect(await screen.findByText('资源下载目录')).toBeInTheDocument()
    expect(screen.getByText('当前仅作下载目录使用，不会自动整理入库')).toBeInTheDocument()
  })
})
