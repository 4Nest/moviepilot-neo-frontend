import api from '@/api'
import type { LogQueryResponse, LogRecordItem, LogScopesResponse } from '@/api/types'
import { sseManagerSingleton } from '@/utils/sseManager'
import LoggingView, { parseLogLine } from '@/views/system/LoggingView.vue'
import { renderWithProviders } from '@tests/support/render'
import { fireEvent, screen } from '@testing-library/vue'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** 轻量可编程 EventSource 替身，同时覆盖新版批量 SSE (`event: batch`) 与旧版单流 (`onmessage`)。 */
class MockEventSource {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSED = 2
  static instances: MockEventSource[] = []

  url: string
  readyState = MockEventSource.CONNECTING
  onopen: ((event: Event) => void) | null = null
  onerror: ((event: Event) => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  closed = false
  private listeners = new Map<string, Set<EventListener>>()

  constructor(url: string) {
    this.url = url
    MockEventSource.instances.push(this)
  }

  addEventListener(type: string, listener: EventListener) {
    if (!this.listeners.has(type)) {
      this.listeners.set(type, new Set())
    }
    this.listeners.get(type)!.add(listener)
  }

  removeEventListener(type: string, listener: EventListener) {
    this.listeners.get(type)?.delete(listener)
  }

  emitOpen() {
    this.readyState = MockEventSource.OPEN
    this.onopen?.(new Event('open'))
  }

  emitBatch(items: LogRecordItem[], lastEventId?: string) {
    const event = new MessageEvent('batch', {
      data: JSON.stringify(items),
      lastEventId: lastEventId ?? String(items.at(-1)?.seq ?? ''),
    })
    this.listeners.get('batch')?.forEach(listener => listener(event))
  }

  emitMessage(data: string) {
    this.onmessage?.(new MessageEvent('message', { data }))
  }

  emitError(closeConnection = true) {
    if (closeConnection) {
      this.readyState = MockEventSource.CLOSED
    }
    this.onerror?.(new Event('error'))
  }

  close() {
    this.closed = true
    this.readyState = MockEventSource.CLOSED
  }
}

function makeRecord(seq: number, overrides: Partial<LogRecordItem> = {}): LogRecordItem {
  return {
    seq,
    timestamp: `2026-12-04 10:00:${String(seq % 60).padStart(2, '0')},123`,
    epoch_ms: Date.now() - 1000,
    level: 'INFO',
    scope: 'subscribe',
    source: 'subscribe.py',
    message: `记录内容-${seq}`,
    trace_id: null,
    subscribe_id: null,
    workflow_id: null,
    job_id: null,
    plugin_id: null,
    raw: `【INFO】2026-12-04 10:00:00,123 - [subscribe] subscribe.py - 记录内容-${seq}`,
    ...overrides,
  }
}

const fullScopesResponse: LogScopesResponse = {
  scopes: [
    {
      id: 'all',
      name: '全部汇总',
      description: '全系统日志汇总',
      category: 'overview',
      file_size: 4 * 1024 * 1024,
      latest_seq: 50,
      error_count_1h: 3,
      warn_count_1h: 5,
    },
    {
      id: 'subscribe',
      name: '订阅与追更',
      description: '订阅业务日志',
      category: 'business',
      file_size: 1024 * 1024,
      latest_seq: 50,
      error_count_1h: 2,
      warn_count_1h: 4,
    },
    {
      id: 'download',
      name: '下载与任务',
      description: '下载器日志',
      category: 'business',
      file_size: 512 * 1024,
      latest_seq: 40,
      error_count_1h: 1,
      warn_count_1h: 0,
    },
    {
      id: 'plugin',
      name: '插件运行',
      description: '插件日志',
      category: 'plugin',
      file_size: 256 * 1024,
      latest_seq: 20,
      error_count_1h: 0,
      warn_count_1h: 1,
    },
    {
      id: 'system',
      name: '系统与异常',
      description: '系统核心日志',
      category: 'system',
      file_size: 2 * 1024 * 1024,
      latest_seq: 30,
      error_count_1h: 3,
      warn_count_1h: 0,
    },
  ],
  plugins: [
    {
      id: 'plugin:demo',
      plugin_id: 'demo',
      name: '演示插件',
      file_size: 128 * 1024,
      latest_seq: 20,
      error_count_1h: 1,
      warn_count_1h: 2,
    },
  ],
  total_size: 12 * 1024 * 1024,
  total_quota_mb: 200,
}

function listText(): string {
  return document.querySelector('.logging-list')?.textContent ?? ''
}

describe('LoggingView 多板块工作台与虚拟滚动', () => {
  let originalEventSource: typeof globalThis.EventSource

  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.clear()
    MockEventSource.instances = []
    originalEventSource = globalThis.EventSource
    globalThis.EventSource = MockEventSource as unknown as typeof EventSource
    Element.prototype.scrollTo = vi.fn()
  })

