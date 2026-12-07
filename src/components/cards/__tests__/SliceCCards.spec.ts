import type { Context, MediaServerConf, Person, StorageConf } from '@/api/types'
import FilterRuleCard from '@/components/cards/FilterRuleCard.vue'
import MediaInfoCard from '@/components/cards/MediaInfoCard.vue'
import MediaServerCard from '@/components/cards/MediaServerCard.vue'
import PersonCard from '@/components/cards/PersonCard.vue'
import PluginMixedSortCard from '@/components/cards/PluginMixedSortCard.vue'
import StorageCard from '@/components/cards/StorageCard.vue'
import { fireEvent, screen, waitFor } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { renderWithProviders } from '@tests/support/render'
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  openSharedDialog: vi.fn(),
  routerPush: vi.fn(),
}))

vi.mock('@/api', () => ({
  default: {
    get: (...args: unknown[]) => mocks.apiGet(...args),
  },
}))

vi.mock('@/composables/useSharedDialog', () => ({
  openSharedDialog: (...args: unknown[]) => mocks.openSharedDialog(...args),
}))

vi.mock('@/router', () => ({
  default: { push: (...args: unknown[]) => mocks.routerPush(...args) },
}))

vi.mock('@/@core/utils/image', () => ({
  getDominantColor: vi.fn().mockResolvedValue('#3b82f6'),
  imageLoadHandler: vi.fn(),
  calculateImageUrl: vi.fn((url: string) => url),
}))

