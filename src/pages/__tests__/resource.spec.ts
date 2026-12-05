import type { Context, RejectedSearchItem } from '@/api/types'
import ResourcePage from '@/pages/resource.vue'
import { createSearchDiagnostics } from '@tests/support/fixtures/searchDiagnostics'
import { fireEvent, screen, waitFor } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { defineComponent, nextTick } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  keepAliveRefresh: undefined as unknown as () => Promise<void>,
  openSharedDialog: vi.fn(),
  toastError: vi.fn(),
}))

vi.mock('@/api', () => ({
  default: {
    get: (...args: unknown[]) => mocks.apiGet(...args),
    post: (...args: unknown[]) => mocks.apiPost(...args),
  },
}))

vi.mock('@/composables/useSharedDialog', () => ({
  openSharedDialog: (...args: unknown[]) => mocks.openSharedDialog(...args),
}))

vi.mock('@/composables/useKeepAliveRefresh', () => ({
  useKeepAliveRefresh: (refresh: () => Promise<void>) => {
    mocks.keepAliveRefresh = refresh
    return { refresh }
  },
}))

vi.mock('vue-toastification', () => ({
  useToast: () => ({
    error: mocks.toastError,
  }),
}))

class EventSourceFake {
  static readonly CLOSED = 2
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static instances: EventSourceFake[] = []

  readonly CLOSED = EventSourceFake.CLOSED
  readonly CONNECTING = EventSourceFake.CONNECTING
  readonly OPEN = EventSourceFake.OPEN
  readonly url: string
  readonly withCredentials = false
  onerror: ((event: Event) => void) | null = null
  onmessage: ((event: MessageEvent<string>) => void) | null = null
  onopen: ((event: Event) => void) | null = null
  readyState = EventSourceFake.CONNECTING
  closed = false

  constructor(url: string | URL) {
    this.url = String(url)
    EventSourceFake.instances.push(this)
  }

  addEventListener() {}
  dispatchEvent() {
    return true
  }
  removeEventListener() {}

  close() {
    this.closed = true
    this.readyState = EventSourceFake.CLOSED
  }

  fail() {
    this.onerror?.(new Event('error'))
  }

  message(payload: Record<string, unknown>) {
    this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(payload) }))
  }
}

interface TorrentOverrides {
  name?: string
  pageUrl?: string
  site?: string
  title?: string
}

interface SearchRouteCase {
  apiEndpoint: string
  apiParams: Record<string, string>
  displayTitle: string
  expectedPath: string
  query: Record<string, string>
  result: Context
  streamParams: Record<string, string>
}

function createTorrent(overrides: TorrentOverrides = {}): Context {
  return {
    media_info: {},
    meta_info: {
      edition: 'WEB-DL',
      name: overrides.name ?? '测试媒体',
      resource_pix: '1080p',
      resource_team: 'Team A',
      season_episode: 'S01',
      video_encode: 'H.264',
    },
    torrent_info: {
      page_url: overrides.pageUrl ?? `https://example.test/${overrides.title ?? 'torrent'}`,
      pri_order: 0,
      pubdate: '2025-01-01T00:00:00Z',
      seeders: 1,
      site_name: overrides.site ?? 'Site A',
      size: 1,
      title: overrides.title ?? '测试资源',
      volume_factor: 'FREE',
    },
  } as Context
}

function createRejectedItem(): RejectedSearchItem {
  const context = createTorrent({ name: '被过滤媒体', title: '被过滤种子', site: '过滤站点' })
  context.media_info = { title: '被过滤媒体' } as Context['media_info']
  return {
    context,
    reasons: [
      {
        code: 'include_missed',
        count: 1,
        rule_group: '默认规则',
        rule: '仅含中文字幕',
        expected: '中文字幕',
        actual: null,
      },
    ],
  }
}

const TorrentCardStub = defineComponent({
  props: {
    torrent: { type: Object, required: true },
    batchMode: Boolean,
    selected: Boolean,
  },
  emits: ['select'],
  template:
    '<article data-testid="torrent-card" :data-selected="selected" @click="$emit(\'select\')">{{ torrent.torrent_info.title }}</article>',
})

const RejectedTorrentCardStub = defineComponent({
  props: {
    item: { type: Object, required: true },
  },
  template:
    '<article data-testid="rejected-torrent-card">{{ item.context.media_info.title }} {{ item.context.torrent_info.title }}</article>',
})

const TorrentItemStub = defineComponent({
  props: {
    torrent: { type: Object, required: true },
    batchMode: Boolean,
    selected: Boolean,
  },
  emits: ['select'],
  template:
    '<article data-testid="torrent-row" :data-selected="selected" @click="$emit(\'select\')">{{ torrent.torrent_info.title }}</article>',
})

const ProgressiveCardGridStub = defineComponent({
  props: {
    items: { type: Array, required: true },
  },
  template: `
    <div>
      <template v-for="(item, index) in items" :key="index">
        <slot :item="item" :index="index" />
      </template>
    </div>
  `,
})

const TorrentFilterBarStub = defineComponent({
  props: {
    filterForm: { type: Object, required: true },
    sortField: { type: String, required: true },
    sortType: { type: String, default: 'desc' },
  },
  emits: ['update:filterForm', 'update:sortField', 'update:sortType'],
  template: `
    <section
      data-testid="torrent-filter-bar"
      :data-sites="filterForm.site.join(',')"
      :data-sort-field="sortField"
      :data-sort-type="sortType"
    >
      <button type="button" @click="$emit('update:filterForm', 'site', ['Site A'])">筛选 Site A</button>
      <button type="button" @click="$emit('update:sortField', 'size')">按体积排序</button>
      <button type="button" @click="$emit('update:sortType', 'asc')">升序</button>
    </section>
  `,
})

