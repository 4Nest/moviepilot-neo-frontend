import api from '@/api'
import type { LogQueryResponse, LogRecordItem, LogScopesResponse } from '@/api/types'
import {
  MAX_RECONNECT_ATTEMPTS,
  MAX_SCOPED_LOG_RECORDS,
  resolveLogDownloadTarget,
  resolveLogDownloadUrl,
  resolveLogfileFromScope,
  resolveLogWindowUrl,
  resolveScopeFromLogfile,
  toViewEntryFromRecord,
  useScopedLogs,
} from '@/composables/useScopedLogs'
import { useAuthStore } from '@/stores'
import { sseManagerSingleton } from '@/utils/sseManager'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, h, nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** 轻量可编程 MockEventSource，用于测试命名事件 `batch`、断连重连与 `after_seq`。 */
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
    epoch_ms: 1764842400000 + seq * 1000,
    level: 'INFO',
    scope: 'subscribe',
    source: 'subscribe.py',
    message: `日志消息-${seq}`,
    trace_id: null,
    subscribe_id: null,
    workflow_id: null,
    job_id: null,
    plugin_id: null,
    raw: `【INFO】2026-12-04 10:00:00,123 - [subscribe] subscribe.py - 日志消息-${seq}`,
    ...overrides,
  }
}

const sampleScopesResponse: LogScopesResponse = {
  scopes: [
    {
      id: 'all',
      name: '全部汇总',
      description: '全板块汇总',
      category: 'overview',
      file_size: 2048,
      latest_seq: 10,
      error_count_1h: 2,
      warn_count_1h: 3,
    },
    {
      id: 'subscribe',
      name: '订阅与追更',
      description: '订阅任务',
      category: 'business',
      file_size: 1024,
      latest_seq: 10,
      error_count_1h: 1,
      warn_count_1h: 2,
    },
    {
      id: 'plugin',
      name: '插件运行',
      description: '插件日志',
      category: 'plugin',
      file_size: 512,
      latest_seq: 4,
      error_count_1h: 0,
      warn_count_1h: 1,
    },
  ],
  plugins: [
    {
      id: 'plugin:demo',
      plugin_id: 'demo',
      name: '示例插件',
      file_size: 512,
      latest_seq: 4,
      error_count_1h: 0,
      warn_count_1h: 1,
    },
  ],
  total_size: 4096,
  total_quota_mb: 200,
}

function mountComposable(options: Parameters<typeof useScopedLogs>[0] = {}) {
  let exposed!: ReturnType<typeof useScopedLogs>
  const Harness = defineComponent({
    setup() {
      exposed = useScopedLogs(options)
      return () => h('div')
    },
  })
  const wrapper = mount(Harness)
  return { wrapper, state: exposed }
}