  afterEach(() => {
    sseManagerSingleton.closeAllManagers()
    globalThis.EventSource = originalEventSource
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('parses real backend file format, console format, and scoped prefixes structurally', () => {
    expect(parseLogLine('【INFO】2026-12-04 10:00:01,123 - media.py - 测试')).toEqual({
      appName: '',
      level: 'INFO',
      message: '测试',
      source: 'media.py',
      structured: true,
      timestamp: '2026-12-04 10:00:01,123',
    })

    expect(
      parseLogLine('【WARNING】[subscribe|sub=42] 2026-12-04 10:00:01,123 - subscribe.py - 缺失集 - 详情'),
    ).toEqual({
      appName: 'subscribe|sub=42',
      level: 'WARNING',
      message: '缺失集 - 详情',
      source: 'subscribe.py',
      structured: true,
      timestamp: '2026-12-04 10:00:01,123',
    })

    expect(parseLogLine('【INFO】2026-12-04 10:00:01,123 - [download|id=9] download.py - 开始下载')).toEqual({
      appName: 'download|id=9',
      level: 'INFO',
      message: '开始下载',
      source: 'download.py',
      structured: true,
      timestamp: '2026-12-04 10:00:01,123',
    })

    expect(parseLogLine('INFO:    [moviepilot] 2026-09-29 10:00:01,000 alpha.py - 控制台格式')).toEqual({
      appName: 'moviepilot',
      level: 'INFO',
      message: '控制台格式',
      source: 'alpha.py',
      structured: true,
      timestamp: '2026-09-29 10:00:01,000',
    })

    expect(parseLogLine('2026-12-04 10:00:01,123 [ERROR] [system] core.py - 时间戳开头')).toEqual({
      appName: 'system',
      level: 'ERROR',
      message: '时间戳开头',
      source: 'core.py',
      structured: true,
      timestamp: '2026-12-04 10:00:01,123',
    })

    expect(parseLogLine('\u001B[32m【INFO】\u001B[0m2026-12-04 10:00:01,123 - ansi.py - 彩色日志')).toEqual({
      appName: '',
      level: 'INFO',
      message: '彩色日志',
      source: 'ansi.py',
      structured: true,
      timestamp: '2026-12-04 10:00:01,123',
    })
  })

  it('展示 11 板块导航、1h 红黄徽标与配额，支持板块切换与插件二级选择器', async () => {
    const queryCalls: Array<Record<string, unknown>> = []
    vi.spyOn(api, 'get').mockImplementation(async (url: string, config?: { params?: Record<string, unknown> }) => {
      if (url === 'system/logging/scopes') return fullScopesResponse
      if (url === 'system/logging/query') {
        const params = config?.params ?? {}
        queryCalls.push({ ...params })
        const scope = String(params.scope ?? 'all')
        return {
          scope,
          items: [makeRecord(10, { scope, message: `板块[${scope}]日志` })],
          next_cursor: null,
          latest_seq: 10,
          has_more: false,
        } satisfies LogQueryResponse
      }
      return {}
    })

    const { emitted } = await renderWithProviders(LoggingView, {
      props: { logfile: 'moviepilot.log' },
    })

    await vi.waitFor(() => {
      expect(listText()).toContain('板块[all]日志')
    })

    // 去除永久 60fps 进度条，使用轻量状态指示点
    expect(document.querySelector('.logging-live-progress')).toBeNull()
    MockEventSource.instances[0].emitOpen()
    await nextTick()
    expect(screen.getByTestId('logging-status-pill')).toHaveTextContent('LIVE')

    // 校验 1h 错误红标、警告黄标与总配额文案
    expect(screen.getByTestId('scope-error-badge-subscribe')).toHaveTextContent('2')
    expect(screen.getByTestId('scope-warn-badge-subscribe')).toHaveTextContent('4')
    expect(document.querySelector('.logging-quota-text')?.textContent).toContain('200 MB')

    // 切换到「订阅与追更」板块
    const subscribeBtn = document.querySelector<HTMLButtonElement>('[data-scope-id="subscribe"]')!
    await fireEvent.click(subscribeBtn)
    await vi.waitFor(() => {
      expect(listText()).toContain('板块[subscribe]日志')
    })
    expect(emitted()['update:activeScope']).toContainEqual(['subscribe'])

    // 切换到「插件运行」板块，自动出现二级插件下拉选择器
    const pluginBtn = document.querySelector<HTMLButtonElement>('[data-scope-id="plugin"]')!
    await fireEvent.click(pluginBtn)
    await vi.waitFor(() => {
      expect(document.querySelector('.logging-plugin-bar')).not.toBeNull()
    })
    expect(queryCalls.at(-1)?.scope).toBe('plugin')

    // 工具栏不再重复渲染下载按钮，下载入口统一由外层弹窗标题栏按 update:activeScope 驱动
    expect(screen.queryByRole('button', { name: '下载当前板块日志' })).toBeNull()
    expect(emitted()['update:activeScope']).toContainEqual(['plugin'])
  })

  it('固定插件模式隐藏左侧板块导航栏，直接加载插件板块日志', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url === 'system/logging/scopes') return fullScopesResponse
      if (url === 'system/logging/query') {
        return {
          scope: 'plugin:demo',
          items: [makeRecord(5, { scope: 'plugin:demo', plugin_id: 'demo', message: '单插件专享日志' })],
          next_cursor: null,
          latest_seq: 5,
          has_more: false,
        } satisfies LogQueryResponse
      }
      return {}
    })

