import SubscribeAutoFillSetting from '@/views/setting/SubscribeAutoFillSetting.vue'
import { renderWithProviders } from '@tests/support/render'
import { fireEvent, screen, waitFor } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  confirm: vi.fn(),
}))

vi.mock('@/api', async importOriginal => {
  const actual = await importOriginal<typeof import('@/api')>()
  return {
    ...actual,
    default: {
      get: (...args: unknown[]) => mocks.apiGet(...args),
      post: (...args: unknown[]) => mocks.apiPost(...args),
    },
  }
})

vi.mock('vue-toastification', () => ({
  useToast: () => ({ success: mocks.toastSuccess, error: mocks.toastError }),
}))

vi.mock('@/composables/useConfirm', () => ({
  useConfirm: () => mocks.confirm,
}))

const storedRules = [
  {
    id: 'r1',
    enabled: true,
    type: '电视剧',
    categories: ['日番'],
    include: 'ADWeb',
    sites: [3],
    resolution: '1080[pi]|x1080',
  },
]

function mockApi(rules: unknown[] = storedRules, backfill: string[] = ['include']) {
  mocks.apiGet.mockImplementation((url: string) => {
    const responses: Record<string, unknown> = {
      'system/setting/SubscribeCategoryRules': { success: true, data: { value: rules } },
      'system/setting/SubscribeDownloadBackfill': { success: true, data: { value: backfill } },
      'media/category/config': { success: true, data: { movie: { 动画电影: {} }, tv: { 日番: {}, 国漫: {} } } },
      'site/rss': [
        { id: 3, name: '观众', is_active: true },
        { id: 4, name: '停用站点', is_active: false },
      ],
      'system/setting/UserFilterRuleGroups': { success: true, data: { value: [{ name: '日番规则' }] } },
      'download/clients': [{ name: 'qb' }],
      'system/setting/public/Directories': {
        success: true,
        data: { value: [{ download_path: '/downloads/anime', name: '动漫目录', storage: 'local' }] },
      },
    }
    return Promise.resolve(responses[url])
  })
  mocks.apiPost.mockResolvedValue({ success: true })
}

function postedRules() {
  const call = mocks.apiPost.mock.calls.filter(([url]) => url === 'system/setting/SubscribeCategoryRules').at(-1)
  return call?.[1]
}