describe('Slice C card components', () => {
  beforeEach(() => {
    mocks.apiGet.mockReset()
    mocks.openSharedDialog.mockReset()
    mocks.routerPush.mockReset()
  })

  it('MediaInfoCard renders safely when context.meta_info is undefined and displays applied words title via i18n', async () => {
    const partialContext = {} as Context
    const { rerender } = await renderWithProviders(MediaInfoCard, { props: { context: partialContext } })

    expect(screen.getByText('识别失败，无法识别到有效信息')).toBeInTheDocument()

    await rerender({
      context: {
        meta_info: {
          name: '示例剧集',
          org_string: 'raw-title',
          apply_words: ['替换规则 A'],
          content_variant: 'Plus',
        },
      } as Context,
    })

    expect(screen.getByText('识别词应用详情')).toBeInTheDocument()
    expect(screen.getByTestId('media-info-content-variant')).toHaveTextContent('变体：Plus')

    await rerender({
      context: {
        meta_info: {
          name: '示例剧集',
          org_string: 'raw-title',
          apply_words: [] as string[],
          content_variant: '',
        },
      } as Context,
    })

    expect(screen.queryByTestId('media-info-content-variant')).not.toBeInTheDocument()
  })

  it('FilterRuleCard binds rules via :model-value instead of mutating readonly props with v-model', async () => {
    const source = readFileSync('src/components/cards/FilterRuleCard.vue', 'utf8')
    expect(source).not.toContain('v-model="props.rules"')
    expect(source).toContain(':model-value="props.rules"')

    const { emitted } = await renderWithProviders(FilterRuleCard, {
      props: { pri: '1', rules: [], custom_rules: [{ id: 'r1', name: '中字' } as never] },
    })
    await fireEvent.click(screen.getByRole('button', { name: '删除' }))
    expect(emitted().close).toHaveLength(1)
  })

  it('FilterRuleCard merges include/exclude into single-row toggles and flips chip mode without overlap', async () => {
    const { emitted, rerender } = await renderWithProviders(FilterRuleCard, {
      props: {
        pri: '1',
        rules: [' DVP8 ', ' !DVP5 '],
        custom_rules: [{ id: 'myCustom', name: '我的自定' } as never],
      },
    })

    // 已选 chip 正确展示包含与排除标签
    expect(screen.getByText('效果: 杜比视界 P8')).toBeInTheDocument()
    expect(screen.getByText('排除: 杜比视界 P5')).toBeInTheDocument()

    // 原地翻转第一个 chip（包含 -> 排除）
    const flipButtons = screen.getAllByRole('button', { name: '点击切换包含/排除' })
    await fireEvent.click(flipButtons[0])
    expect(emitted().changed.at(-1)).toEqual(['1', [' !DVP8 ', ' !DVP5 ']])

    // 同步新 props 后展开下拉菜单：每条规则仅占一行，不再拆分独立"排除: xxx"行
    await rerender({
      pri: '1',
      rules: [' !DVP8 ', ' !DVP5 '],
      custom_rules: [{ id: 'myCustom', name: '我的自定' } as never],
    })
    const user = userEvent.setup()
    await user.click(screen.getByLabelText('规则'))

    const options = await screen.findAllByRole('option')
    // 25 条内置单行 + 1 条自定义规则 = 26 行（原拆行版为 45 行）
    expect(options).toHaveLength(26)

    // 点击「包含 效果: 杜比视界 P5」互斥切换为包含态
    await user.click(screen.getByRole('button', { name: '包含 效果: 杜比视界 P5' }))
    expect(emitted().changed.at(-1)).toEqual(['1', [' !DVP8 ', ' DVP5 ']])

    // 点击「排除 我的自定」支持自定义规则直接排除
    await user.click(screen.getByRole('button', { name: '排除 我的自定' }))
    expect(emitted().changed.at(-1)).toEqual(['1', [' !DVP8 ', ' !DVP5 ', '!myCustom']])

    // 搜索英文规则 ID "dvp5" 可精准过滤到对应单行
    await user.type(screen.getByLabelText('规则'), 'dvp5')
    const filteredOptions = await screen.findAllByRole('option')
    expect(filteredOptions).toHaveLength(1)
    expect(filteredOptions[0].textContent).toContain('效果: 杜比视界 P5')
  })

  it('PluginMixedSortCard exposes accessible remove-from-folder button with touch visibility and non-top-right placement', async () => {
    const source = readFileSync('src/components/cards/PluginMixedSortCard.vue', 'utf8')
    expect(source).toContain('@media (hover: none), (pointer: coarse)')
    expect(source).not.toContain(':global(')
    expect(source).toContain('inset-block-end:')

    const { emitted } = await renderWithProviders(PluginMixedSortCard, {
      props: {
        item: {
          type: 'plugin',
          id: 'DemoPlugin',
          order: 0,
          data: { id: 'DemoPlugin', plugin_name: '测试插件', plugin_version: '1.0' },
        },
        showRemoveButton: true,
        sortable: false,
      },
      global: {
        stubs: {
          PluginCard: { template: '<div data-testid="plugin-card" />' },
        },
      },
    })

    const btn = screen.getByRole('button', { name: '移出文件夹' })
    expect(btn).toHaveAttribute('title', '移出文件夹')
    await fireEvent.click(btn)
    expect(emitted().removeFromFolder).toEqual([['DemoPlugin']])
  })

  it('PersonCard reactively updates displayed name and route query when props.person changes', async () => {
    const personA: Person = { id: 101, name: '演员甲', character: '主角', source: 'themoviedb' }
    const personB: Person = { id: 202, name: '演员乙', character: '配角', source: 'douban' }

    const { container, rerender } = await renderWithProviders(PersonCard, {
      props: { person: personA },
      initialState: { globalSettings: { data: { GLOBAL_IMAGE_CACHE: false, TMDB_IMAGE_DOMAIN: 'image.tmdb.org' } } },
    })
    expect(screen.getByText('演员甲')).toBeInTheDocument()

    await rerender({ person: personB })
    expect(screen.getByText('演员乙')).toBeInTheDocument()
    expect(screen.getByText('配角')).toBeInTheDocument()

    await fireEvent.click(container.querySelector('.v-card')!)
    expect(mocks.routerPush).toHaveBeenCalledWith({
      path: '/person',
      query: { personid: 202, source: 'douban' },
    })
  })

  it('MediaServerCard reloads server statistics when configuration changes', async () => {
    mocks.apiGet.mockResolvedValue({ movie_count: 120, tv_count: 45, user_count: 3 })
    const serverDisabled: MediaServerConf = { name: 'EmbyHome', type: 'emby', enabled: false, config: {} }
    const serverEnabled: MediaServerConf = {
      name: 'EmbyHome',
      type: 'emby',
      enabled: true,
      config: { host: 'http://emby:8096' },
    }

    const { rerender } = await renderWithProviders(MediaServerCard, {
      props: { mediaserver: serverDisabled, mediaservers: [serverDisabled] },
    })
    expect(mocks.apiGet).not.toHaveBeenCalled()

    await rerender({ mediaserver: serverEnabled, mediaservers: [serverEnabled] })
    await waitFor(() =>
      expect(mocks.apiGet).toHaveBeenCalledWith('dashboard/statistic', { params: { name: 'EmbyHome' } }),
    )
    expect(await screen.findByText('120')).toBeInTheDocument()
  })

  it('StorageCard reloads storage usage when configuration becomes ready', async () => {
    mocks.apiGet.mockResolvedValue({ total: 1000, available: 400 })
    const unconfigured: StorageConf = { name: '阿里云盘', type: 'alipan', config: {} }
    const configured: StorageConf = { name: '阿里云盘', type: 'alipan', config: { refreshToken: 'token-1' } }

    const { rerender } = await renderWithProviders(StorageCard, {
      props: { storage: unconfigured },
    })
    expect(mocks.apiGet).not.toHaveBeenCalled()

    await rerender({ storage: configured })
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('storage/usage/alipan'))
    expect(await screen.findByText('60%')).toBeInTheDocument()
  })
})