describe('useScopedLogs 工具函数与核心引擎', () => {
  let originalEventSource: typeof globalThis.EventSource

  beforeEach(() => {
    vi.useFakeTimers()
    setActivePinia(createPinia())
    const authStore = useAuthStore()
    authStore.token = 'test-bearer-token'
    MockEventSource.instances = []
    originalEventSource = globalThis.EventSource
    globalThis.EventSource = MockEventSource as unknown as typeof EventSource
  })

  afterEach(() => {
    sseManagerSingleton.closeAllManagers()
    globalThis.EventSource = originalEventSource
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('正确映射板块、旧 logfile、下载目标与新窗口 URL，并零正则转换 LogRecordItem', () => {
    expect(resolveScopeFromLogfile('moviepilot.log')).toBe('all')
    expect(resolveScopeFromLogfile('plugins/myplugin.log')).toBe('plugin:myplugin')
    expect(resolveScopeFromLogfile('scopes/subscribe.log')).toBe('subscribe')

    expect(resolveLogfileFromScope('all')).toBe('moviepilot.log')
    expect(resolveLogfileFromScope('subscribe')).toBe('scopes/subscribe.log')
    expect(resolveLogfileFromScope('plugin:myplugin')).toBe('plugins/myplugin.log')

    expect(resolveLogDownloadTarget('all')).toBe('moviepilot')
    expect(resolveLogDownloadTarget('subscribe')).toBe('scope:subscribe')
    expect(resolveLogDownloadTarget('plugin:myplugin')).toBe('plugin:myplugin')

    expect(resolveLogDownloadUrl('all', '/api/v1/')).toBe('/api/v1/system/logging/download/moviepilot')
    expect(resolveLogDownloadUrl('download', '/api/v1/')).toBe('/api/v1/system/logging/download/scope:download')
    expect(resolveLogDownloadUrl('plugin:demo', '/api/v1/')).toBe('/api/v1/system/logging/download/plugin:demo')

    expect(resolveLogWindowUrl('all', '/api/v1/')).toBe('/api/v1/system/logging?length=-1&scope=all')
    expect(resolveLogWindowUrl('subscribe', '/api/v1/')).toBe(
      '/api/v1/system/logging?length=-1&logfile=scopes/subscribe.log&scope=subscribe',
    )
    expect(resolveLogWindowUrl('plugin:demo', '/api/v1/')).toBe(
      '/api/v1/system/logging?length=-1&logfile=plugins/demo.log&scope=plugin:demo',
    )

    const entry = toViewEntryFromRecord(
      makeRecord(42, {
        level: 'warn',
        trace_id: 'a1b2c3d4ef',
        subscribe_id: 7,
        workflow_id: 3,
        job_id: 'subscribe_refresh',
      }),
    )
    expect(entry.key).toBe('seq:42')
    expect(entry.stripeIndex).toBe(42)
    expect(entry.level).toBe('WARNING')
    expect(entry.secondDisplay).toBe('2026/12/04 10:00:42')
    expect(entry.timeDisplay).toBe('10:00:42,123')
    expect(entry.searchText).toContain('sub#7')
    expect(entry.searchText).toContain('wf#3')
    expect(entry.searchText).toContain('a1b2c3d4ef')
  })

  it('消费批量 SSE (event: batch)、不经 URL 泄露 token、携带 after_seq 无损续传不清屏，且按 2000 条环形缓冲截断', async () => {
    const apiGetSpy = vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url === 'system/logging/scopes') return sampleScopesResponse
      if (url === 'system/logging/query') {
        const res: LogQueryResponse = {
          scope: 'all',
          items: [makeRecord(10), makeRecord(11)],
          next_cursor: 'cursor-10',
          latest_seq: 11,
          has_more: true,
        }
        return res
      }
      return {}
    })

    const flushedBatches: number[] = []
    const { wrapper, state } = mountComposable({
      onBatchFlushed: appended => flushedBatches.push(appended.length),
    })

    await vi.waitFor(() => {
      expect(state.mode.value).toBe('scoped')
      expect(state.entries.value).toHaveLength(2)
    })

    expect(apiGetSpy).toHaveBeenCalledWith('system/logging/scopes')
    expect(MockEventSource.instances).toHaveLength(1)
    const firstSource = MockEventSource.instances[0]
    expect(firstSource.url).toContain('system/logging/stream?')
    expect(firstSource.url).not.toContain('token=')
    expect(firstSource.url).toContain('scope=all')
    expect(firstSource.url).toContain('after_seq=11')

    firstSource.emitOpen()
    expect(state.streamStatus.value).toBe('live')

    // 推送一批包含重复 seq=11 与新 seq=12/13 的事件
    firstSource.emitBatch([makeRecord(11), makeRecord(12), makeRecord(13)], '13')
    // 150ms 批刷窗口 + rAF
    await vi.advanceTimersByTimeAsync(200)
    await nextTick()

    expect(state.entries.value.map(item => item.seq)).toEqual([10, 11, 12, 13])
    expect(state.latestSeq.value).toBe(13)
    expect(flushedBatches).toEqual([2])

    // 模拟断连重连：应进入 reconnecting，并在退避后以 after_seq=13 续传，绝不清屏
    firstSource.emitError(true)
    expect(state.streamStatus.value).toBe('reconnecting')
    expect(state.entries.value.map(item => item.seq)).toEqual([10, 11, 12, 13])

    await vi.advanceTimersByTimeAsync(1600)
    expect(MockEventSource.instances).toHaveLength(2)
    const reconnectedSource = MockEventSource.instances[1]
    expect(reconnectedSource.url).toContain('after_seq=13')
    expect(state.entries.value.map(item => item.seq)).toEqual([10, 11, 12, 13])

    // 推送超限批次验证 2,000 条环形缓冲上限截断
    reconnectedSource.emitOpen()
    const burst = Array.from({ length: MAX_SCOPED_LOG_RECORDS + 150 }, (_, idx) => makeRecord(100 + idx))
    reconnectedSource.emitBatch(burst, String(100 + MAX_SCOPED_LOG_RECORDS + 149))
    await vi.advanceTimersByTimeAsync(200)
    await nextTick()

    expect(state.entries.value).toHaveLength(MAX_SCOPED_LOG_RECORDS)
    expect(state.entries.value[0].seq).toBe(250)
    expect(state.entries.value.at(-1)?.seq).toBe(100 + MAX_SCOPED_LOG_RECORDS + 149)

    wrapper.unmount()
    expect(reconnectedSource.closed).toBe(true)
  })

  it('支持游标 before_cursor 加载更早历史、时间窗 since 传参及链路穿透筛选', async () => {
    const queryCalls: Array<Record<string, unknown>> = []
    vi.spyOn(api, 'get').mockImplementation(async (url: string, config?: { params?: Record<string, unknown> }) => {
      if (url === 'system/logging/scopes') return sampleScopesResponse
      if (url === 'system/logging/query') {
        queryCalls.push({ ...(config?.params ?? {}) })
        if (config?.params?.before_cursor === 'cursor-20') {
          return {
            scope: String(config.params.scope),
            items: [makeRecord(18), makeRecord(19)],
            next_cursor: null,
            latest_seq: 21,
            has_more: false,
          } satisfies LogQueryResponse
        }
        return {
          scope: String(config?.params?.scope ?? 'all'),
          items: [makeRecord(20), makeRecord(21)],
          next_cursor: 'cursor-20',
          latest_seq: 21,
          has_more: true,
        } satisfies LogQueryResponse
      }
      return {}
    })

    const { wrapper, state } = mountComposable()
    await vi.waitFor(() => expect(state.entries.value).toHaveLength(2))
    expect(state.hasMore.value).toBe(true)

    const loadedCount = await state.loadOlderHistory()
    expect(loadedCount).toBe(2)
    expect(state.entries.value.map(item => item.seq)).toEqual([18, 19, 20, 21])
    expect(state.hasMore.value).toBe(false)
    expect(queryCalls[1]).toMatchObject({ before_cursor: 'cursor-20', scope: 'all' })

    // 切换时间窗与链路筛选
    state.selectedTimeRange.value = '1h'
    state.applyCorrelationFilter('subscribe', 42, false)
    state.applyCorrelationFilter('trace', 'deadbeef', false)
    await vi.waitFor(() => expect(queryCalls.length).toBeGreaterThanOrEqual(3))

    const lastParams = queryCalls.at(-1)!
    expect(lastParams.subscribe_id).toBe(42)
    expect(lastParams.trace_id).toBe('deadbeef')
    expect(typeof lastParams.since).toBe('number')

    // 暂停后恢复携带 after_seq 不清屏
    state.pauseStream()
    expect(state.streamStatus.value).toBe('paused')
    const countBeforeResume = MockEventSource.instances.length
    state.resumeStream()
    expect(MockEventSource.instances.length).toBe(countBeforeResume + 1)
    expect(MockEventSource.instances.at(-1)?.url).toContain('after_seq=21')

    wrapper.unmount()
  })

  it('当后端 /system/logging/scopes 返回 404 时自动无缝降级到旧单流模式', async () => {
    vi.spyOn(api, 'get').mockRejectedValue({
      response: { status: 404 },
    })

    const { wrapper, state } = mountComposable({ logfile: 'moviepilot.log' })

    await vi.waitFor(() => {
      expect(state.mode.value).toBe('legacy')
    })

    expect(state.streamStatus.value).toBe('legacy')
    expect(MockEventSource.instances).toHaveLength(1)
    const legacySource = MockEventSource.instances[0]
    expect(legacySource.url).toContain('system/logging?logfile=moviepilot.log')

    legacySource.emitOpen()
    legacySource.emitMessage('【INFO】2026-12-04 10:00:01,123 - media.py - 降级旧流日志')
    await vi.advanceTimersByTimeAsync(150)
    await nextTick()

    expect(state.entries.value).toHaveLength(1)
    expect(state.entries.value[0].message).toBe('降级旧流日志')
    expect(state.entries.value[0].source).toBe('media.py')
    expect(state.entries.value[0].stripeIndex).toBe(1)

    wrapper.unmount()
  })

  it('切后台 5 秒后自动关闭连接，回前台时携带最新 after_seq 无损续传且绝不清屏', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url === 'system/logging/scopes') return sampleScopesResponse
      if (url === 'system/logging/query') {
        return {
          scope: 'all',
          items: [makeRecord(30), makeRecord(31)],
          next_cursor: null,
          latest_seq: 31,
          has_more: false,
        } satisfies LogQueryResponse
      }
      return {}
    })

    const hiddenSpy = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    const { wrapper, state } = mountComposable()
    await vi.waitFor(() => expect(state.entries.value).toHaveLength(2))

    const initialSource = MockEventSource.instances[0]
    initialSource.emitOpen()
    initialSource.emitBatch([makeRecord(32)], '32')
    await vi.advanceTimersByTimeAsync(200)
    await nextTick()
    expect(state.entries.value.map(item => item.seq)).toEqual([30, 31, 32])

    // 切到后台，超过 5 秒后连接关闭，但已显示的 3 条日志纹丝不动
    hiddenSpy.mockReturnValue(true)
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(5100)
    expect(initialSource.closed).toBe(true)
    expect(state.entries.value.map(item => item.seq)).toEqual([30, 31, 32])

    // 切回前台，自动重建连接并携带 after_seq=32 续传，不清屏
    hiddenSpy.mockReturnValue(false)
    document.dispatchEvent(new Event('visibilitychange'))
    expect(MockEventSource.instances).toHaveLength(2)
    const resumedSource = MockEventSource.instances[1]
    expect(resumedSource.url).toContain('after_seq=32')

    resumedSource.emitOpen()
    resumedSource.emitBatch([makeRecord(33)], '33')
    await vi.advanceTimersByTimeAsync(200)
    await nextTick()
    expect(state.entries.value.map(item => item.seq)).toEqual([30, 31, 32, 33])

    wrapper.unmount()
  })

  it('为磁盘历史 seq=0 分配唯一渲染键与递增斑马纹，并对 SSE 非正 seq 帧执行指纹去重', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url === 'system/logging/scopes') return sampleScopesResponse
      if (url === 'system/logging/query') {
        return {
          scope: 'all',
          items: [
            makeRecord(0, { timestamp: '2026-12-04 09:59:01,000', message: '磁盘历史-1' }),
            makeRecord(0, { timestamp: '2026-12-04 09:59:02,000', message: '磁盘历史-2' }),
            makeRecord(0, { timestamp: '2026-12-04 09:59:03,000', message: '磁盘历史-3' }),
            makeRecord(0, { timestamp: '2026-12-04 09:59:04,000', message: '磁盘历史-4' }),
            makeRecord(0, { timestamp: '2026-12-04 09:59:05,000', message: '磁盘历史-5' }),
            makeRecord(10, { message: '内存日志-10' }),
          ],
          next_cursor: null,
          latest_seq: 10,
          has_more: false,
        } satisfies LogQueryResponse
      }
      return {}
    })

    const { wrapper, state } = mountComposable()
    await vi.waitFor(() => expect(state.entries.value).toHaveLength(6))

    const keys = state.entries.value.map(item => item.key)
    expect(new Set(keys).size).toBe(6)
    expect(keys.filter(key => key === 'seq:0')).toHaveLength(0)

    const diskEntries = state.entries.value.slice(0, 5)
    for (let i = 1; i < diskEntries.length; i += 1) {
      expect(diskEntries[i].stripeIndex).toBeGreaterThan(diskEntries[i - 1].stripeIndex)
    }

    // SSE 重复推送相同 seq=0 / seq=-1 记录应被指纹去重，杜绝无限追加
    const source = MockEventSource.instances[0]
    source.emitOpen()
    const dupZero = makeRecord(0, { timestamp: '2026-12-04 09:59:01,000', message: '磁盘历史-1' })
    const sseZero = makeRecord(0, { timestamp: '2026-12-04 10:01:00,000', message: 'SSE-零序号' })
    const sseNeg = makeRecord(-1, { timestamp: '2026-12-04 10:01:01,000', message: 'SSE-负序号' })
    source.emitBatch([dupZero, sseZero, sseZero, sseNeg, sseNeg], '0')
    await vi.advanceTimersByTimeAsync(200)
    await nextTick()

    // 仅新增 1 条 sseZero 与 1 条 sseNeg（dupZero 命中磁盘指纹被跳过）
    expect(state.entries.value).toHaveLength(8)
    expect(new Set(state.entries.value.map(item => item.key)).size).toBe(8)
    expect(state.latestSeq.value).toBe(10)

    // 再次推送完全相同的 seq=0 / seq=-1 记录不再增长
    source.emitBatch([sseZero, sseNeg], '0')
    await vi.advanceTimersByTimeAsync(200)
    await nextTick()
    expect(state.entries.value).toHaveLength(8)

    wrapper.unmount()
  })

  it('SSE 收到乱序 seq 帧时按 seq 升序插入，保持实时记录单调递增', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url === 'system/logging/scopes') return sampleScopesResponse
      if (url === 'system/logging/query') {
        return {
          scope: 'all',
          items: [
            makeRecord(0, { timestamp: '2026-12-04 09:59:00,000', message: '磁盘前置行' }),
            makeRecord(10),
            makeRecord(12),
          ],
          next_cursor: null,
          latest_seq: 12,
          has_more: false,
        } satisfies LogQueryResponse
      }
      return {}
    })

    const { wrapper, state } = mountComposable()
    await vi.waitFor(() => expect(state.entries.value).toHaveLength(3))

    const source = MockEventSource.instances[0]
    source.emitOpen()
    source.emitBatch([makeRecord(20)], '20')
    await vi.advanceTimersByTimeAsync(200)
    source.emitBatch([makeRecord(18), makeRecord(15)], '18')
    await vi.advanceTimersByTimeAsync(200)
    source.emitBatch([makeRecord(25), makeRecord(26)], '26')
    await vi.advanceTimersByTimeAsync(200)
    await nextTick()

    expect(state.entries.value.map(item => item.seq)).toEqual([0, 10, 12, 15, 18, 20, 25, 26])
    wrapper.unmount()
  })

  it('/logging/scopes 返回非 404 错误（500）时进入错误态而非误入 scoped 或虚假重连，且支持手动重试恢复', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    let failScopes = true
    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url === 'system/logging/scopes') {
        if (failScopes) {
          throw { response: { status: 500, data: { message: '日志服务异常' } } }
        }
        return sampleScopesResponse
      }
      if (url === 'system/logging/query') {
        return {
          scope: 'all',
          items: [makeRecord(1, { message: '重试后恢复日志' })],
          next_cursor: null,
          latest_seq: 1,
          has_more: false,
        } satisfies LogQueryResponse
      }
      return {}
    })

    const { wrapper, state } = mountComposable()
    await vi.waitFor(() => {
      expect(state.isInitialLoading.value).toBe(false)
      expect(state.streamStatus.value).toBe('error')
    })

    expect(state.mode.value).toBe('detecting')
    expect(state.loadError.value).toBe('日志服务异常')
    expect(MockEventSource.instances).toHaveLength(0)

    // 恢复后端后调用 reconnectStream 应重新初始化并进入 live 状态
    failScopes = false
    await state.reconnectStream()
    await vi.waitFor(() => {
      expect(state.mode.value).toBe('scoped')
      expect(state.entries.value).toHaveLength(1)
    })
    expect(state.loadError.value).toBeNull()
    expect(MockEventSource.instances).toHaveLength(1)

    warnSpy.mockRestore()
    wrapper.unmount()
  })

  it('SSE 重连达到上限（5 次）后切换为 disconnected，手动 reconnectStream 清零计数并以 after_seq 重连不清屏', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url === 'system/logging/scopes') return sampleScopesResponse
      if (url === 'system/logging/query') {
        return {
          scope: 'all',
          items: [makeRecord(50)],
          next_cursor: null,
          latest_seq: 50,
          has_more: false,
        } satisfies LogQueryResponse
      }
      return {}
    })

    const { wrapper, state } = mountComposable()
    await vi.waitFor(() => expect(MockEventSource.instances).toHaveLength(1))

    // 初始连接 + 5 次自动重连全部失败
    for (let attempt = 0; attempt < MAX_RECONNECT_ATTEMPTS; attempt += 1) {
      const current = MockEventSource.instances.at(-1)!
      current.emitError(true)
      expect(state.streamStatus.value).toBe('reconnecting')
      await vi.advanceTimersByTimeAsync(20_000)
    }

    expect(MockEventSource.instances).toHaveLength(MAX_RECONNECT_ATTEMPTS + 1)

    // 第 5 次重连再次失败后达到上限，应停止调度并进入 disconnected
    MockEventSource.instances.at(-1)!.emitError(true)
    expect(state.streamStatus.value).toBe('disconnected')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(MockEventSource.instances).toHaveLength(MAX_RECONNECT_ATTEMPTS + 1)
    expect(state.entries.value.map(item => item.seq)).toEqual([50])

    // 手动触发 reconnectStream 应立即重建连接并携带 after_seq=50
    await state.reconnectStream()
    expect(MockEventSource.instances).toHaveLength(MAX_RECONNECT_ATTEMPTS + 2)
    const manualSource = MockEventSource.instances.at(-1)!
    expect(manualSource.url).toContain('after_seq=50')
    manualSource.emitOpen()
    expect(state.streamStatus.value).toBe('live')

    wrapper.unmount()
  })

  it('readyState 处于 CONNECTING 触发 onerror 时仍主动关闭旧流走指数退避重连，且 legacy 切源可重建对应日志文件流', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url === 'system/logging/scopes') return sampleScopesResponse
      if (url === 'system/logging/query') {
        return {
          scope: 'all',
          items: [makeRecord(70)],
          next_cursor: null,
          latest_seq: 70,
          has_more: false,
        } satisfies LogQueryResponse
      }
      return {}
    })

    const { wrapper, state } = mountComposable()
    await vi.waitFor(() => expect(MockEventSource.instances).toHaveLength(1))

    const initialSource = MockEventSource.instances[0]
    initialSource.emitOpen()
    initialSource.emitBatch([makeRecord(71)], '71')
    await vi.advanceTimersByTimeAsync(200)
    await nextTick()

    // 模拟 502 / 断网时浏览器保持 CONNECTING(0) 触发 onerror：必须主动 close 并按最新 after_seq=71 退避重连
    initialSource.readyState = MockEventSource.CONNECTING
    initialSource.emitError(false)
    expect(initialSource.closed).toBe(true)
    expect(state.streamStatus.value).toBe('reconnecting')

    await vi.advanceTimersByTimeAsync(1600)
    expect(MockEventSource.instances).toHaveLength(2)
    expect(MockEventSource.instances[1].url).toContain('after_seq=71')

    // 当 authStore.token 被清空（401 登出）时发生 onerror 立即停止重连进入 disconnected
    useAuthStore().token = null
    MockEventSource.instances[1].emitError(false)
    expect(state.streamStatus.value).toBe('disconnected')
    await vi.advanceTimersByTimeAsync(20_000)
    expect(MockEventSource.instances).toHaveLength(2)

    wrapper.unmount()

    // 验证 legacy 模式下切换 activeScope 能够正确关闭旧流并切到新日志文件
    MockEventSource.instances = []
    vi.spyOn(api, 'get').mockRejectedValue({ response: { status: 404 } })
    const legacyMount = mountComposable({ logfile: 'moviepilot.log' })
    await vi.waitFor(() => expect(legacyMount.state.mode.value).toBe('legacy'))
    expect(MockEventSource.instances[0].url).toContain('logfile=moviepilot.log')

    legacyMount.state.selectScope('subscribe')
    await nextTick()
    expect(MockEventSource.instances[0].closed).toBe(true)
    expect(MockEventSource.instances.at(-1)?.url).toContain('logfile=scopes%2Fsubscribe.log')
    legacyMount.wrapper.unmount()
  })
})
