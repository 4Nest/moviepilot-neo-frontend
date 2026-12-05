import { fireEvent, screen, waitFor } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { renderWithProviders } from '@tests/support/render'
import {
  clearStoredSearchSelection,
  decodeSearchRuleGroupsParam,
  encodeSearchRuleGroupsParam,
  loadStoredSearchSelection,
  normalizeSearchMediaType,
  saveStoredSearchSelection,
} from '@/composables/useSearchSelection'

const apiGetMock = vi.hoisted(() => vi.fn())

vi.mock('@/api', () => ({
  default: {
    get: apiGetMock,
  },
}))

import SearchSiteDialog from '@/components/dialog/SearchSiteDialog.vue'

const DialogCloseBtn = defineComponent({
  name: 'VDialogCloseBtn',
  emits: ['click'],
  setup(_, { emit }) {
    return () => h('button', { type: 'button', onClick: () => emit('click') }, 'close')
  },
})

const mockSites = [
  { id: 1, name: 'AlphaSite', domain: 'a.com', url: 'https://a.com', is_active: true },
  { id: 2, name: 'BetaSite', domain: 'b.com', url: 'https://b.com', is_active: true },
] as unknown as never[]

describe('useSearchSelection & SearchSiteDialog', () => {
  beforeEach(() => {
    clearStoredSearchSelection()
    apiGetMock.mockReset()
    apiGetMock.mockImplementation((url: string) => {
      if (url === 'system/setting/public/UserFilterRuleGroups') {
        return Promise.resolve({
          data: {
            value: [
              { name: '电影优先', rule_string: '4K > 1080P', media_type: '电影' },
              { name: '剧集通用', rule_string: '1080P', media_type: '电视剧' },
              { name: '全类型兜底', rule_string: 'WEB-DL', media_type: '' },
            ],
          },
        })
      }
      if (url === 'system/setting/public/CustomFilterRules') {
        return Promise.resolve({
          data: {
            value: [
              { id: 'BDRip', name: '蓝光压制', include: 'BDRip' },
              { id: 'HQ', name: '高质量', include: 'REMUX' },
            ],
          },
        })
      }
      if (url === 'system/setting/public/SearchFilterRuleGroups') {
        return Promise.resolve({
          data: {
            value: ['电影优先'],
          },
        })
      }
      return Promise.resolve({ data: { value: [] } })
    })
  })

  it('encodes and decodes default, none, and custom rule group + single rule selections', () => {
    expect(encodeSearchRuleGroupsParam({ ruleMode: 'default', ruleGroups: ['电影优先'], customRules: ['BDRip'] })).toBe(
      undefined,
    )
    expect(encodeSearchRuleGroupsParam({ ruleMode: 'none', ruleGroups: [], customRules: [] })).toBe('__none__')
    expect(encodeSearchRuleGroupsParam({ ruleMode: 'custom', ruleGroups: ['电影优先'], customRules: ['BDRip'] })).toBe(
      '电影优先,rule:BDRip',
    )
    expect(encodeSearchRuleGroupsParam({ ruleMode: 'custom', ruleGroups: [], customRules: [] })).toBe(undefined)

    expect(decodeSearchRuleGroupsParam('')).toEqual({ ruleMode: 'default', ruleGroups: [], customRules: [] })
    expect(decodeSearchRuleGroupsParam('__none__')).toEqual({ ruleMode: 'none', ruleGroups: [], customRules: [] })
    expect(decodeSearchRuleGroupsParam('电影优先,rule:BDRip')).toEqual({
      ruleMode: 'custom',
      ruleGroups: ['电影优先'],
      customRules: ['BDRip'],
    })
    expect(normalizeSearchMediaType('movie')).toBe('电影')
    expect(normalizeSearchMediaType('tv')).toBe('电视剧')
    expect(normalizeSearchMediaType('')).toBe('')
  })

  it('applies temporary rule overrides for one search without polluting persisted defaults unless remembered', async () => {
    const onSearch = vi.fn()
    const { unmount } = await renderWithProviders(SearchSiteDialog, {
      global: { components: { VDialogCloseBtn: DialogCloseBtn } },
      props: {
        modelValue: true,
        sites: mockSites,
        selected: [1],
        onSearch,
      },
    })

    // 在站点页快捷规则条一键切换到「不过滤」，不勾选「记住规则」
    const quickNoFilter = screen.getAllByRole('button', { name: '不过滤' })[0]
    await fireEvent.click(quickNoFilter)
    await fireEvent.click(screen.getByRole('button', { name: '搜索' }))

    expect(onSearch).toHaveBeenCalledWith([1], '__none__')
    // 默认仅本次生效，不污染持久规则模式
    expect(loadStoredSearchSelection()).toEqual({
      sites: [1],
      ruleMode: 'default',
      ruleGroups: [],
      customRules: [],
      rememberRules: false,
    })

    unmount()

    // 再次打开弹窗并勾选「记住规则」后持久化自定义规则
    const onSearchRemember = vi.fn()
    await renderWithProviders(SearchSiteDialog, {
      global: { components: { VDialogCloseBtn: DialogCloseBtn } },
      props: {
        modelValue: true,
        sites: mockSites,
        selected: [1],
        onSearch: onSearchRemember,
      },
    })

    await fireEvent.click(screen.getByRole('tab', { name: /过滤规则/ }))
    await fireEvent.click(screen.getByRole('button', { name: '自定义' }))
    await waitFor(() => {
      expect(screen.getByText('蓝光压制')).toBeInTheDocument()
    })

    // 一键载入默认规则 + 追加自定义单条规则，显示串行顺序编号 1 / 2
    await fireEvent.click(screen.getByRole('button', { name: '载入默认规则' }))
    await fireEvent.click(screen.getByText('蓝光压制'))

    // 确认底部使用无框开关胶囊且无裸原生 checkbox 或重复的「（仅本次）」后缀
    expect(document.querySelector('input[type="checkbox"]')).toBeNull()
    expect(screen.queryByText(/（仅本次）/)).not.toBeInTheDocument()

    const rememberSwitch = screen.getByRole('switch', { name: '记住规则' })
    expect(rememberSwitch).toHaveAttribute('aria-checked', 'false')
    await fireEvent.click(rememberSwitch)
    expect(rememberSwitch).toHaveAttribute('aria-checked', 'true')
    await fireEvent.click(screen.getByRole('button', { name: '搜索' }))

    expect(onSearchRemember).toHaveBeenCalledWith([1], '电影优先,rule:BDRip')
    expect(loadStoredSearchSelection()).toEqual({
      sites: [1],
      ruleMode: 'custom',
      ruleGroups: ['电影优先'],
      customRules: ['BDRip'],
      rememberRules: true,
    })
  })

  it('sorts applicable rule groups first and marks mismatched media_type groups when mediaType is provided', async () => {
    const onSearch = vi.fn()
    await renderWithProviders(SearchSiteDialog, {
      global: { components: { VDialogCloseBtn: DialogCloseBtn } },
      props: {
        modelValue: true,
        sites: mockSites,
        selected: [1],
        mediaType: '电视剧',
        onSearch,
      },
    })

    await waitFor(() => {
      // 快捷规则条在搜电视剧时仅展示适用规则组，不混入纯电影规则组
      expect(screen.getByRole('button', { name: '剧集通用' })).toBeInTheDocument()
    })
    expect(screen.queryByRole('button', { name: '电影优先' })).not.toBeInTheDocument()

    // 切到自定义页可看到全部规则组，其中电影规则组被标注「仅电影」并柔化
    await fireEvent.click(screen.getByRole('tab', { name: /过滤规则/ }))
    await fireEvent.click(screen.getByRole('button', { name: '自定义' }))
    await waitFor(() => {
      expect(screen.getByText('仅电影')).toBeInTheDocument()
    })

    // 通过快捷规则条直接选中剧集通用并搜索
    await fireEvent.click(screen.getByRole('tab', { name: /站点/ }))
    await fireEvent.click(screen.getByRole('button', { name: '剧集通用' }))
    await fireEvent.click(screen.getByRole('button', { name: '搜索' }))
    expect(onSearch).toHaveBeenCalledWith([1], '剧集通用')
  })

  it('restores remembered selection and resets to defaults when clicking restore default', async () => {
    saveStoredSearchSelection({
      sites: [2],
      ruleMode: 'none',
      ruleGroups: [],
      customRules: [],
      rememberRules: true,
    })
    const onSearch = vi.fn()
    await renderWithProviders(SearchSiteDialog, {
      global: { components: { VDialogCloseBtn: DialogCloseBtn } },
      props: {
        modelValue: true,
        sites: mockSites,
        selected: [1],
        onSearch,
      },
    })

    await fireEvent.click(screen.getByRole('button', { name: '恢复默认' }))
    await fireEvent.click(screen.getByRole('button', { name: '搜索' }))
    expect(onSearch).toHaveBeenCalledWith([1], undefined)
  })
})