    await renderWithProviders(LoggingView, {
      props: { scope: 'plugin:demo', logfile: 'plugins/demo.log' },
    })

    await vi.waitFor(() => {
      expect(listText()).toContain('单插件专享日志')
    })

    expect(document.querySelector('.logging-sidebar')).toBeNull()
    expect(document.querySelector('.logging-plugin-bar')).toBeNull()
  })

  it('支持游标加载更早历史、sub#/trace 标签点击链路穿透、一键切全部汇总与清除', async () => {
    const queryCalls: Array<Record<string, unknown>> = []
    vi.spyOn(api, 'get').mockImplementation(async (url: string, config?: { params?: Record<string, unknown> }) => {
      if (url === 'system/logging/scopes') return fullScopesResponse
      if (url === 'system/logging/query') {
        const params = config?.params ?? {}
        queryCalls.push({ ...params })
        if (params.before_cursor === 'cursor-older') {
          return {
            scope: String(params.scope ?? 'all'),
            items: [makeRecord(1, { scope: 'subscribe', message: '更早历史条目' })],
            next_cursor: null,
            latest_seq: 10,
            has_more: false,
          } satisfies LogQueryResponse
        }
        return {
          scope: String(params.scope ?? 'subscribe'),
          items: [
            makeRecord(10, {
              scope: 'subscribe',
              subscribe_id: 42,
              trace_id: 'a1b2c3d49999',
              message: '订阅刷新完成',
            }),
          ],
          next_cursor: 'cursor-older',
          latest_seq: 10,
          has_more: true,
        } satisfies LogQueryResponse
      }
      return {}
    })

    await renderWithProviders(LoggingView, {
      props: { logfile: 'moviepilot.log', initialScope: 'subscribe' },
    })

    await vi.waitFor(() => {
      expect(listText()).toContain('订阅刷新完成')
    })

    // 点击「加载更早历史」
    const olderBtn = screen.getByRole('button', { name: '加载更早历史' })
    await fireEvent.click(olderBtn)
    await vi.waitFor(() => {
      expect(listText()).toContain('更早历史条目')
    })
    expect(listText().indexOf('更早历史条目')).toBeLessThan(listText().indexOf('订阅刷新完成'))
    expect(screen.queryByRole('button', { name: '加载更早历史' })).toBeNull()

    // 点击 sub#42 标签触发跨板块链路筛选
    await fireEvent.click(screen.getByRole('button', { name: 'sub#42' }))
    await vi.waitFor(() => {
      expect(screen.getByTestId('logging-correlation-bar')).toBeInTheDocument()
      expect(queryCalls.at(-1)?.subscribe_id).toBe(42)
    })

    // 点击 trace:a1b2c3d4 追加 trace 筛选
    await fireEvent.click(screen.getByRole('button', { name: 'trace:a1b2c3d4' }))
    await vi.waitFor(() => {
      expect(queryCalls.at(-1)?.trace_id).toBe('a1b2c3d49999')
    })

    // 一键切到「全部汇总」查看横跨全板块完整轨迹
    await fireEvent.click(screen.getByRole('button', { name: '在全部汇总查看轨迹' }))
    await vi.waitFor(() => {
      expect(queryCalls.at(-1)?.scope).toBe('all')
      expect(queryCalls.at(-1)?.subscribe_id).toBe(42)
      expect(queryCalls.at(-1)?.trace_id).toBe('a1b2c3d49999')
    })

    // 一键清除链路
    await fireEvent.click(screen.getByRole('button', { name: '清除链路' }))
    await vi.waitFor(() => {
      expect(screen.queryByTestId('logging-correlation-bar')).toBeNull()
    })
  })

  it('支持正/倒序切换、200ms 防抖搜索、固定 seq 斑马纹、未读计数浮标与虚拟滚动 DOM 节点上限', async () => {
    const scrollToSpy = vi.fn()
    Element.prototype.scrollTo = scrollToSpy

    // 构造 300 条结构化日志验证虚拟滚动裁剪（DOM 节点恒定控制在少量可见行内）
    const manyRecords = Array.from({ length: 300 }, (_, index) =>
      makeRecord(index + 1, {
        level: index === 0 ? 'INFO' : 'WARNING',
        source: index === 0 ? 'alpha.py' : 'beta.py',
        message: `虚拟日志行-${index + 1}`,
      }),
    )

    vi.spyOn(api, 'get').mockImplementation(async (url: string, config?: { params?: Record<string, unknown> }) => {
      if (url === 'system/logging/scopes') return fullScopesResponse
      if (url === 'system/logging/query') {
        const q = String(config?.params?.q ?? '').toLowerCase()
        const level = String(config?.params?.level ?? '')
        const items = manyRecords.filter(item => {
          if (level && item.level !== level) return false
          if (q && !`${item.source} ${item.message}`.toLowerCase().includes(q)) return false
          return true
        })
        return {
          scope: 'all',
          items,
          next_cursor: null,
          latest_seq: 300,
          has_more: false,
        } satisfies LogQueryResponse
      }
      return {}
    })

    const { container } = await renderWithProviders(LoggingView, {
      props: { logfile: 'moviepilot.log' },
    })

    await vi.waitFor(() => {
      expect(document.querySelectorAll('.logging-record').length).toBeGreaterThan(0)
    })

    // 虚拟滚动有效裁剪：300 条日志仅渲染少量可见 DOM 节点（远小于 300）
    const renderedRecordCount = document.querySelectorAll('.logging-record').length
    expect(renderedRecordCount).toBeLessThanOrEqual(50)

    // 切换倒序并校验持久化与固定斑马纹（按 seq % 2）
    await fireEvent.click(screen.getByRole('button', { name: '倒序显示（最新在上）' }))
    await vi.advanceTimersByTimeAsync(20)
    await nextTick()
    expect(localStorage.getItem('MP_LOG_NEWEST_FIRST')).toBe('1')
    expect(listText()).toContain('虚拟日志行-300')

    const panel300Before = Array.from(document.querySelectorAll('.logging-record-panel')).find(el =>
      el.textContent?.includes('虚拟日志行-300'),
    )
    expect(panel300Before).toHaveClass('is-even') // seq=300 -> 300 % 2 === 0 -> is-even

    // 倒序实时追加新行后，原有行（seq=300）的斑马纹不发生翻转，且滚动合并为单次 rAF
    scrollToSpy.mockClear()
    const initialLiveSource = MockEventSource.instances[0]
    initialLiveSource.emitOpen()
    initialLiveSource.emitBatch([makeRecord(301, { level: 'WARNING', message: '倒序新增条目' })], '301')
    await vi.advanceTimersByTimeAsync(200)
    await nextTick()
    const panel300After = Array.from(document.querySelectorAll('.logging-record-panel')).find(el =>
      el.textContent?.includes('虚拟日志行-300'),
    )
    expect(panel300After).toHaveClass('is-even')
    expect(scrollToSpy).toHaveBeenCalledTimes(1)
    expect(scrollToSpy).toHaveBeenCalledWith({ behavior: 'auto', top: 0 })

    // 模拟用户滚离顶部并筛选 ERROR，随后批量推入 1 条 INFO + 1 条 ERROR，仅匹配过滤的 ERROR 计入未读浮标
    await fireEvent.click(screen.getByRole('button', { name: 'ERROR' }))
    await vi.waitFor(() => expect(MockEventSource.instances.length).toBeGreaterThanOrEqual(2))

    const shell = container.querySelector('.logging-shell') as HTMLElement
    Object.defineProperty(shell, 'scrollTop', { configurable: true, value: 400 })
    await fireEvent.scroll(shell)

    const currentSource = MockEventSource.instances.at(-1)!
    currentSource.emitOpen()
    currentSource.emitBatch(
      [
        makeRecord(302, { level: 'INFO', message: '被过滤的新日志' }),
        makeRecord(303, { level: 'ERROR', message: '命中的新错误日志' }),
      ],
      '303',
    )
    await vi.advanceTimersByTimeAsync(200)
    await nextTick()

    expect(screen.getByRole('button', { name: '查看最新 (1)' })).toBeInTheDocument()

    // 200ms 防抖搜索
    await fireEvent.click(screen.getByRole('button', { name: '全部' }))
    const searchInput = screen.getByPlaceholderText('搜索日志内容')
    await fireEvent.update(searchInput, 'alpha.py')

    // 防抖窗口内（100ms）尚未提交
    await vi.advanceTimersByTimeAsync(100)
    await nextTick()
    expect(listText()).toContain('虚拟日志行-300')

    // 200ms 到期后生效
    await vi.advanceTimersByTimeAsync(150)
    await vi.waitFor(() => {
      expect(listText()).toContain('虚拟日志行-1')
      expect(listText()).not.toContain('虚拟日志行-300')
    })
  })

  it('后端 /system/logging/scopes 返回 404 时自动降级到旧单流模式，支持解析与状态指示', async () => {
    vi.spyOn(api, 'get').mockRejectedValue({
      response: { status: 404 },
    })

    await renderWithProviders(LoggingView, {
      props: { logfile: 'moviepilot.log' },
    })

    await vi.waitFor(() => {
      expect(screen.getByTestId('logging-status-pill')).toHaveTextContent('LEGACY')
    })

    // 降级模式不显示多板块左侧栏
    expect(document.querySelector('.logging-sidebar')).toBeNull()
    expect(MockEventSource.instances).toHaveLength(1)

    const legacySource = MockEventSource.instances[0]
    expect(legacySource.url).toContain('system/logging?logfile=moviepilot.log')
    legacySource.emitOpen()
    legacySource.emitMessage('【INFO】2026-12-04 10:00:01,123 - media.py - 旧后端兼容日志')
    await vi.advanceTimersByTimeAsync(150)
    await nextTick()

    const timeEl = document.querySelector('.logging-record-time')
    expect(timeEl?.textContent?.trim()).toBe('12-04 10:00:01')
    expect(timeEl?.getAttribute('title')).toContain('10:00:01,123')

    const lineBody = document.querySelector('.logging-record-body')?.textContent?.trim() ?? ''
    expect(lineBody).toBe('旧后端兼容日志')
    expect(lineBody).not.toContain('10:00:01,123')
    expect(lineBody).not.toContain('media.py - ')

    // 暂停后恢复保持 LEGACY 状态
    await fireEvent.click(screen.getByRole('button', { name: '暂停日志流' }))
    expect(screen.getByTestId('logging-status-pill')).toHaveTextContent('PAUSED')
    await fireEvent.click(screen.getByRole('button', { name: '恢复日志流' }))
    expect(screen.getByTestId('logging-status-pill')).toHaveTextContent('LEGACY')
  })

  it('/logging/scopes 返回 500 时展示错误态与重试按钮，点击重试后恢复正常加载', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    let shouldFail = true
    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url === 'system/logging/scopes') {
        if (shouldFail) {
          throw { response: { status: 500, data: { message: '后端日志索引服务不可用' } } }
        }
        return fullScopesResponse
      }
      if (url === 'system/logging/query') {
        return {
          scope: 'all',
          items: [makeRecord(1, { message: '恢复后的日志行' })],
          next_cursor: null,
          latest_seq: 1,
          has_more: false,
        } satisfies LogQueryResponse
      }
      return {}
    })

    await renderWithProviders(LoggingView, {
      props: { logfile: 'moviepilot.log' },
    })

    await vi.waitFor(() => {
      expect(screen.getByTestId('logging-error-state')).toBeInTheDocument()
    })
    expect(screen.getByTestId('logging-status-pill')).toHaveTextContent('加载失败')
    expect(screen.getByTestId('logging-error-state')).toHaveTextContent('后端日志索引服务不可用')
    expect(screen.queryByText('等待日志输出...')).toBeNull()

    shouldFail = false
    await fireEvent.click(screen.getByTestId('logging-error-retry-btn'))
    await vi.waitFor(() => {
      expect(listText()).toContain('恢复后的日志行')
    })
    expect(screen.queryByTestId('logging-error-state')).toBeNull()
    warnSpy.mockRestore()
  })

  it('SSE 重连达上限后显示「连接已断开」与手动「重新连接」入口，并在缺失 viewport.scrollTo 时不崩溃', async () => {
    // 模拟缺少 scrollTo 方法的精简环境
    Object.defineProperty(Element.prototype, 'scrollTo', {
      configurable: true,
      value: undefined,
      writable: true,
    })

    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url === 'system/logging/scopes') return fullScopesResponse
      if (url === 'system/logging/query') {
        return {
          scope: 'all',
          items: [makeRecord(8, { message: '断连前已有日志' })],
          next_cursor: null,
          latest_seq: 8,
          has_more: false,
        } satisfies LogQueryResponse
      }
      return {}
    })

    await renderWithProviders(LoggingView, {
      props: { logfile: 'moviepilot.log' },
    })

    await vi.waitFor(() => {
      expect(listText()).toContain('断连前已有日志')
    })
    await vi.advanceTimersByTimeAsync(50)

    for (let i = 0; i < 5; i += 1) {
      MockEventSource.instances.at(-1)!.emitError(true)
      await vi.advanceTimersByTimeAsync(20_000)
    }
    MockEventSource.instances.at(-1)!.emitError(true)
    await nextTick()

    expect(screen.getByTestId('logging-status-pill')).toHaveTextContent('连接已断开')
    const reconnectBtn = screen.getByTestId('logging-reconnect-btn')
    expect(reconnectBtn).toHaveTextContent('重新连接')

    const countBeforeReconnect = MockEventSource.instances.length
    await fireEvent.click(reconnectBtn)
    await nextTick()
    expect(MockEventSource.instances.length).toBe(countBeforeReconnect + 1)
    expect(MockEventSource.instances.at(-1)?.url).toContain('after_seq=8')
    MockEventSource.instances.at(-1)!.emitOpen()
    await nextTick()
    expect(screen.getByTestId('logging-status-pill')).toHaveTextContent('LIVE')
    expect(screen.queryByTestId('logging-reconnect-btn')).toBeNull()
  })

  it('默认精简前置与行尾冗余标签保证正文可读性，支持工具栏一键展开完整链路标签', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url === 'system/logging/scopes') return fullScopesResponse
      if (url === 'system/logging/query') {
        return {
          scope: 'all',
          items: [
            makeRecord(20, {
              scope: 'workflow',
              source: 'search.py',
              workflow_id: 2,
              trace_id: '3030d4fe1111',
              job_id: 'workflow-2',
              message: '站点搜索进度：1 / 3',
            }),
          ],
          next_cursor: null,
          latest_seq: 20,
          has_more: false,
        } satisfies LogQueryResponse
      }
      return {}
    })

    await renderWithProviders(LoggingView, {
      props: { logfile: 'moviepilot.log' },
    })

    await vi.waitFor(() => {
      expect(listText()).toContain('站点搜索进度：1 / 3')
    })

    // 汇总视图使用极简短板块标（3 字内），正文不含重复时间且早于行尾元信息渲染
    expect(document.querySelector('.logging-record-scope')?.textContent?.trim()).toBe('工作流')
    expect(document.querySelector('.logging-record-body')?.textContent?.trim()).toBe('站点搜索进度：1 / 3')
    const panelChildren = Array.from(document.querySelector('.logging-record-panel')?.children ?? [])
    expect(panelChildren[0]).toHaveClass('logging-record-body')
    expect(panelChildren[1]).toHaveClass('logging-record-meta')

    // 默认精简模式仅保留核心业务标 wf#2，隐藏 trace 与语义重复的 job:workflow-2
    expect(screen.getByRole('button', { name: 'wf#2' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'trace:3030d4fe' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'job:workflow-2' })).toBeNull()

    // 开启工具栏「显示完整链路标签」后展开全部标签并持久化
    await fireEvent.click(screen.getByTestId('logging-detail-tags-toggle'))
    expect(localStorage.getItem('MP_LOG_SHOW_DETAIL_TAGS')).toBe('1')
    expect(screen.getByRole('button', { name: 'trace:3030d4fe' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'job:workflow-2' })).toBeInTheDocument()
  })
})
