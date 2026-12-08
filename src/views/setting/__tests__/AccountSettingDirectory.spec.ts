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
  return {
    default: defineComponent({
      name: 'StorageCardStub',
      props: ['storage'],
      emits: ['close', 'done'],
      template: `
        <div :data-storage-type="storage?.type">
          <span>{{ storage?.name }}</span>
          <button type="button" @click="$emit('close')">删除存储-{{ storage?.type }}</button>
          <button type="button" @click="$emit('done')">完成配置-{{ storage?.type }}</button>
        </div>
      `,
    }),
  }
})

vi.mock('vuedraggable', async () => {
  const { defineComponent, h } = await import('vue')

  return {
    default: defineComponent({
      name: 'DraggableStub',
      props: ['modelValue'],
      setup(props, { slots }) {
        return () =>
          h(
            'div',
            slots.item && Array.isArray(props.modelValue)
              ? props.modelValue.map((element: unknown, index: number) => slots.item?.({ element, index }))
              : slots.default?.(),
          )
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

function mockSettings(settingValue: boolean | null, mediaInfoProbeValue: boolean | null = null) {
  mocks.apiGet.mockImplementation((endpoint: string) => {
    if (endpoint === 'system/setting/public/Directories') return { data: { value: [] } }
    if (endpoint === 'system/setting/Storages') return { data: { value: [] } }
    if (endpoint === 'media/category') return {}
    if (endpoint === 'system/env') return { data: {}, success: true }
    if (endpoint === 'system/setting/MountedLocalDiskDeleteEmptyDirs') {
      return { data: { value: settingValue }, success: true }
    }
    if (endpoint === 'system/setting/TransferMediaInfoProbe') {
      return { data: { value: mediaInfoProbeValue }, success: true }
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

  it('defaults MediaInfo probe switch to disabled and saves enabled state with organization settings', async () => {
    mockSettings(true, null)
    await renderDirectorySettings()
    const probeSwitch = await screen.findByRole('checkbox', { name: 'MediaInfo 补全参数' })
    expect(probeSwitch).not.toBeChecked()

    await fireEvent.click(probeSwitch)
    expect(probeSwitch).toBeChecked()

    const organizeCard = screen.getByText('整理 & 刮削').closest('.v-card')
    expect(organizeCard).not.toBeNull()
    await fireEvent.click(within(organizeCard as HTMLElement).getByRole('button', { name: '保存' }))

    await waitFor(() => {
      expect(mocks.apiPost).toHaveBeenCalledWith('system/setting/TransferMediaInfoProbe', true)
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

  it('keeps TV_RENAME_FORMAT_HAS_VARIANT true when TV_RENAME_FORMAT is null or blank, and false only for explicit non-variant templates', async () => {
    const { useGlobalSettingsStore } = await import('@/stores')

    const setupEnv = (tvFormat: string | null) => {
      mocks.apiGet.mockImplementation((endpoint: string) => {
        if (endpoint === 'system/setting/public/Directories') return { data: { value: [] } }
        if (endpoint === 'system/setting/Storages') return { data: { value: [] } }
        if (endpoint === 'media/category') return {}
        if (endpoint === 'system/env') return { data: { TV_RENAME_FORMAT: tvFormat }, success: true }
        if (endpoint === 'system/setting/MountedLocalDiskDeleteEmptyDirs') {
          return { data: { value: true }, success: true }
        }
        if (endpoint === 'system/setting/TransferMediaInfoProbe') {
          return { data: { value: false }, success: true }
        }
        throw new Error(`Unexpected GET ${endpoint}`)
      })
      mocks.apiPost.mockResolvedValue({ success: true })
    }

    // 1. TV_RENAME_FORMAT 为 null（走后端 Neo 默认含 {{variant}} 模板）→ flag 必须保持 true
    setupEnv(null)
    const nullView = await renderDirectorySettings()
    await screen.findByRole('button', { name: '重置默认' })
    const storeNull = useGlobalSettingsStore()
    expect(storeNull.data.TV_RENAME_FORMAT_HAS_VARIANT).toBe(true)
    nullView.unmount()

    // 2. TV_RENAME_FORMAT 为空串或空白 → flag 同样保持 true
    setupEnv('   ')
    const emptyView = await renderDirectorySettings()
    await screen.findByRole('button', { name: '重置默认' })
    expect(useGlobalSettingsStore().data.TV_RENAME_FORMAT_HAS_VARIANT).toBe(true)
    emptyView.unmount()

    // 3. 显式非空且不含 {{variant}} 的旧模板 → flag 置为 false
    setupEnv('{{title}}/Season {{season}}/{{title}} - {{season_episode}}{{fileExt}}')
    const legacyView = await renderDirectorySettings()
    await screen.findByRole('button', { name: '重置默认' })
    expect(useGlobalSettingsStore().data.TV_RENAME_FORMAT_HAS_VARIANT).toBe(false)
    legacyView.unmount()
  })

  it('shows .mp-empty-hint when storages/directories are empty and saves immediately when adding a predefined storage', async () => {
    mockSettings(true)
    const { container } = await renderDirectorySettings()
    await screen.findByRole('checkbox', { name: '挂载盘删除空目录' })

    expect(container.querySelectorAll('.mp-empty-hint').length).toBeGreaterThanOrEqual(2)
    // 全部卡片均不再保留底部独立保存栏，「整理 & 刮削」的保存按钮已移至卡片头部右侧
    expect(container.querySelectorAll('.mp-card-footer')).toHaveLength(0)
    mocks.apiPost.mockClear()

    await fireEvent.click(screen.getByRole('button', { name: /添加存储/ }))
    await fireEvent.click(await screen.findByText('阿里云盘'))

    await waitFor(() =>
      expect(mocks.apiPost).toHaveBeenCalledWith('system/setting/Storages', [
        expect.objectContaining({ type: 'alipan', name: '阿里云盘' }),
      ]),
    )
  })

  it('loads admin Storages endpoint, persists deletion immediately, deduplicates custom storage types in dialog, and refreshes on StorageCard done', async () => {
    const initialStorages: Array<{ name: string; type: string; config: Record<string, unknown> }> = [
      { name: '本地存储', type: 'local', config: { old: true } },
      { name: '自定义 1', type: 'custom1', config: {} },
      { name: '自定义 2', type: 'custom2', config: {} },
    ]
    let remoteStorages = initialStorages
    mocks.apiGet.mockImplementation((endpoint: string) => {
      if (endpoint === 'system/setting/public/Directories') return Promise.resolve({ data: { value: [] } })
      if (endpoint === 'system/setting/Storages') return Promise.resolve({ data: { value: remoteStorages } })
      if (endpoint === 'media/category') return Promise.resolve({})
      if (endpoint === 'system/env') return Promise.resolve({ data: {}, success: true })
      if (endpoint === 'system/setting/MountedLocalDiskDeleteEmptyDirs') {
        return Promise.resolve({ data: { value: true }, success: true })
      }
      if (endpoint === 'system/setting/TransferMediaInfoProbe') {
        return Promise.resolve({ data: { value: false }, success: true })
      }
      throw new Error(`Unexpected GET ${endpoint}`)
    })
    mocks.apiPost.mockResolvedValue({ success: true })

    const wrapper = defineComponent({
      components: { AccountSettingDirectory, SharedDialogHost },
      template: '<div><AccountSettingDirectory /><SharedDialogHost /></div>',
    })
    const { container } = await renderWithProviders(wrapper, {
      global: {
        stubs: {
          VAceEditor: AceEditorStub,
          VDialogCloseBtn: true,
        },
      },
    })
    expect(await screen.findByText('自定义 1')).toBeInTheDocument()
    expect(mocks.apiGet).toHaveBeenCalledWith('system/setting/Storages')
    expect(mocks.apiGet).not.toHaveBeenCalledWith('system/setting/public/Storages')

    // 删除 custom1 立即落库保存
    await fireEvent.click(screen.getByRole('button', { name: '删除存储-custom1' }))
    await waitFor(() => expect(mocks.apiPost).toHaveBeenCalledWith('system/setting/Storages', expect.any(Array)))
    const afterDeletePayload = mocks.apiPost.mock.calls.at(-1)?.[1] as Array<{ type: string }>
    expect(afterDeletePayload.map(item => item.type)).toEqual(['local', 'custom2'])

    // 再添加自定义存储直弹配置弹窗，生成的默认 custom type 不得与现存 custom2 冲突，点保存直接落库
    await fireEvent.click(screen.getByRole('button', { name: /添加存储/ }))
    await fireEvent.click(await screen.findByText('自定义'))
    const dialog = await screen.findByRole('dialog')
    await fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    const types = Array.from(container.querySelectorAll('[data-storage-type]')).map(el =>
      el.getAttribute('data-storage-type'),
    )
    expect(new Set(types).size).toBe(types.length)
    expect(types).toContain('custom2')
    expect(types).toHaveLength(3)

    // 预定义存储弹窗完成后自动刷新远端 Storages 列表
    remoteStorages = [{ name: '本地存储', type: 'local', config: { refreshed: true } }]
    const storagesGetBefore = mocks.apiGet.mock.calls.filter(c => c[0] === 'system/setting/Storages').length
    await fireEvent.click(screen.getByRole('button', { name: '完成配置-local' }))
    await waitFor(() =>
      expect(mocks.apiGet.mock.calls.filter(c => c[0] === 'system/setting/Storages').length).toBe(
        storagesGetBefore + 1,
      ),
    )
    closeSharedDialog()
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

  it('直存模式下在目录卡片内编辑并点击保存直接触发 persist 回调，点击取消还原草稿', async () => {
    const actualModule = await vi.importActual<{ default: ReturnType<typeof defineComponent> }>(
      '@/components/cards/DirectoryCard.vue',
    )
    const persist = vi.fn().mockResolvedValue(true)
    const directory = {
      name: '剧集目录',
      storage: 'local',
      download_path: '/downloads/tv',
      priority: 0,
      monitor_type: '',
      media_type: '',
      media_category: '',
      transfer_type: '',
    }

    await renderWithProviders(actualModule.default, {
      props: {
        directory,
        index: 0,
        defaultExpanded: true,
        persist,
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

    const aliasInput = (await screen.findByLabelText('目录别名')) as HTMLInputElement
    await fireEvent.update(aliasInput, '剧集目录-新')
    // 直存模式下未保存前不污染原对象
    expect(directory.name).toBe('剧集目录')

    // 点取消应还原草稿并收起
    await fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByText('资源下载目录')).not.toBeInTheDocument()

    // 重新展开修改并点保存直接触发 persist
    await fireEvent.click(screen.getByRole('button', { name: /展开/ }))
    const reopenedAlias = (await screen.findByLabelText('目录别名')) as HTMLInputElement
    expect(reopenedAlias.value).toBe('剧集目录')
    await fireEvent.update(reopenedAlias, '剧集目录-新')
    await fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() =>
      expect(persist).toHaveBeenCalledWith(expect.objectContaining({ name: '剧集目录-新' }), directory),
    )
  })
})
