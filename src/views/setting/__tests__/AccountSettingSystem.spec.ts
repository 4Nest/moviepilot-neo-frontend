import AccountSettingSystem from '@/views/setting/AccountSettingSystem.vue'
import SharedDialogHost from '@/components/dialog/SharedDialogHost.vue'
import { closeSharedDialog } from '@/composables/useSharedDialog'
import { useGlobalSettingsStore } from '@/stores'
import { fireEvent, screen, waitFor, within } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { computed, defineComponent } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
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
      post: mocks.apiPost,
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

vi.mock('@/composables/useSilentSettingRefresh', () => ({
  useSilentSettingRefresh: vi.fn(),
}))

vi.mock('vuetify', async importOriginal => {
  const actual = await importOriginal<typeof import('vuetify')>()
  return {
    ...actual,
    useDisplay: () => ({
      mdAndUp: computed(() => true),
      smAndDown: computed(() => false),
      width: computed(() => 1280),
    }),
  }
})

vi.mock('vuedraggable', async () => {
  const { defineComponent } = await import('vue')
  return {
    default: defineComponent({
      props: ['modelValue'],
      template: '<div><slot v-for="element in modelValue" name="item" :element="element" /></div>',
    }),
  }
})

describe('AccountSettingSystem 高级设置双栏面板', () => {
  beforeEach(() => {
    mocks.apiGet.mockReset()
    mocks.apiPost.mockReset()
    mocks.toastError.mockReset()
    mocks.toastSuccess.mockReset()

    mocks.apiGet.mockImplementation((endpoint: string) => {
      if (endpoint === 'system/setting/Downloaders') return Promise.resolve({ data: { value: [] } })
      if (endpoint === 'system/setting/MediaServers') return Promise.resolve({ data: { value: [] } })
      if (endpoint === 'system/setting/ScrapingSwitchs') return Promise.resolve({ success: true, data: { value: {} } })
      if (endpoint === 'system/env') {
        return Promise.resolve({
          success: true,
          data: {
            DB_TYPE: 'sqlite',
            GLOBAL_IMAGE_CACHE: false,
            RECOGNIZE_SOURCE: 'douban',
            RUST_ACCEL_AVAILABLE: true,
            RUST_ACCEL: false,
          },
        })
      }
      return Promise.resolve({ success: true, data: {} })
    })
    mocks.apiPost.mockResolvedValue({ success: true })
  })

  afterEach(() => {
    closeSharedDialog()
  })

  it('打开双栏高级设置弹窗，支持切换分类、修改分组开关行并保存或取消', async () => {
    await renderWithProviders(AccountSettingSystem, {
      global: {
        stubs: {
          VDialogCloseBtn: {
            emits: ['click'],
            template: '<button type="button" aria-label="关闭" @click="$emit(`click`)" />',
          },
        },
      },
    })

    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('system/env'))
    await fireEvent.click(screen.getByRole('button', { name: /高级设置/ }))

    const dialog = await screen.findByRole('dialog')
    expect(dialog.querySelector('.advanced-settings-nav')).not.toBeNull()
    expect(dialog.querySelector('.setting-group-card')).not.toBeNull()

    const cacheSwitch = within(dialog).getByRole('checkbox', { name: '全局图片缓存' })
    expect(cacheSwitch).not.toBeChecked()
    await fireEvent.click(cacheSwitch)
    expect(cacheSwitch).toBeChecked()

    await fireEvent.click(within(dialog).getByRole('tab', { name: /媒体/ }))
    await fireEvent.click(within(dialog).getByText('刮削开关设置'))
    expect(dialog.querySelector('.v-btn-toggle')).toBeNull()
    const movieNfoGroup = await within(dialog).findByRole('radiogroup', { name: '电影 - NFO' })
    await fireEvent.click(within(movieNfoGroup).getByRole('radio', { name: /覆盖/ }))

    await fireEvent.click(within(dialog).getByRole('tab', { name: /实验室/ }))
    const rustSwitch = within(dialog).getByRole('checkbox', { name: /Rust/i })
    await fireEvent.click(rustSwitch)

    await fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
    await waitFor(() => {
      expect(mocks.apiPost).toHaveBeenCalledWith(
        'system/env',
        expect.objectContaining({
          GLOBAL_IMAGE_CACHE: true,
          RUST_ACCEL: true,
        }),
      )
    })
    expect(mocks.apiPost).toHaveBeenCalledWith(
      'system/setting/ScrapingSwitchs',
      expect.objectContaining({
        movie_nfo: 'overwrite',
      }),
    )
  })

  it('API_TOKEN 为 null 时基础设置表单校验拦截不抛空指针，跨 Tab 高级设置校验失败弹错误提示，空列表显示 .mp-empty-hint', async () => {
    const { container } = await renderWithProviders(AccountSettingSystem, {
      global: {
        stubs: {
          VDialogCloseBtn: {
            emits: ['click'],
            template: '<button type="button" aria-label="关闭" @click="$emit(`click`)" />',
          },
        },
      },
    })

    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('system/env'))
    expect(container.querySelectorAll('.mp-empty-hint').length).toBeGreaterThanOrEqual(2)

    // API_TOKEN 为 null 时点击基础设置保存应被 VForm.validate() 拦截，不发送请求也不崩溃
    const basicSaveBtn = screen.getAllByRole('button', { name: '保存' })[0]
    await fireEvent.click(basicSaveBtn)
    expect(mocks.apiPost).not.toHaveBeenCalledWith('system/env', expect.anything())

    // 打开高级设置，在日志 Tab 填入非法大小 0，切回系统 Tab 点击保存应跨 Tab 拦截并弹 toast.error
    await fireEvent.click(screen.getByRole('button', { name: /高级设置/ }))
    const dialog = await screen.findByRole('dialog')
    await fireEvent.click(within(dialog).getByRole('tab', { name: /日志/ }))
    const maxFileSizeInput = within(dialog).getByLabelText('日志文件最大容量(MB)')
    await fireEvent.update(maxFileSizeInput, '0')
    await fireEvent.click(within(dialog).getByRole('tab', { name: /系统/ }))
    await fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))

    await waitFor(() => {
      expect(mocks.toastError).toHaveBeenCalled()
    })
    expect(mocks.apiPost).not.toHaveBeenCalledWith('system/env', expect.anything())
  })

  it('回显 RECOGNIZE_SOURCE 配置并在保存高级设置后提交且同步刷新 globalSettingsStore', async () => {
    await renderWithProviders(AccountSettingSystem, {
      stubActions: false,
      initialState: {
        globalSettings: {
          data: { RECOGNIZE_SOURCE: 'douban' },
          initialized: true,
        },
      },
      global: {
        stubs: {
          VDialogCloseBtn: {
            emits: ['click'],
            template: '<button type="button" aria-label="关闭" @click="$emit(`click`)" />',
          },
          VSelect: {
            props: ['modelValue', 'label', 'items'],
            emits: ['update:modelValue'],
            template: `
              <label>
                <span>{{ label }}</span>
                <select
                  :aria-label="label"
                  :value="modelValue"
                  @change="$emit('update:modelValue', $event.target.value)"
                >
                  <option v-for="item in items" :key="item.value" :value="item.value">{{ item.title }}</option>
                </select>
              </label>
            `,
          },
        },
      },
    })

    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('system/env'))
    await fireEvent.click(screen.getByRole('button', { name: /高级设置/ }))

    const dialog = await screen.findByRole('dialog')
    await fireEvent.click(within(dialog).getByRole('tab', { name: /媒体/ }))

    const mediaPane = dialog.querySelector('[data-advanced-tab="media"]') as HTMLElement
    const sourceSelect = within(mediaPane).getByLabelText('识别数据源') as HTMLSelectElement
    expect(sourceSelect.value).toBe('douban')

    await fireEvent.update(sourceSelect, 'themoviedb')
    await fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))

    await waitFor(() => {
      expect(mocks.apiPost).toHaveBeenCalledWith(
        'system/env',
        expect.objectContaining({
          RECOGNIZE_SOURCE: 'themoviedb',
        }),
      )
    })

    const globalSettingsStore = useGlobalSettingsStore()
    await waitFor(() => {
      expect(globalSettingsStore.globalSettings.RECOGNIZE_SOURCE).toBe('themoviedb')
    })
  })

  it('blocks saving TRANSFER_THREADS <= 0 and opens downloader dialog directly on add, keeping it open on save failure without refetching', async () => {
    const wrapper = defineComponent({
      components: { AccountSettingSystem, SharedDialogHost },
      template: '<div><AccountSettingSystem /><SharedDialogHost /></div>',
    })
    await renderWithProviders(wrapper, {
      global: {
        stubs: {
          VDialogCloseBtn: {
            emits: ['click'],
            template: '<button type="button" aria-label="关闭" @click="$emit(`click`)" />',
          },
        },
      },
    })

    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('system/env'))
    await fireEvent.click(screen.getByRole('button', { name: /高级设置/ }))
    const dialog = await screen.findByRole('dialog')

    await fireEvent.click(within(dialog).getByRole('tab', { name: /实验室/ }))
    const threadsInput = within(dialog).getByLabelText(/整理线程数|整理并发|TRANSFER_THREADS/) as HTMLInputElement
    await fireEvent.update(threadsInput, '0')
    await fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalled())
    expect(mocks.apiPost).not.toHaveBeenCalledWith('system/env', expect.anything())

    // 取消关闭高级设置弹窗
    await fireEvent.click(within(dialog).getByRole('button', { name: '取消' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    // 下载器与媒体服务器卡片已移除冗余外层保存按钮；点击「添加下载器」直接弹配置弹窗并直接提交
    const downloaderCard = screen.getByText('下载器').closest('.v-card') as HTMLElement
    expect(within(downloaderCard).queryByRole('button', { name: '保存' })).not.toBeInTheDocument()

    const downloaderGetsBefore = mocks.apiGet.mock.calls.filter(c => c[0] === 'system/setting/Downloaders').length
    mocks.apiPost.mockResolvedValueOnce({ success: false, message: '下载器保存被拒绝' })
    await fireEvent.click(within(downloaderCard).getByRole('button', { name: /添加下载器/ }))
    await fireEvent.click(await screen.findByText('Qbittorrent', { selector: '.v-list-item-title' }))

    const dlDialog = await screen.findByRole('dialog')
    await fireEvent.click(within(dlDialog).getByRole('button', { name: '保存' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('下载器保存被拒绝'))
    // 失败时弹窗保持打开且不重新拉取远端列表
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    const downloaderGetsAfter = mocks.apiGet.mock.calls.filter(c => c[0] === 'system/setting/Downloaders').length
    expect(downloaderGetsAfter).toBe(downloaderGetsBefore)

    // 再次保存成功后关闭弹窗并提交自动设定的默认下载器
    const dlSaveBtn = within(dlDialog).getByRole('button', { name: '保存' })
    await waitFor(() => expect(dlSaveBtn).not.toBeDisabled())
    mocks.apiPost.mockResolvedValueOnce({ success: true })
    await fireEvent.click(dlSaveBtn)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(mocks.apiPost).toHaveBeenLastCalledWith('system/setting/Downloaders', [
      expect.objectContaining({
        name: '下载器1',
        type: 'qbittorrent',
        enabled: true,
        default: true,
      }),
    ])
  })

  it('加载包含 v3 music_* 与不兼容策略的 ScrapingSwitchs 时自动过滤并规范化，保存不回写脏键', async () => {
    mocks.apiGet.mockImplementation((endpoint: string) => {
      if (endpoint === 'system/setting/Downloaders') return Promise.resolve({ data: { value: [] } })
      if (endpoint === 'system/setting/MediaServers') return Promise.resolve({ data: { value: [] } })
      if (endpoint === 'system/setting/ScrapingSwitchs') {
        return Promise.resolve({
          success: true,
          data: {
            value: {
              movie_nfo: 'overwrite',
              movie_poster: 'upgrade',
              tv_nfo: false,
              episode_thumb: '仅缺失',
              music_nfo: 'missingOnly',
              music_poster: 'missingOnly',
              music_lyrics: 'upgrade',
            },
          },
        })
      }
      if (endpoint === 'system/env') {
        return Promise.resolve({
          success: true,
          data: {
            DB_TYPE: 'sqlite',
            GLOBAL_IMAGE_CACHE: false,
            RECOGNIZE_SOURCE: 'douban',
            RUST_ACCEL_AVAILABLE: true,
            RUST_ACCEL: false,
          },
        })
      }
      return Promise.resolve({ success: true, data: {} })
    })

    await renderWithProviders(AccountSettingSystem, {
      global: {
        stubs: {
          VDialogCloseBtn: {
            emits: ['click'],
            template: '<button type="button" aria-label="关闭" @click="$emit(`click`)" />',
          },
        },
      },
    })

    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('system/setting/ScrapingSwitchs'))
    await fireEvent.click(screen.getByRole('button', { name: /高级设置/ }))
    const dialog = await screen.findByRole('dialog')
    await fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))

    await waitFor(() => {
      expect(mocks.apiPost).toHaveBeenCalledWith('system/setting/ScrapingSwitchs', expect.any(Object))
    })

    const scrapingCall = mocks.apiPost.mock.calls.find(call => call[0] === 'system/setting/ScrapingSwitchs')
    expect(scrapingCall).toBeDefined()
    const submitted = scrapingCall![1] as Record<string, string>
    expect(submitted).not.toHaveProperty('music_nfo')
    expect(submitted).not.toHaveProperty('music_poster')
    expect(submitted).not.toHaveProperty('music_lyrics')
    expect(submitted.movie_nfo).toBe('overwrite')
    expect(submitted.movie_poster).toBe('missingOnly')
    expect(submitted.tv_nfo).toBe('skip')
    expect(submitted.episode_thumb).toBe('missingOnly')
  })
})