describe('SubscribeAutoFillSetting', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('shows each rule as a card with its override tags', async () => {
    mockApi()
    await renderWithProviders(SubscribeAutoFillSetting)

    const card = await screen.findByTestId('category-rule')
    expect(card.textContent).toContain('日番')
    expect(card.textContent).toContain('1080p')
    expect(card.textContent).toContain('包含 ADWeb')
    expect(card.textContent).toContain('观众')
  })

  it('saves immediately when a rule is edited in the dialog and confirmed', async () => {
    mockApi([{ ...storedRules[0], exclude: '', filter_groups: [] }])
    await renderWithProviders(SubscribeAutoFillSetting)

    await fireEvent.click(await screen.findByTestId('category-rule'))
    await fireEvent.update(await screen.findByLabelText('排除'), 'Dub')
    await fireEvent.click(screen.getByRole('button', { name: /确认/ }))

    await waitFor(() => expect(postedRules()).toBeDefined())
    expect(postedRules()).toEqual([{ ...storedRules[0], exclude: 'Dub' }])
  })

  it('saves backfill fields as soon as they are toggled', async () => {
    mockApi()
    await renderWithProviders(SubscribeAutoFillSetting)
    await screen.findByTestId('category-rule')

    await fireEvent.click(screen.getByText('流媒体平台'))

    await waitFor(() =>
      expect(mocks.apiPost).toHaveBeenCalledWith('system/setting/SubscribeDownloadBackfill', ['include', 'web_source']),
    )

    await fireEvent.click(screen.getByText('站点'))

    await waitFor(() =>
      expect(mocks.apiPost).toHaveBeenCalledWith('system/setting/SubscribeDownloadBackfill', [
        'include',
        'web_source',
        'sites',
      ]),
    )
  })

  it('requires at least one category before adding a rule', async () => {
    mockApi([])
    await renderWithProviders(SubscribeAutoFillSetting)

    await fireEvent.click(await screen.findByRole('button', { name: /添加规则/ }))
    await fireEvent.click(await screen.findByRole('button', { name: /确认/ }))

    expect(mocks.toastError).toHaveBeenCalledWith('启用的规则需要至少选择一个二级分类')
    expect(mocks.apiPost).not.toHaveBeenCalled()
  })

  it('deletes a rule after confirmation', async () => {
    mockApi()
    mocks.confirm.mockResolvedValue(true)
    await renderWithProviders(SubscribeAutoFillSetting)

    await fireEvent.click(await screen.findByTestId('category-rule'))
    await fireEvent.click(await screen.findByRole('button', { name: '删除' }))

    await waitFor(() => expect(postedRules()).toEqual([]))
    expect(mocks.confirm).toHaveBeenCalled()
  })

  it('disables confirm button while rule save request is in flight', async () => {
    mockApi()
    let resolveSave!: (val: unknown) => void
    mocks.apiPost.mockImplementation(
      () =>
        new Promise(resolve => {
          resolveSave = resolve
        }),
    )

    await renderWithProviders(SubscribeAutoFillSetting)
    await fireEvent.click(await screen.findByTestId('category-rule'))

    const confirmBtn = await screen.findByRole('button', { name: /确认/ })
    await fireEvent.click(confirmBtn)
    await waitFor(() => expect(confirmBtn).toBeDisabled())

    resolveSave({ success: true })
    await waitFor(() => {
      expect(confirmBtn).not.toBeDisabled()
      expect(document.body.querySelector('.v-dialog.v-overlay--active')).toBeNull()
    })
  })

  it('rolls back local rules and backfill fields when toggleRule, confirmDraft, deleteDraft, moveDraft, or saveBackfill fails', async () => {
    const twoRules = [
      { ...storedRules[0], id: 'r1', categories: ['日番'] },
      { ...storedRules[0], id: 'r2', categories: ['国漫'] },
    ]
    mockApi(twoRules, ['include'])
    mocks.confirm.mockResolvedValue(true)
    mocks.apiPost.mockResolvedValue({ success: false, message: '保存拒绝' })
    await renderWithProviders(SubscribeAutoFillSetting)

    const cards = await screen.findAllByTestId('category-rule')
    expect(cards).toHaveLength(2)

    // 1. deleteDraft 失败后不移除首条规则，再点删除仍指向原首条不会误删第二条
    await fireEvent.click(cards[0])
    await fireEvent.click(await screen.findByRole('button', { name: '删除' }))
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('保存拒绝'))
    expect(screen.getAllByTestId('category-rule')).toHaveLength(2)
    expect(screen.getAllByTestId('category-rule')[0].textContent).toContain('日番')

    // 2. moveDraft 失败后顺序与索引完整回滚
    await fireEvent.click(screen.getByRole('button', { name: '下移' }))
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledTimes(2))
    expect(screen.getAllByTestId('category-rule')[0].textContent).toContain('日番')

    // 3. confirmDraft 失败后不覆写本地规则且不关闭弹窗
    await fireEvent.update(screen.getByLabelText('包含'), 'ModifiedGroup')
    await fireEvent.click(screen.getByRole('button', { name: /确认/ }))
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledTimes(3))
    expect(screen.getAllByTestId('category-rule')[0].textContent).toContain('ADWeb')

    // 4. 关闭弹窗测试 toggleRule 失败回滚
    await fireEvent.click(screen.getByRole('button', { name: /取消/ }))
    const switchInput = screen.getAllByRole('checkbox')[0] as HTMLInputElement
    expect(switchInput.checked).toBe(true)
    await fireEvent.click(switchInput)
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledTimes(4))
    await waitFor(() => expect(switchInput.checked).toBe(true))

    // 5. saveBackfill 失败回滚
    await fireEvent.click(screen.getByText('流媒体平台'))
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledTimes(5))
    expect(screen.getByTestId('web-source-include-note')).toHaveTextContent('共用「包含」字段')
  })

  it('trims blank save_path via download directory combobox and refreshes options when active toggles back to true', async () => {
    mockApi([{ ...storedRules[0], save_path: '   ', sites: [3, 4, 99] }])
    const { rerender } = await renderWithProviders(SubscribeAutoFillSetting, { props: { active: false } })
    const card = await screen.findByTestId('category-rule')
    // 停用与移除站点在规则卡片中展示友好提示而非裸数字
    expect(card.textContent).toContain('停用站点（已停用）')
    expect(card.textContent).toContain('已停用/移除站点 #99')

    await fireEvent.click(card)
    const savePathInput = await screen.findByLabelText('保存路径')
    await fireEvent.update(savePathInput, '   ')
    await fireEvent.click(screen.getByRole('button', { name: /确认/ }))
    await waitFor(() => expect(postedRules()).toBeDefined())
    expect((postedRules() as Record<string, unknown>[])[0]).not.toHaveProperty('save_path')

    const siteCallsBefore = mocks.apiGet.mock.calls.filter(([url]) => url === 'site/rss').length
    await rerender({ active: true })
    await waitFor(() => {
      const siteCallsAfter = mocks.apiGet.mock.calls.filter(([url]) => url === 'site/rss').length
      expect(siteCallsAfter).toBeGreaterThan(siteCallsBefore)
    })
  })

  it('disables browser autofill and surfaces custom option values in rule dialog', async () => {
    mockApi([{ ...storedRules[0], resolution: '4K', effect: 'HDRVivid' }])
    await renderWithProviders(SubscribeAutoFillSetting)

    await fireEvent.click(await screen.findByTestId('category-rule'))
    const includeInput = await screen.findByLabelText('包含')
    expect(includeInput).toHaveAttribute('autocomplete', 'off')
    expect(screen.getByLabelText('排除')).toHaveAttribute('autocomplete', 'off')
    expect(document.querySelector('.auto-fill-dialog__form')).toHaveAttribute('autocomplete', 'off')
    expect(document.body.textContent).toContain('4K（自定义）')
    expect(document.body.textContent).toContain('HDRVivid（自定义）')
  })

  it('surfaces invalid categories/filter_groups, custom enums/downloaders, non-RssSites names, trimmed values, and anti-autofill attributes in cards and dialog', async () => {
    mocks.apiGet.mockImplementation((url: string) => {
      const responses: Record<string, unknown> = {
        'system/setting/SubscribeCategoryRules': {
          success: true,
          data: {
            value: [
              {
                id: 'r-dirty',
                enabled: true,
                type: '电视剧',
                categories: ['日番', '已删旧分类', ''],
                resolution: ' 4K ',
                quality: ' BDRip ',
                effect: ' HDRVivid ',
                downloader: ' deleted-qb ',
                sites: ['3', 5, null, 999],
                filter_groups: [' 日番规则 ', '', null, '已删规则组'],
              },
            ],
          },
        },
        'system/setting/SubscribeDownloadBackfill': { success: true, data: { value: [] } },
        'media/category/config': { success: true, data: { movie: { 动画电影: {} }, tv: { 日番: {}, 国漫: {} } } },
        'site/rss': [{ id: 3, name: '观众', is_active: true }],
        'site/': [
          { id: 3, name: '观众', is_active: true },
          { id: 5, name: '非RSS启用站', is_active: true },
        ],
        'system/setting/UserFilterRuleGroups': { success: true, data: { value: [{ name: '日番规则' }] } },
        'download/clients': [{ name: 'qb' }],
        'system/setting/public/Directories': { success: true, data: { value: [] } },
      }
      return Promise.resolve(responses[url])
    })
    mocks.apiPost.mockResolvedValue({ success: true })

    await renderWithProviders(SubscribeAutoFillSetting)

    // 规则卡片同步标注失效分类、失效规则组、自定义枚举/下载器，并展示非 RssSites 启用站点原名、过滤 null
    const card = await screen.findByTestId('category-rule')
    await waitFor(() => {
      expect(card.textContent).toContain('日番、已删旧分类（已失效）')
      expect(card.textContent).toContain('4K（自定义）')
      expect(card.textContent).toContain('BDRip（自定义）')
      expect(card.textContent).toContain('HDRVivid（自定义）')
      expect(card.textContent).toContain('deleted-qb（自定义）')
      expect(card.textContent).toContain('已删规则组（已失效）')
      expect(card.textContent).toContain('观众')
      expect(card.textContent).toContain('非RSS启用站')
      expect(card.textContent).toContain('已停用/移除站点 #999')
    })
    expect(card.textContent).not.toContain('观众（已停用）')
    expect(card.textContent).not.toContain('#null')

    // 打开编辑弹窗：失效分类/规则组与自定义选项准确回显，且表单及控件全部补齐防自动填充属性与非语义 name
    await fireEvent.click(card)
    const form = (await waitFor(() => document.querySelector('.auto-fill-dialog__form'))) as HTMLFormElement
    expect(form).toHaveAttribute('autocomplete', 'off')
    expect(form).toHaveAttribute('data-1p-ignore')
    expect(form).toHaveAttribute('data-lpignore', 'true')
    expect(form).toHaveAttribute('data-bwignore', 'true')
    expect(form).toHaveAttribute('data-form-type', 'other')

    expect(document.body.textContent).toContain('已删旧分类（已失效）')
    expect(document.body.textContent).toContain('已删规则组（已失效）')
    expect(document.body.textContent).toContain('deleted-qb（自定义）')

    for (const [label, expectedName] of [
      ['包含', 'mp-autofill-include'],
      ['排除', 'mp-autofill-exclude'],
      ['保存路径', 'mp-autofill-save-path'],
    ] as const) {
      const input = screen.getByLabelText(label)
      expect(input).toHaveAttribute('autocomplete', 'off')
      expect(input).toHaveAttribute('name', expectedName)
    }

    for (const expectedName of [
      'mp-autofill-type',
      'mp-autofill-categories',
      'mp-autofill-resolution',
      'mp-autofill-quality',
      'mp-autofill-effect',
      'mp-autofill-sites',
      'mp-autofill-filter-groups',
      'mp-autofill-downloader',
    ]) {
      const controlInput = form.querySelector<HTMLInputElement>(`input[name="${expectedName}"]`)
      expect(controlInput).not.toBeNull()
      expect(controlInput).toHaveAttribute('autocomplete', 'off')
    }

    // 确认保存时，脏数组与带空格枚举被干净规范化提交
    await fireEvent.click(screen.getByRole('button', { name: /确认/ }))
    await waitFor(() => expect(postedRules()).toBeDefined())
    expect(postedRules()).toEqual([
      {
        id: 'r-dirty',
        enabled: true,
        type: '电视剧',
        categories: ['日番', '已删旧分类'],
        resolution: '4K',
        quality: 'BDRip',
        effect: 'HDRVivid',
        downloader: 'deleted-qb',
        sites: [3, 5, 999],
        filter_groups: ['日番规则', '已删规则组'],
      },
    ])
  })
})