const NoDataFoundStub = defineComponent({
  props: {
    errorDescription: { type: String, default: '' },
    errorTitle: { type: String, default: '' },
  },
  template: '<section data-testid="no-data">{{ errorTitle }} {{ errorDescription }}</section>',
})

const PassThroughStub = defineComponent({
  template: '<div><slot /></div>',
})

const RefreshButtonStub = defineComponent({
  props: {
    disabled: Boolean,
    loading: Boolean,
  },
  emits: ['click'],
  template:
    '<button type="button" aria-label="重新搜索" :disabled="disabled || loading" @click="$emit(\'click\')"><slot /></button>',
})

const MenuStub = defineComponent({
  props: {
    modelValue: Boolean,
  },
  emits: ['update:modelValue'],
  template:
    '<div><slot name="activator" :props="{ onClick: () => $emit(\'update:modelValue\', !modelValue) }" /><div v-if="modelValue"><slot /></div></div>',
})

const pageStubs = {
  IconBtn: RefreshButtonStub,
  LoadingBanner: PassThroughStub,
  NoDataFound: NoDataFoundStub,
  ProgressiveCardGrid: ProgressiveCardGridStub,
  RejectedTorrentCard: RejectedTorrentCardStub,
  Teleport: true,
  TorrentCard: TorrentCardStub,
  TorrentFilterBar: TorrentFilterBarStub,
  TorrentItem: TorrentItemStub,
  VExpandXTransition: PassThroughStub,
  VFadeTransition: PassThroughStub,
  VMenu: MenuStub,
  VScrollToTopBtn: true,
}

async function renderResource(initialRoute: { path: string; query?: Record<string, string> } = { path: '/resource' }) {
  return renderWithProviders(ResourcePage, {
    initialRoute,
    stubActions: false,
    global: { stubs: pageStubs },
  })
}

function fabButton(label: string): HTMLElement {
  const button = document.querySelector<HTMLElement>(`button[aria-label="${label}"]`)
  if (!button) throw new Error(`未找到页面操作按钮：${label}`)
  return button
}

async function latestEventSource(expectedCount = 1) {
  await waitFor(() => expect(EventSourceFake.instances).toHaveLength(expectedCount))
  return EventSourceFake.instances[expectedCount - 1]
}

function finishStream(source: EventSourceFake, items: Context[]) {
  source.message({
    items,
    total_items: items.length,
    type: 'replace',
    value: 100,
  })
  source.message({ type: 'done' })
  source.fail()
}

async function flushAsyncWork() {
  await Promise.resolve()
  await Promise.resolve()
  await nextTick()
  await new Promise(resolve => window.setTimeout(resolve, 0))
}

const searchRouteCases: SearchRouteCase[] = [
  {
    apiEndpoint: 'search/title',
    apiParams: { keyword: '普通标题', sites: '1,2' },
    displayTitle: '普通标题结果',
    expectedPath: '/api/v1/search/title/stream',
    query: { keyword: '普通标题', sites: '1,2' },
    result: createTorrent({ title: '普通标题结果' }),
    streamParams: { keyword: '普通标题', sites: '1,2' },
  },
  {
    apiEndpoint: 'search/media/tmdb:42',
    apiParams: {
      area: 'CN',
      mtype: '电视剧',
      season: '2',
      sites: '1',
      title: '媒体标题',
      year: '2025',
    },
    displayTitle: '媒体资源结果',
    expectedPath: '/api/v1/search/media/tmdb%3A42/stream',
    query: {
      area: 'CN',
      keyword: 'tmdb:42',
      season: '2',
      sites: '1',
      title: '媒体标题',
      type: '电视剧',
      year: '2025',
    },
    result: createTorrent({ title: '媒体资源结果' }),
    streamParams: {
      area: 'CN',
      mtype: '电视剧',
      season: '2',
      sites: '1',
      title: '媒体标题',
      year: '2025',
    },
  },
]

describe('resource page search flow', () => {
  beforeEach(() => {
    EventSourceFake.instances = []
    vi.stubGlobal('EventSource', EventSourceFake)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    mocks.apiGet.mockImplementation((endpoint: string) => {
      if (endpoint === 'search/last/context') {
        return Promise.resolve({ success: true, data: { params: null, results: [] } })
      }
      throw new Error(`Unexpected GET ${endpoint}`)
    })
    mocks.apiPost.mockResolvedValue({ success: true, data: { status: 'disabled' } })
  })

  it('shows diagnostics only after the current successful terminal event', async () => {
    await renderResource({ path: '/resource', query: { keyword: '诊断测试' } })
    const source = await latestEventSource()
    source.message({ type: 'replace', items: [], diagnostics: createSearchDiagnostics(), value: 100 })
    expect(screen.queryByRole('status', { name: '本页搜索情况' })).not.toBeInTheDocument()
    source.message({ type: 'done', diagnostics: createSearchDiagnostics() })
    source.fail()
    expect(await screen.findByRole('status', { name: '本页搜索情况' })).toHaveTextContent('规则“中文字幕”未应用')
  })

  it('distinguishes an invalid rule configuration from candidates that simply do not match', async () => {
    await renderResource({ path: '/resource', query: { keyword: '旧规则搜索' } })
    const source = await latestEventSource()
    const diagnostics = createSearchDiagnostics()
    diagnostics.stage_counts = { candidates: 146, retained: 0 }
    diagnostics.warnings = [{ code: 'rule_id_invalid', rule_group: '国产剧', rule_ids: [' Pre Candidate'] }]
    source.message({ type: 'replace', stage: 'filtered', items: [], value: 100 })
    source.message({ type: 'done', stage: 'done', diagnostics })
    source.fail()
    const empty = await screen.findByTestId('no-data')
    expect(empty).toHaveTextContent('发现过滤规则配置异常')
    expect(empty).toHaveTextContent('修复规则 ID 或规则组表达式')
    expect(screen.getByRole('status', { name: '本页搜索情况' })).toHaveTextContent('Pre Candidate')
  })

  it('shows and hides rejected torrents from the terminal search event', async () => {
    const rendered = await renderResource({ path: '/resource', query: { keyword: '过滤测试' } })
    const source = await latestEventSource()
    source.message({
      type: 'done',
      diagnostics: createSearchDiagnostics(),
      rejected_items: [createRejectedItem(), { context: null, reasons: [] }],
    })
    source.fail()

    expect(await screen.findByRole('status', { name: '本页搜索情况' })).toBeInTheDocument()
    expect(screen.queryByTestId('rejected-torrent-card')).not.toBeInTheDocument()
    await fireEvent.click(screen.getByRole('button', { name: '显示过滤' }))
    expect(screen.getByRole('region', { name: '已过滤资源' })).toHaveTextContent('1 项')
    expect(screen.getByTestId('rejected-torrent-card')).toHaveTextContent('被过滤媒体 被过滤种子')
    await fireEvent.click(screen.getByRole('button', { name: '隐藏过滤' }))
    expect(screen.queryByTestId('rejected-torrent-card')).not.toBeInTheDocument()

    await fireEvent.click(screen.getByRole('button', { name: '显示过滤' }))
    expect(screen.getByTestId('rejected-torrent-card')).toBeInTheDocument()
    await rendered.router.push({ path: '/resource', query: { keyword: '下一轮搜索' } })
    const nextSource = await latestEventSource(2)
    expect(screen.queryByTestId('rejected-torrent-card')).not.toBeInTheDocument()
    finishStream(nextSource, [createTorrent({ title: '新搜索结果' })])
    expect(await screen.findByText('新搜索结果')).toBeInTheDocument()
    expect(screen.queryByTestId('rejected-torrent-card')).not.toBeInTheDocument()
  })

  it('restores optional diagnostics with the matching remembered results', async () => {
    mocks.apiGet.mockResolvedValueOnce({
      success: true,
      data: {
        params: { keyword: '记住的搜索' },
        results: [],
        diagnostics: createSearchDiagnostics(),
        rejected_results: [createRejectedItem()],
      },
    })
    await renderResource()
    expect(await screen.findByRole('status', { name: '本页搜索情况' })).toBeInTheDocument()
    expect(screen.queryByTestId('rejected-torrent-card')).not.toBeInTheDocument()
    await fireEvent.click(screen.getByRole('button', { name: '显示过滤' }))
    expect(screen.getByTestId('rejected-torrent-card')).toHaveTextContent('被过滤媒体 被过滤种子')
  })

  it('ignores diagnostics from a canceled stream and supports old backend events', async () => {
    const rendered = await renderResource({ path: '/resource', query: { keyword: '旧搜索' } })
    const old = await latestEventSource()
    await rendered.router.push({ path: '/resource', query: { keyword: '新搜索' } })
    const current = await latestEventSource(2)
    old.message({ type: 'done', diagnostics: createSearchDiagnostics() })
    finishStream(current, [createTorrent({ title: '新结果' })])
    expect(await screen.findByText('新结果')).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: '本页搜索情况' })).not.toBeInTheDocument()
  })

  it.each(searchRouteCases)(
    'projects route input into the $apiEndpoint stream and exact fallback request',
    async ({ apiEndpoint, apiParams, displayTitle, expectedPath, query, result, streamParams }) => {
      mocks.apiGet.mockResolvedValueOnce({ data: [result], success: true })
      const rendered = await renderResource({ path: '/resource', query })
      const source = await latestEventSource()
      const streamUrl = new URL(source.url)

      expect(streamUrl.pathname).toBe(expectedPath)
      expect(Object.fromEntries(streamUrl.searchParams)).toEqual({
        ...streamParams,
        _ts: expect.any(String),
        locale: 'zh-CN',
      })

      source.fail()

      await waitFor(() =>
        expect(mocks.apiGet).toHaveBeenCalledWith(apiEndpoint, {
          params: {
            ...apiParams,
            _ts: expect.any(String),
          },
        }),
      )
      expect(await screen.findByText(displayTitle)).toBeInTheDocument()
      await waitFor(() => expect(rendered.router.currentRoute.value.query).toEqual({}))

      const storedParams = JSON.parse(localStorage.getItem('MP_ResourceSearchParams') || '{}')
      expect(storedParams).toEqual({
        area: query.area ?? '',
        keyword: query.keyword,
        rule_groups: '',
        season: query.season ?? '',
        sites: query.sites ?? '',
        title: query.title ?? '',
        type: query.type ?? '',
        year: query.year ?? '',
      })
    },
  )

  it('clears damaged stored parameters and restores the last searchable context', async () => {
    const restored = createTorrent({ title: '上次搜索结果' })
    localStorage.setItem('MP_ResourceSearchParams', '{damaged')
    mocks.apiGet.mockResolvedValueOnce({
      success: true,
      data: {
        params: { keyword: '上次关键词', sites: '3' },
        results: [restored],
      },
    })

    await renderResource()

    expect(await screen.findByText('上次搜索结果')).toBeInTheDocument()
    expect(mocks.apiGet).toHaveBeenCalledOnce()
    expect(mocks.apiGet).toHaveBeenCalledWith('search/last/context')
    expect(JSON.parse(localStorage.getItem('MP_ResourceSearchParams') || '{}')).toEqual({
      area: '',
      keyword: '上次关键词',
      rule_groups: '',
      season: '',
      sites: '3',
      title: '',
      type: '',
      year: '',
    })
  })

  it('does not automatically repeat a completed empty search when KeepAlive reactivates', async () => {
    const rendered = await renderResource({
      path: '/resource',
      query: { keyword: '没有结果' },
    })
    const source = await latestEventSource()
    finishStream(source, [])
    await waitFor(() => expect(rendered.router.currentRoute.value.query).toEqual({}))

    await mocks.keepAliveRefresh()

    expect(EventSourceFake.instances).toHaveLength(1)
    expect(mocks.apiGet).not.toHaveBeenCalled()
  })

  it('shows torrent preview from an append event before the final result arrives', async () => {
    await renderResource({ path: '/resource', query: { keyword: '流式资源' } })
    const source = await latestEventSource()
    const item = createTorrent({ title: '流式资源预览' })

    vi.useFakeTimers()
    try {
      source.message({
        items: [item],
        text: '正在聚合搜索结果',
        total_items: 2,
        type: 'append',
        value: 25,
      })
      await vi.advanceTimersByTimeAsync(1000)
      await nextTick()

      expect(screen.getByTestId('torrent-card')).toHaveTextContent('流式资源预览')
      source.message({ type: 'done' })
      source.fail()
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows the SSE business error instead of replacing it with the generic empty-state message', async () => {
    const rendered = await renderResource({
      path: '/resource',
      query: { keyword: '业务失败' },
    })
    const source = await latestEventSource()

    source.message({
      message: '搜索服务暂不可用',
      type: 'error',
      value: 100,
    })

    expect(await screen.findByTestId('no-data')).toHaveTextContent('搜索服务暂不可用')
    await waitFor(() => expect(rendered.router.currentRoute.value.query).toEqual({}))
  })

  it('restores the default empty-state message when a new search succeeds without results', async () => {
    const rendered = await renderResource({
      path: '/resource',
      query: { keyword: '业务失败' },
    })
    const failedSource = await latestEventSource()
    failedSource.message({
      message: '搜索服务暂不可用',
      type: 'error',
      value: 100,
    })
    expect(await screen.findByTestId('no-data')).toHaveTextContent('搜索服务暂不可用')

    await rendered.router.push({
      path: '/resource',
      query: { keyword: '正常空结果' },
    })
    const emptySource = await latestEventSource(2)
    finishStream(emptySource, [])

    expect(await screen.findByTestId('no-data')).toHaveTextContent('未搜索到任何资源')
    expect(screen.queryByText('搜索服务暂不可用')).not.toBeInTheDocument()
  })

  it('restores the default empty-state message when the fallback request succeeds without results', async () => {
    mocks.apiGet.mockResolvedValueOnce({ data: [], success: true })
    const rendered = await renderResource({
      path: '/resource',
      query: { keyword: '降级空结果' },
    })
    const source = await latestEventSource()

    source.fail()

    expect(await screen.findByTestId('no-data')).toHaveTextContent('未搜索到任何资源')
    expect(screen.queryByText('搜索连接已断开')).not.toBeInTheDocument()
    await waitFor(() => expect(rendered.router.currentRoute.value.query).toEqual({}))
  })

  it('ignores heartbeat messages and accepts final results carried only by the done event', async () => {
    await renderResource({
      path: '/resource',
      query: { keyword: '收尾结果' },
    })
    const source = await latestEventSource()
    const result = createTorrent({ title: '仅在完成消息返回' })

    source.message({ type: 'heartbeat' })
    expect(screen.queryByText('仅在完成消息返回')).not.toBeInTheDocument()

    source.message({
      items: [result],
      total_items: 1,
      type: 'done',
      value: 100,
    })
    source.fail()

    expect(await screen.findByText('仅在完成消息返回')).toBeInTheDocument()
  })

  it('silently refreshes existing results and keeps them visible until the replacement is complete', async () => {
    const oldResult = createTorrent({ title: '现有结果' })
    const newResult = createTorrent({ title: '静默刷新结果' })
    await renderResource({
      path: '/resource',
      query: { keyword: '可刷新' },
    })
    const source = await latestEventSource()
    finishStream(source, [oldResult])
    expect(await screen.findByText('现有结果')).toBeInTheDocument()

    const realNow = Date.now
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => realNow.call(Date) + 11 * 60 * 1000)
    try {
      let resolveRefresh!: (value: unknown) => void
      mocks.apiGet.mockReturnValueOnce(
        new Promise(resolve => {
          resolveRefresh = resolve
        }),
      )
      const refreshPromise = mocks.keepAliveRefresh()
      await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledOnce())

      expect(screen.getByText('现有结果')).toBeInTheDocument()
      expect(screen.queryByText('静默刷新结果')).not.toBeInTheDocument()

      resolveRefresh({ data: [newResult], success: true })
      await refreshPromise

      expect(await screen.findByText('静默刷新结果')).toBeInTheDocument()
      expect(screen.queryByText('现有结果')).not.toBeInTheDocument()
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('reuses fresh results without searching sites again when KeepAlive reactivates', async () => {
    await renderResource({
      path: '/resource',
      query: { keyword: '新鲜结果' },
    })
    const source = await latestEventSource()
    finishStream(source, [createTorrent({ title: '刚搜到的结果' })])
    expect(await screen.findByText('刚搜到的结果')).toBeInTheDocument()

    await mocks.keepAliveRefresh()

    expect(EventSourceFake.instances).toHaveLength(1)
    expect(mocks.apiGet).not.toHaveBeenCalled()
    expect(screen.getByText('刚搜到的结果')).toBeInTheDocument()
  })

  it('keeps existing results when a background silent refresh returns no resources', async () => {
    await renderResource({
      path: '/resource',
      query: { keyword: '站点限流' },
    })
    const source = await latestEventSource()
    finishStream(source, [createTorrent({ title: '离开前的结果' })])
    expect(await screen.findByText('离开前的结果')).toBeInTheDocument()

    const realNow = Date.now
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => realNow.call(Date) + 11 * 60 * 1000)
    try {
      mocks.apiGet.mockResolvedValueOnce({ data: [], success: true })
      await mocks.keepAliveRefresh()

      expect(mocks.apiGet).toHaveBeenCalledOnce()
      expect(screen.getByText('离开前的结果')).toBeInTheDocument()
      expect(screen.queryByTestId('no-data')).not.toBeInTheDocument()

      // 空刷新同样记为一次结算，新鲜期内再次返回不会立即重试站点。
      await mocks.keepAliveRefresh()
      expect(mocks.apiGet).toHaveBeenCalledOnce()
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('keeps existing results and clears a stale failure after a failed silent refresh is followed by an empty success', async () => {
    await renderResource({
      path: '/resource',
      query: { keyword: '静默刷新空态' },
    })
    const source = await latestEventSource()
    finishStream(source, [createTorrent({ title: '刷新前结果' })])
    expect(await screen.findByText('刷新前结果')).toBeInTheDocument()

    const realNow = Date.now
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => realNow.call(Date) + 11 * 60 * 1000)
    try {
      mocks.apiGet.mockResolvedValueOnce({ message: '静默刷新失败', success: false })
      await expect(mocks.keepAliveRefresh()).resolves.toBeUndefined()
      expect(screen.getByText('刷新前结果')).toBeInTheDocument()

      mocks.apiGet.mockResolvedValueOnce({ data: [], success: true })
      await mocks.keepAliveRefresh()

      expect(screen.getByText('刷新前结果')).toBeInTheDocument()
      expect(screen.queryByTestId('no-data')).not.toBeInTheDocument()
      expect(screen.queryByText('静默刷新失败')).not.toBeInTheDocument()
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('falls back to card view for an invalid persisted view type', async () => {
    localStorage.setItem('MPTorrentsViewType', 'removed-view')
    await renderResource({
      path: '/resource',
      query: { keyword: '视图回退' },
    })
    const source = await latestEventSource()
    finishStream(source, [createTorrent({ title: '可见卡片结果' })])

    expect(await screen.findByTestId('torrent-card')).toHaveTextContent('可见卡片结果')
  })

  it('restores row view and persists the inline card/row toggle', async () => {
    localStorage.setItem('MPTorrentsViewType', 'row')
    await renderResource({
      path: '/resource',
      query: { keyword: '视图切换' },
    })
    const source = await latestEventSource()
    finishStream(source, [createTorrent({ title: '切换视图结果' })])

    expect(await screen.findByTestId('torrent-row')).toHaveTextContent('切换视图结果')

    await fireEvent.click(fabButton('切换视图'))
    await nextTick()

    expect(screen.getByTestId('torrent-card')).toHaveTextContent('切换视图结果')
    expect(localStorage.getItem('MPTorrentsViewType')).toBe('card')
  })

  it('selects multiple torrents and opens the shared batch download dialog', async () => {
    localStorage.setItem('MPTorrentsViewType', 'card')
    const first = createTorrent({ name: '媒体一', title: '批量资源一', pageUrl: 'https://example.test/first' })
    const second = createTorrent({ name: '媒体二', title: '批量资源二', pageUrl: 'https://example.test/second' })
    await renderResource({ path: '/resource', query: { keyword: '批量下载' } })
    finishStream(await latestEventSource(), [first, second])

    await waitFor(() => expect(fabButton('批量选择')).toBeInTheDocument())
    await fireEvent.click(fabButton('批量选择'))
    const cards = await screen.findAllByTestId('torrent-card')
    await fireEvent.click(cards[0])
    await fireEvent.click(cards[1])
    expect(cards[0]).toHaveAttribute('data-selected', 'true')
    expect(cards[1]).toHaveAttribute('data-selected', 'true')

    await fireEvent.click(fabButton('批量下载（2）'))
    expect(mocks.openSharedDialog).toHaveBeenCalledWith(
      expect.any(Object),
      { torrents: [first.torrent_info, second.torrent_info] },
      expect.objectContaining({
        close: expect.any(Function),
        done: expect.any(Function),
        error: expect.any(Function),
      }),
      { closeOn: ['close', 'done', 'error'] },
    )

    const done = mocks.openSharedDialog.mock.calls[0][2].done
    done([first.torrent_info])
    await waitFor(() => expect(fabButton('批量选择')).toBeInTheDocument())
  })

  it('keeps batch selection stable when filtering recreates context objects', async () => {
    localStorage.setItem('MPTorrentsViewType', 'card')
    const first = createTorrent({ name: '媒体一', title: '稳定资源一', pageUrl: 'https://example.test/stable-first' })
    const second = createTorrent({ name: '媒体二', title: '稳定资源二', pageUrl: 'https://example.test/stable-second' })
    await renderResource({ path: '/resource', query: { keyword: '稳定勾选' } })
    finishStream(await latestEventSource(), [first, second])

    await waitFor(() => expect(fabButton('批量选择')).toBeInTheDocument())
    await fireEvent.click(fabButton('批量选择'))
    await fireEvent.click(await screen.findByText('稳定资源一'))
    expect(screen.getByText('稳定资源一')).toHaveAttribute('data-selected', 'true')

    await fireEvent.click(screen.getByRole('button', { name: '按体积排序' }))
    await waitFor(() => expect(screen.getByText('稳定资源一')).toHaveAttribute('data-selected', 'true'))
    await fireEvent.click(screen.getByText('稳定资源一'))
    expect(screen.getByText('稳定资源一')).toHaveAttribute('data-selected', 'false')
    await fireEvent.click(screen.getByText('稳定资源一'))
    expect(screen.getByText('稳定资源一')).toHaveAttribute('data-selected', 'true')

    await fireEvent.click(fabButton('全选当前结果'))
    await fireEvent.click(fabButton('批量下载（2）'))
    expect(mocks.openSharedDialog).toHaveBeenCalledWith(
      expect.any(Object),
      { torrents: [first.torrent_info, second.torrent_info] },
      expect.any(Object),
      expect.any(Object),
    )
  })

  it('clears batch selections when search results are replaced', async () => {
    localStorage.setItem('MPTorrentsViewType', 'card')
    await renderResource({ path: '/resource', query: { keyword: '批量重置' } })
    const source = await latestEventSource()
    finishStream(source, [createTorrent({ title: '旧资源' })])

    await waitFor(() => expect(fabButton('批量选择')).toBeInTheDocument())
    await fireEvent.click(fabButton('批量选择'))
    await fireEvent.click(await screen.findByTestId('torrent-card'))
    expect(screen.getByTestId('torrent-card')).toHaveAttribute('data-selected', 'true')

    const realNow = Date.now
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => realNow.call(Date) + 11 * 60 * 1000)
    try {
      mocks.apiGet.mockResolvedValueOnce({ data: [createTorrent({ title: '新资源' })], success: true })
      await mocks.keepAliveRefresh()
      expect(await screen.findByText('新资源')).toBeInTheDocument()
      expect(fabButton('批量选择')).toBeInTheDocument()
      expect(screen.getByTestId('torrent-card')).toHaveAttribute('data-selected', 'false')
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('restores a persisted sort field and direction when entering the page', async () => {
    localStorage.setItem('MPTorrentsSortField', 'size')
    localStorage.setItem('MPTorrentsSortType', 'asc')
    await renderResource({
      path: '/resource',
      query: { keyword: '排序恢复' },
    })
    finishStream(await latestEventSource(), [createTorrent({ title: '排序恢复结果' })])

    const filterBar = await screen.findByTestId('torrent-filter-bar')
    expect(filterBar).toHaveAttribute('data-sort-field', 'size')
    expect(filterBar).toHaveAttribute('data-sort-type', 'asc')
  })

  it('falls back to the default sort for invalid persisted values', async () => {
    localStorage.setItem('MPTorrentsSortField', 'removed-field')
    localStorage.setItem('MPTorrentsSortType', 'sideways')
    await renderResource({
      path: '/resource',
      query: { keyword: '排序回退' },
    })
    finishStream(await latestEventSource(), [createTorrent({ title: '排序回退结果' })])

    const filterBar = await screen.findByTestId('torrent-filter-bar')
    expect(filterBar).toHaveAttribute('data-sort-field', 'default')
    expect(filterBar).toHaveAttribute('data-sort-type', 'desc')
  })

  it('persists sort changes for the next visit', async () => {
    await renderResource({
      path: '/resource',
      query: { keyword: '排序保存' },
    })
    finishStream(await latestEventSource(), [createTorrent({ title: '排序保存结果' })])

    await fireEvent.click(await screen.findByRole('button', { name: '按体积排序' }))
    await fireEvent.click(screen.getByRole('button', { name: '升序' }))

    await waitFor(() => expect(localStorage.getItem('MPTorrentsSortField')).toBe('size'))
    expect(localStorage.getItem('MPTorrentsSortType')).toBe('asc')
  })

  it('clears filters for a new route search', async () => {
    const rendered = await renderResource({
      path: '/resource',
      query: { keyword: '首次搜索' },
    })
    const firstSource = await latestEventSource()
    finishStream(firstSource, [createTorrent({ title: '首次结果' })])
    await fireEvent.click(await screen.findByRole('button', { name: '筛选 Site A' }))
    await waitFor(() => expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-sites', 'Site A'))

    await rendered.router.push({
      path: '/resource',
      query: { keyword: '第二次搜索' },
    })
    const secondSource = await latestEventSource(2)
    finishStream(secondSource, [createTorrent({ title: '第二次结果' })])

    await waitFor(() => expect(screen.getByTestId('torrent-filter-bar')).toHaveAttribute('data-sites', ''))
  })

  it('does not let a late fallback response from an old search replace newer stream results', async () => {
    let resolveOldRequest!: (value: unknown) => void
    mocks.apiGet.mockReturnValueOnce(
      new Promise(resolve => {
        resolveOldRequest = resolve
      }),
    )
    const rendered = await renderResource({
      path: '/resource',
      query: { keyword: '旧搜索' },
    })
    const firstSource = await latestEventSource()
    firstSource.fail()
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledOnce())

    await rendered.router.push({
      path: '/resource',
      query: { keyword: '新搜索' },
    })
    const secondSource = await latestEventSource(2)
    finishStream(secondSource, [createTorrent({ title: '新结果' })])
    expect(await screen.findByText('新结果')).toBeInTheDocument()

    resolveOldRequest({ data: [createTorrent({ title: '旧结果' })], success: true })
    await flushAsyncWork()

    expect(screen.getByText('新结果')).toBeInTheDocument()
    expect(screen.queryByText('旧结果')).not.toBeInTheDocument()
  })

  it('invalidates a pending fallback request when the page unmounts', async () => {
    let resolveRequest!: (value: unknown) => void
    mocks.apiGet.mockReturnValueOnce(
      new Promise(resolve => {
        resolveRequest = resolve
      }),
    )
    const initialQuery = { keyword: '卸载中的降级请求' }
    const rendered = await renderResource({ path: '/resource', query: initialQuery })
    const source = await latestEventSource()
    source.fail()
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledOnce())
    expect(rendered.router.currentRoute.value.query).toEqual(initialQuery)
    const replaceSpy = vi.spyOn(rendered.router, 'replace')

    rendered.unmount()
    resolveRequest({ data: [createTorrent({ title: '卸载后结果' })], success: true })
    await flushAsyncWork()

    expect(replaceSpy).not.toHaveBeenCalled()
  })

  it('closes an active stream and ignores its completion when the page unmounts', async () => {
    const initialQuery = { keyword: '卸载中的流' }
    const rendered = await renderResource({ path: '/resource', query: initialQuery })
    const source = await latestEventSource()
    expect(rendered.router.currentRoute.value.query).toEqual(initialQuery)
    const replaceSpy = vi.spyOn(rendered.router, 'replace')

    rendered.unmount()
    source.message({ items: [], total_items: 0, type: 'done', value: 100 })
    source.fail()
    await flushAsyncWork()

    expect(source.closed).toBe(true)
    expect(replaceSpy).not.toHaveBeenCalled()
  })

  it('settles an active refresh stream when a newer route search replaces it', async () => {
    const rendered = await renderResource({
      path: '/resource',
      query: { keyword: '初始搜索' },
    })
    const initialSource = await latestEventSource()
    finishStream(initialSource, [createTorrent({ title: '初始结果' })])
    await screen.findByText('初始结果')

    await fireEvent.click(await screen.findByRole('button', { name: '重新搜索' }))
    const refreshSource = await latestEventSource(2)

    await rendered.router.push({
      path: '/resource',
      query: { keyword: '替代搜索' },
    })
    const replacementSource = await latestEventSource(3)
    expect(refreshSource.closed).toBe(true)
    finishStream(replacementSource, [createTorrent({ title: '替代结果' })])

    expect(await screen.findByText('替代结果')).toBeInTheDocument()
    await fireEvent.click(await screen.findByRole('button', { name: '重新搜索' }))
    await latestEventSource(4)
  })

  it('does not let a late business failure from an old fallback replace the current empty-state message', async () => {
    let resolveOldRequest!: (value: unknown) => void
    mocks.apiGet.mockReturnValueOnce(
      new Promise(resolve => {
        resolveOldRequest = resolve
      }),
    )
    const rendered = await renderResource({
      path: '/resource',
      query: { keyword: '旧失败搜索' },
    })
    const firstSource = await latestEventSource()
    firstSource.fail()
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledOnce())

    await rendered.router.push({
      path: '/resource',
      query: { keyword: '当前空搜索' },
    })
    const secondSource = await latestEventSource(2)
    finishStream(secondSource, [])
    await waitFor(() => expect(screen.getByTestId('no-data')).toBeInTheDocument())

    resolveOldRequest({ message: '过期业务错误', success: false })
    await flushAsyncWork()

    expect(screen.queryByText(/过期业务错误/)).not.toBeInTheDocument()
  })

  it('does not let a late last-search context replace newer replay parameters', async () => {
    let resolveLastContext!: (value: unknown) => void
    mocks.apiGet.mockReturnValueOnce(
      new Promise(resolve => {
        resolveLastContext = resolve
      }),
    )
    const rendered = await renderResource()
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('search/last/context'))

    await rendered.router.push({
      path: '/resource',
      query: { keyword: '当前搜索', sites: '2' },
    })
    const source = await latestEventSource()
    finishStream(source, [createTorrent({ title: '当前结果' })])
    expect(await screen.findByText('当前结果')).toBeInTheDocument()

    resolveLastContext({
      success: true,
      data: {
        params: { keyword: '过期搜索', sites: '1' },
        results: [createTorrent({ title: '过期结果' })],
      },
    })
    await flushAsyncWork()

    expect(JSON.parse(localStorage.getItem('MP_ResourceSearchParams') || '{}')).toMatchObject({
      keyword: '当前搜索',
      sites: '2',
    })
    expect(screen.queryByText('过期结果')).not.toBeInTheDocument()
  })

  it('offers one-click no-filter research on empty results and re-queries with __none__', async () => {
    await renderResource({
      path: '/resource',
      query: { keyword: '被滤空资源', sites: '1' },
    })
    const firstSource = await latestEventSource(1)
    finishStream(firstSource, [])

    const noFilterBtn = await screen.findByRole('button', { name: '不过滤重新搜索' })
    await fireEvent.click(noFilterBtn)

    const secondSource = await latestEventSource(2)
    const secondUrl = new URL(secondSource.url)
    expect(secondUrl.searchParams.get('rule_groups')).toBe('__none__')
    finishStream(secondSource, [createTorrent({ title: '不过滤命中的资源' })])
    expect(await screen.findByText('不过滤命中的资源')).toBeInTheDocument()
  })

  it('lazy-loads rule groups on opening the header rule menu and re-searches with the selected group', async () => {
    mocks.apiGet.mockImplementation((url: string) => {
      if (url === 'system/setting/public/UserFilterRuleGroups') {
        return Promise.resolve({
          data: {
            value: [
              { name: '电影优先', rule_string: '4K', media_type: '电影' },
              { name: '剧集通用', rule_string: '1080P', media_type: '电视剧' },
            ],
          },
        })
      }
      return Promise.resolve({ data: [], success: true })
    })

    await renderResource({
      path: '/resource',
      query: { keyword: '测试片名', type: '电影', sites: '1' },
    })
    const firstSource = await latestEventSource(1)
    finishStream(firstSource, [createTorrent({ title: '初始命中' })])
    expect(await screen.findByText('初始命中')).toBeInTheDocument()
    // 首屏零多余规则组查询
    expect(mocks.apiGet).not.toHaveBeenCalled()

    await fireEvent.click(screen.getByRole('button', { name: '默认规则' }))
    const ruleOption = await screen.findByText('电影优先')
    await fireEvent.click(ruleOption)

    const secondSource = await latestEventSource(2)
    const secondUrl = new URL(secondSource.url)
    expect(secondUrl.searchParams.get('rule_groups')).toBe('电影优先')
  })

  it('hides redundant media-ID keyword tag when title is present while keeping it without title', async () => {
    const withTitleView = await renderResource({
      path: '/resource',
      query: { keyword: 'tmdb:42', title: '星际穿越', year: '2014' },
    })
    await latestEventSource(1)

    expect(screen.getByText(/标题:\s*星际穿越/)).toBeInTheDocument()
    expect(screen.queryByText(/tmdb:42/)).not.toBeInTheDocument()
    withTitleView.unmount()

    await renderResource({
      path: '/resource',
      query: { keyword: 'tmdb:42' },
    })
    await latestEventSource(2)

    expect(screen.getByText(/关键词:\s*tmdb:42/)).toBeInTheDocument()
  })

  it('ignores route query changes outside /resource, aborts SSE on deactivate, and does not wipe target route query', async () => {
    const KeepAliveHarness = defineComponent({
      components: { ResourcePage },
      setup() {
        const active = ref(true)
        return { active }
      },
      template: `
        <button type="button" @click="active = false">停用资源页</button>
        <KeepAlive><ResourcePage v-if="active" /></KeepAlive>
      `,
    })
    const rendered = await renderWithProviders(KeepAliveHarness, {
      initialRoute: { path: '/resource', query: { keyword: '首轮搜索' } },
      stubActions: false,
      global: { stubs: pageStubs },
    })
    const firstSource = await latestEventSource(1)

    await rendered.router.push({ path: '/subscribe-share', query: { keyword: '跨页关键词' } })
    await flushAsyncWork()
    expect(EventSourceFake.instances).toHaveLength(1)

    // 停用资源页应中止在途 SSE，且保留目标路由参数
    await fireEvent.click(screen.getByRole('button', { name: '停用资源页' }))
    expect(firstSource.closed).toBe(true)

    await rendered.router.push({ path: '/media', query: { mediaid: 'tmdb:999' } })
    firstSource.message({ type: 'done', items: [] })
    firstSource.fail()
    await flushAsyncWork()
    expect(rendered.router.currentRoute.value.path).toBe('/media')
    expect(rendered.router.currentRoute.value.query).toEqual({ mediaid: 'tmdb:999' })
  })

  it('handles single-item batch done payloads of string or array without TypeError and prunes hidden selections on filter/view change', async () => {
    localStorage.setItem('MPTorrentsViewType', 'card')
    const torrentA = createTorrent({ name: '媒体A', title: '资源A', site: 'Site A', pageUrl: 'https://example.test/a' })
    torrentA.torrent_info.enclosure = 'https://example.test/a.torrent'
    const torrentB = createTorrent({ name: '媒体B', title: '资源B', site: 'Site B', pageUrl: 'https://example.test/b' })
    torrentB.torrent_info.enclosure = 'https://example.test/b.torrent'

    await renderResource({ path: '/resource', query: { keyword: '裁剪勾选' } })
    finishStream(await latestEventSource(), [torrentA, torrentB])

    await waitFor(() => expect(fabButton('批量选择')).toBeInTheDocument())
    await fireEvent.click(fabButton('批量选择'))
    await fireEvent.click(await screen.findByText('资源A'))
    await fireEvent.click(screen.getByText('资源B'))
    expect(fabButton('批量下载（2）')).toBeInTheDocument()

    // 筛选仅保留 Site A，不可见的资源B应被同步裁剪出已选列表
    await fireEvent.click(screen.getByRole('button', { name: '筛选 Site A' }))
    await waitFor(() => expect(fabButton('批量下载（1）')).toBeInTheDocument())

    mocks.openSharedDialog.mockClear()
    await fireEvent.click(fabButton('批量下载（1）'))
    expect(mocks.openSharedDialog).toHaveBeenCalledWith(
      expect.any(Object),
      { torrents: [torrentA.torrent_info] },
      expect.any(Object),
      expect.any(Object),
    )

    // 单条 done 返回字符串或数组均不应抛出 TypeError
    const doneCallback = mocks.openSharedDialog.mock.calls[0][2].done as (payload: unknown) => void
    expect(() => doneCallback('https://example.test/a.torrent')).not.toThrow()
    await waitFor(() => expect(fabButton('批量选择')).toBeInTheDocument())
  })

  it('does not trigger unhandled rejection when stream and fallback both fail', async () => {
    const unhandled = vi.fn()
    window.addEventListener('unhandledrejection', unhandled)
    mocks.apiGet.mockResolvedValueOnce({ success: false, message: '未搜索到任何资源' })
    try {
      await renderResource({ path: '/resource', query: { keyword: '无结果异常' } })
      const source = await latestEventSource()
      source.fail()
      expect(await screen.findByTestId('no-data')).toBeInTheDocument()
      await flushAsyncWork()
      expect(unhandled).not.toHaveBeenCalled()
    } finally {
      window.removeEventListener('unhandledrejection', unhandled)
    }
  })

  it('renders rejected items progressively in batches with a load-more button', async () => {
    const manyRejected = Array.from({ length: 30 }, (_, index) => {
      const item = createRejectedItem()
      item.context.torrent_info.title = `过滤种子-${index + 1}`
      item.context.torrent_info.page_url = `https://example.test/rejected-${index + 1}`
      return item
    })
    await renderResource({ path: '/resource', query: { keyword: '大批量过滤' } })
    const source = await latestEventSource()
    source.message({
      type: 'done',
      diagnostics: createSearchDiagnostics(),
      rejected_items: manyRejected,
    })
    source.fail()

    await fireEvent.click(await screen.findByRole('button', { name: '显示过滤' }))
    expect(screen.getAllByTestId('rejected-torrent-card')).toHaveLength(24)

    const loadMoreBtn = screen.getByRole('button', { name: /加载更多.*6/ })
    await fireEvent.click(loadMoreBtn)
    expect(screen.getAllByTestId('rejected-torrent-card')).toHaveLength(30)
    expect(screen.queryByRole('button', { name: /加载更多/ })).not.toBeInTheDocument()
  })
})
