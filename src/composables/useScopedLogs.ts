import api, { getApiErrorMessage, isRequestCanceledError } from '@/api'
import type {
  LogPluginScopeInfo,
  LogQueryResponse,
  LogRecordItem,
  LogScopeCategory,
  LogScopeId,
  LogScopeInfo,
  LogScopesResponse,
} from '@/api/types'
import { useAuthStore } from '@/stores'
import { addBackgroundTimer, removeBackgroundTimer } from '@/utils/backgroundManager'
import { sseManagerSingleton, type SSEConnectionStatus, type SSEManager } from '@/utils/sseManager'
import {
  computed,
  onActivated,
  onDeactivated,
  onMounted,
  onUnmounted,
  ref,
  shallowRef,
  unref,
  watch,
  type MaybeRef,
} from 'vue'

/** 单行旧版文本日志的结构化解析结果（供兼容模式与单元测试共用）。 */
export type ParsedLog = {
  level: string
  appName: string
  timestamp: string
  source: string
  message: string
  structured: boolean
}

/** 供虚拟滚动视口直接渲染的扁平日志视图条目。 */
export interface LogViewEntry {
  /** 唯一渲染键：scoped 内存条目为 `seq:<seq>`，磁盘回读/非正序号条目为 `disk:<id>`，legacy 模式为 `legacy:<id>`。 */
  key: string
  /** 斑马纹奇偶基数：正序号固定按 `seq`，非正序号/legacy 固定按严格递增本地序号。 */
  stripeIndex: number
  /** 后端全局单调序号（兼容模式下为 0）。 */
  seq: number
  /** 本地自增序号。 */
  id: number
  /** 原始时间字符串（YYYY-MM-DD HH:mm:ss,mmm）。 */
  timestamp: string
  /** 毫秒级时间戳，用于时间窗过滤。 */
  epochMs: number | null
  /** 秒级展示时间（YYYY/MM/DD HH:mm:ss）。 */
  secondDisplay: string
  /** 精确到毫秒的时分秒展示（HH:mm:ss,mmm）。 */
  timeDisplay: string
  /** 规范化日志级别（DEBUG/INFO/WARNING/ERROR/CRITICAL 等）。 */
  level: string
  /** 展示用级别标签（如 `INFO:`）。 */
  displayLevel: string
  /** 归属板块 ID（如 `subscribe`、`plugin:myplugin`）。 */
  scope: string
  /** 日志来源模块（如 `subscribe.py`）。 */
  source: string
  /** 兼容展示标签（如旧版 `[moviepilot]`）。 */
  appName: string
  /** 日志正文内容。 */
  message: string
  /** 链路追踪 ID。 */
  traceId: string | null
  /** 关联订阅 ID。 */
  subscribeId: number | null
  /** 关联工作流 ID。 */
  workflowId: number | null
  /** 关联定时任务 ID。 */
  jobId: string | null
  /** 关联插件 ID。 */
  pluginId: string | null
  /** 原始整行日志。 */
  raw: string
  /** 预计算小写检索字符串，避免每次过滤重复拼接转换。 */
  searchText: string
}

/** 日志时间窗快捷选项。 */
export type LogTimeRange = 'all' | '15m' | '1h' | '6h' | '24h'

/** 日志系统运行模式。 */
export type LogSystemMode = 'detecting' | 'scoped' | 'legacy'

/** 实时日志流状态。 */
export type LogStreamStatus = 'live' | 'paused' | 'reconnecting' | 'disconnected' | 'error' | 'legacy' | 'connecting'

/** 关联链路筛选项类型。 */
export type LogCorrelationKind = 'trace' | 'subscribe' | 'workflow' | 'job'

/** 标准日志板块静态展示定义（顺序与后端 11 板块 MECE 矩阵严格一致）。 */
export interface StandardLogScopeMeta {
  id: LogScopeId
  icon: string
  category: LogScopeCategory
  defaultName: string
}

export const STANDARD_LOG_SCOPES: readonly StandardLogScopeMeta[] = [
  { id: 'all', icon: 'mdi-view-list-outline', category: 'overview', defaultName: '全部汇总' },
  { id: 'subscribe', icon: 'mdi-rss', category: 'business', defaultName: '订阅与追更' },
  { id: 'search', icon: 'mdi-magnify', category: 'business', defaultName: '搜索与站点' },
  { id: 'download', icon: 'mdi-download-outline', category: 'business', defaultName: '下载与任务' },
  { id: 'transfer', icon: 'mdi-file-move-outline', category: 'business', defaultName: '整理与刮削' },
  { id: 'metadata', icon: 'mdi-tag-text-outline', category: 'business', defaultName: '识别与元数据' },
  { id: 'mediaserver', icon: 'mdi-play-box-multiple-outline', category: 'business', defaultName: '媒体服务器' },
  { id: 'workflow', icon: 'mdi-sitemap-outline', category: 'business', defaultName: '工作流与计划任务' },
  { id: 'notification', icon: 'mdi-bell-outline', category: 'business', defaultName: '通知与消息' },
  { id: 'plugin', icon: 'mdi-puzzle-outline', category: 'plugin', defaultName: '插件运行' },
  { id: 'system', icon: 'mdi-cog-outline', category: 'system', defaultName: '系统与异常' },
] as const

export const DEFAULT_LOG_LEVELS = ['DEBUG', 'INFO', 'WARNING', 'ERROR'] as const
export const HIDDEN_LOG_LEVELS = ['TRACE', 'CRITICAL'] as const
export const MAX_SCOPED_LOG_RECORDS = 2000
export const SCOPED_FLUSH_INTERVAL_MS = 150
export const LEGACY_FLUSH_INTERVAL_MS = 80
export const SEARCH_DEBOUNCE_MS = 200
export const INITIAL_QUERY_LIMIT = 200
export const SCOPES_REFRESH_INTERVAL_MS = 15_000
export const BACKGROUND_CLOSE_DELAY_MS = 5000
export const BASE_RECONNECT_DELAY_MS = 1500
export const MAX_RECONNECT_DELAY_MS = 15_000
export const MAX_RECONNECT_ATTEMPTS = 5

const TIME_RANGE_DURATION_MS: Record<Exclude<LogTimeRange, 'all'>, number> = {
  '15m': 15 * 60 * 1000,
  '1h': 60 * 60 * 1000,
  '6h': 6 * 60 * 60 * 1000,
  '24h': 24 * 60 * 60 * 1000,
}

const CARRIAGE_RETURN_PATTERN = /\r/g
const LINE_BREAK_PATTERN = /\r?\n/
const TRAILING_COLON_PATTERN = /:$/
const WHITESPACE_PATTERN = /\s/
const TIMESTAMP_PATTERN = /\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?(?:,\d{3})?)?/
const LEADING_TIMESTAMP_PATTERN = /^(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:,\d{3})?)/
const PYTHON_LEVEL_PATTERN = /^([A-Za-z]+):[ \t]+/
const BRACKET_LEVEL_PATTERN = /^【([^】]+)】/
const TIMESTAMP_FIRST_PATTERN =
  /^(\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?(?:,\d{3})?)?)[ \t]+\[?([A-Za-z]+)\]?:?(?=$|[ \t])/
const INLINE_LEVEL_PATTERN = /^\[?([A-Za-z]+)\]?:?[ \t]+/
const STANDARD_SCOPE_ID_SET = new Set<string>(STANDARD_LOG_SCOPES.map(item => item.id))

/** 规范化后端 API 根路径，确保以 `/` 结尾。 */
export function normalizeApiBaseUrl(baseUrl: string | undefined = import.meta.env.VITE_API_BASE_URL): string {
  const raw = (baseUrl ?? '/api/v1/').trim()
  if (!raw) return '/api/v1/'
  return raw.endsWith('/') ? raw : `${raw}/`
}

/** 将传统日志文件路径（如 `plugins/myplugin.log`）映射为标准板块 ID。 */
export function resolveScopeFromLogfile(logfile?: string | null): string {
  const normalized = (logfile ?? '').trim().replace(/^\/+/, '')
  if (!normalized || normalized === 'moviepilot.log') {
    return 'all'
  }
  if (normalized.startsWith('plugins/') && normalized.endsWith('.log')) {
    const pluginId = normalized.slice('plugins/'.length, -'.log'.length).trim()
    if (pluginId) {
      return `plugin:${pluginId}`
    }
  }
  if (normalized.startsWith('scopes/') && normalized.endsWith('.log')) {
    const scopeId = normalized.slice('scopes/'.length, -'.log'.length).trim()
    if (scopeId) {
      return scopeId
    }
  }
  return 'all'
}

/** 将板块 ID 反向映射为对应落盘日志文件相对路径（供旧版降级与新窗口打开复用）。 */
export function resolveLogfileFromScope(scope: string): string {
  const normalized = scope.trim()
  if (!normalized || normalized === 'all') {
    return 'moviepilot.log'
  }
  if (normalized.startsWith('plugin:')) {
    const pluginId = normalized.slice('plugin:'.length).trim()
    return pluginId ? `plugins/${pluginId}.log` : 'scopes/plugin.log'
  }
  return `scopes/${normalized}.log`
}

/** 根据当前板块生成 `/api/v1/system/logging/download/{target}` 的下载目标标识。 */
export function resolveLogDownloadTarget(scope: string): string {
  const normalized = scope.trim()
  if (!normalized || normalized === 'all') {
    return 'moviepilot'
  }
  if (normalized.startsWith('plugin:')) {
    const pluginId = normalized.slice('plugin:'.length).trim()
    return pluginId ? `plugin:${encodeURIComponent(pluginId)}` : 'scope:plugin'
  }
  return `scope:${encodeURIComponent(normalized)}`
}

/** 生成按当前板块下载日志压缩包的完整 URL。 */
export function resolveLogDownloadUrl(scope: string, apiBaseUrl?: string): string {
  const base = normalizeApiBaseUrl(apiBaseUrl)
  return `${base}system/logging/download/${resolveLogDownloadTarget(scope)}`
}

/** 生成在新窗口中打开当前板块完整原始日志的 URL（同时携带 `logfile` 与 `scope` 参数）。 */
export function resolveLogWindowUrl(scope: string, apiBaseUrl?: string): string {
  const base = normalizeApiBaseUrl(apiBaseUrl)
  const normalized = scope.trim() || 'all'
  if (normalized === 'all') {
    return `${base}system/logging?length=-1&scope=all`
  }
  if (normalized.startsWith('plugin:')) {
    const pluginId = normalized.slice('plugin:'.length).trim()
    const encodedId = encodeURIComponent(pluginId)
    return `${base}system/logging?length=-1&logfile=plugins/${encodedId}.log&scope=plugin:${encodedId}`
  }
  const encodedScope = encodeURIComponent(normalized)
  return `${base}system/logging?length=-1&logfile=scopes/${encodedScope}.log&scope=${encodedScope}`
}

/** 获取指定板块的图标名称。 */
export function getLogScopeIcon(scopeId: string): string {
  if (scopeId.startsWith('plugin:')) {
    return 'mdi-puzzle-outline'
  }
  return STANDARD_LOG_SCOPES.find(item => item.id === scopeId)?.icon ?? 'mdi-text-box-outline'
}

/** 判断是否为 11 个标准板块之一。 */
export function isStandardLogScope(scopeId: string): boolean {
  return STANDARD_SCOPE_ID_SET.has(scopeId)
}

/** 规范化日志级别名称。 */
export function normalizeLogLevel(level: string): string {
  const normalizedLevel = level.trim().replace(TRAILING_COLON_PATTERN, '').toUpperCase()
  if (normalizedLevel === 'WARN') {
    return 'WARNING'
  }
  if (normalizedLevel === 'FATAL') {
    return 'CRITICAL'
  }
  return normalizedLevel
}

/** 移除日志文本中的 ANSI 颜色控制符（线性扫描，避免控制字符正则告警）。 */
function stripAnsi(text: string): string {
  if (!text.includes('\u001B[')) {
    return text
  }
  let result = ''
  let index = 0
  while (index < text.length) {
    if (text.charCodeAt(index) === 0x1b && text[index + 1] === '[') {
      let end = index + 2
      while (end < text.length && ((text[end] >= '0' && text[end] <= '9') || text[end] === ';')) {
        end += 1
      }
      if (text[end] === 'm') {
        index = end + 1
        continue
      }
    }
    result += text[index]
    index += 1
  }
  return result
}

/** 从日志文本中提取时间戳。 */
function extractTimestamp(text: string): string {
  return TIMESTAMP_PATTERN.exec(text)?.[0] ?? ''
}

/** 将日志时间戳转换为毫秒值。 */
function getTimestampMs(timestamp: string): number | null {
  if (!timestamp) {
    return null
  }
  const normalizedTimestamp = timestamp.replace(' ', 'T').replace(',', '.')
  const parsedTimestamp = Date.parse(normalizedTimestamp)
  return Number.isNaN(parsedTimestamp) ? null : parsedTimestamp
}

/** 格式化时间戳为秒级日期展示与时分秒毫秒展示（无正则开销）。 */
export function formatLogTimestampDisplay(timestamp: string): { secondDisplay: string; timeDisplay: string } {
  if (!timestamp) {
    return { secondDisplay: '', timeDisplay: '' }
  }
  const normalized = timestamp.replace('T', ' ')
  const secondDisplay = normalized.slice(0, 19).replaceAll('-', '/')
  const spaceIndex = normalized.indexOf(' ')
  const timeDisplay = spaceIndex >= 0 ? normalized.slice(spaceIndex + 1) : normalized
  return { secondDisplay, timeDisplay }
}

/** 从非标准结构化日志正文中提取消息内容。 */
function extractMessage(text: string): string {
  const sepIndex = text.indexOf(' - ')
  if (sepIndex === -1) {
    return text
  }
  return text.slice(sepIndex + 3) || text
}

/** 提取行首方括号包裹的应用名或板块前缀（如 `[moviepilot]` 或 `[scope|...]`）。 */
function extractLeadingTag(text: string): { tag: string; rest: string } {
  const trimmed = text.trimStart()
  if (!trimmed.startsWith('[')) {
    return { tag: '', rest: trimmed }
  }
  const closeIndex = trimmed.indexOf(']')
  if (closeIndex <= 1) {
    return { tag: '', rest: trimmed }
  }
  return {
    tag: trimmed.slice(1, closeIndex),
    rest: trimmed.slice(closeIndex + 1).trimStart(),
  }
}

/** 剥离时间戳或标签后可选的 `- ` 连接符（兼容真实落盘格式 `ts - source - msg`）。 */
function stripLeadingDash(text: string): string {
  const trimmed = text.trimStart()
  if (trimmed.startsWith('-')) {
    const afterDash = trimmed.slice(1)
    if (afterDash.length === 0 || afterDash[0] === ' ' || afterDash[0] === '\t') {
      return afterDash.trimStart()
    }
  }
  return trimmed
}

/** 按 `<source> - <message>` 拆分来源模块与正文。 */
function splitSourceAndMessage(text: string): { source: string; message: string } | null {
  const trimmed = text.trimStart()
  const sepIndex = trimmed.indexOf(' - ')
  if (sepIndex <= 0) {
    return null
  }
  const candidateSource = trimmed.slice(0, sepIndex).trim()
  if (!candidateSource || WHITESPACE_PATTERN.test(candidateSource)) {
    return null
  }
  return {
    source: candidateSource,
    message: trimmed.slice(sepIndex + 3),
  }
}

/** 解析包含可选标签、时间戳、来源与正文的日志主体。 */
function parseStructuredBody(body: string): {
  appName: string
  timestamp: string
  source: string
  message: string
  structured: boolean
} {
  const beforeTs = extractLeadingTag(body)
  let appName = beforeTs.tag
  const cursor = beforeTs.rest
  const tsMatch = LEADING_TIMESTAMP_PATTERN.exec(cursor)
  if (!tsMatch) {
    return {
      appName,
      timestamp: extractTimestamp(body),
      source: '',
      message: extractMessage(body),
      structured: false,
    }
  }

  const timestamp = tsMatch[1]
  let remainder = stripLeadingDash(cursor.slice(timestamp.length))

  if (!appName) {
    const afterTs = extractLeadingTag(remainder)
    if (afterTs.tag) {
      appName = afterTs.tag
      remainder = stripLeadingDash(afterTs.rest)
    }
  }

  const split = splitSourceAndMessage(remainder)
  if (split) {
    return {
      appName,
      timestamp,
      source: split.source,
      message: split.message,
      structured: true,
    }
  }

  return {
    appName,
    timestamp,
    source: '',
    message: extractMessage(body),
    structured: false,
  }
}

/** 解析不含时间戳的尾部 `[tag] source - message`。 */
function parseStructuredTail(body: string): {
  appName: string
  source: string
  message: string
  structured: boolean
} {
  const leading = extractLeadingTag(stripLeadingDash(body))
  const split = splitSourceAndMessage(stripLeadingDash(leading.rest))
  if (split) {
    return {
      appName: leading.tag,
      source: split.source,
      message: split.message,
      structured: true,
    }
  }

  return {
    appName: leading.tag,
    source: '',
    message: extractMessage(body),
    structured: false,
  }
}

/** 解析 Python 风格的日志行。 */
function parsePythonStyleLog(raw: string): ParsedLog | null {
  const match = PYTHON_LEVEL_PATTERN.exec(raw)
  if (!match) {
    return null
  }
  const level = normalizeLogLevel(match[1])
  if (!DEFAULT_LOG_LEVELS.includes(level as (typeof DEFAULT_LOG_LEVELS)[number])) {
    return null
  }
  const body = raw.slice(match[0].length).trim()
  return {
    level,
    ...parseStructuredBody(body),
  }
}

/** 解析中文方括号标记的日志行（兼容落盘格式、控制台格式及 `[scope|...]` 前缀）。 */
function parseBracketStyleLog(raw: string): ParsedLog | null {
  const match = BRACKET_LEVEL_PATTERN.exec(raw)
  if (!match) {
    return null
  }
  const level = normalizeLogLevel(match[1])
  const body = raw.slice(match[0].length).trim()
  return {
    level,
    ...parseStructuredBody(body),
  }
}

/** 解析以时间戳开头的日志行。 */
function parseTimestampFirstLog(raw: string): ParsedLog | null {
  const match = TIMESTAMP_FIRST_PATTERN.exec(raw)
  if (!match) {
    return null
  }
  const [, timestamp, rawLevel] = match
  const level = normalizeLogLevel(rawLevel)
  if (!DEFAULT_LOG_LEVELS.includes(level as (typeof DEFAULT_LOG_LEVELS)[number])) {
    return null
  }
  const body = raw.slice(match[0].length).trim()
  return {
    level,
    timestamp,
    ...parseStructuredTail(body),
  }
}

/** 解析以内联级别开头的日志行。 */
function parseInlineLevelLog(raw: string): ParsedLog | null {
  const match = INLINE_LEVEL_PATTERN.exec(raw)
  if (!match) {
    return null
  }
  const level = normalizeLogLevel(match[1])
  if (!DEFAULT_LOG_LEVELS.includes(level as (typeof DEFAULT_LOG_LEVELS)[number])) {
    return null
  }
  const body = raw.slice(match[0].length).trim()
  const timestamp = extractTimestamp(body)
  const bodyWithoutTimestamp = timestamp ? body.replace(timestamp, '').trim() : body
  return {
    level,
    timestamp,
    ...parseStructuredTail(bodyWithoutTimestamp),
  }
}

/** 将单行原始日志解析为结构化日志结果（供旧版降级模式与单元测试共用）。 */
export function parseLogLine(log: string): ParsedLog | null {
  const raw = stripAnsi(log).replace(CARRIAGE_RETURN_PATTERN, '').trimEnd()
  return (
    parsePythonStyleLog(raw) ?? parseBracketStyleLog(raw) ?? parseTimestampFirstLog(raw) ?? parseInlineLevelLog(raw)
  )
}

let fallbackDiskKeySeq = 0

/** 为非正 `seq` 日志构造去重指纹，防止 SSE 异常推送 `seq <= 0` 时无限重复追加。 */
export function buildNonPositiveSeqFingerprint(
  record: Pick<LogRecordItem, 'timestamp' | 'level' | 'scope' | 'source' | 'message' | 'raw'>,
): string {
  const level = normalizeLogLevel(record.level || '')
  const message = record.message ?? record.raw ?? ''
  return JSON.stringify([record.timestamp ?? '', level, record.scope ?? '', record.source ?? '', message])
}

/** 将新批次结构化条目并入现有列表：保证所有 `seq > 0` 实时记录严格按 `seq` 升序排列。 */
export function mergeScopedEntries(existing: LogViewEntry[], incoming: LogViewEntry[]): LogViewEntry[] {
  if (incoming.length === 0) return existing

  let lastPositiveSeq = 0
  for (let i = existing.length - 1; i >= 0; i -= 1) {
    if (existing[i].seq > 0) {
      lastPositiveSeq = existing[i].seq
      break
    }
  }

  let isInOrder = true
  let prevPositiveSeq = lastPositiveSeq
  for (const entry of incoming) {
    if (entry.seq > 0) {
      if (entry.seq < prevPositiveSeq) {
        isInOrder = false
        break
      }
      prevPositiveSeq = entry.seq
    }
  }

  if (isInOrder) {
    return [...existing, ...incoming]
  }

  const merged = [...existing]
  for (const entry of incoming) {
    if (entry.seq <= 0) {
      merged.push(entry)
      continue
    }
    const insertIndex = merged.findIndex(item => item.seq > entry.seq)
    if (insertIndex === -1) {
      merged.push(entry)
    } else {
      merged.splice(insertIndex, 0, entry)
    }
  }
  return merged
}

/** 将后端结构化 `LogRecordItem` 零正则转换为虚拟滚动展示条目，并预计算小写检索文本。 */
export function toViewEntryFromRecord(record: LogRecordItem, diskKeyId?: number): LogViewEntry {
  const level = normalizeLogLevel(record.level || '')
  const timestamp = record.timestamp ?? ''
  const { secondDisplay, timeDisplay } = formatLogTimestampDisplay(timestamp)
  const source = record.source ?? ''
  const scope = record.scope ?? ''
  const message = record.message ?? record.raw ?? ''
  const raw = record.raw ?? message
  const traceId = record.trace_id || null
  const subscribeId = typeof record.subscribe_id === 'number' ? record.subscribe_id : null
  const workflowId = typeof record.workflow_id === 'number' ? record.workflow_id : null
  const jobId = record.job_id || null
  const pluginId = record.plugin_id || null

  const searchParts = [level, scope, source, timestamp, message]
  if (traceId) searchParts.push(traceId)
  if (subscribeId !== null) searchParts.push(`sub#${subscribeId}`)
  if (workflowId !== null) searchParts.push(`wf#${workflowId}`)
  if (jobId) searchParts.push(jobId)
  if (pluginId) searchParts.push(pluginId)
  if (raw && raw !== message) searchParts.push(raw)

  const hasPositiveSeq = typeof record.seq === 'number' && Number.isFinite(record.seq) && record.seq > 0
  const normalizedSeq = typeof record.seq === 'number' && Number.isFinite(record.seq) ? record.seq : 0
  const resolvedDiskId = hasPositiveSeq ? 0 : (diskKeyId ?? ++fallbackDiskKeySeq)

  return {
    key: hasPositiveSeq ? `seq:${normalizedSeq}` : `disk:${resolvedDiskId}`,
    stripeIndex: hasPositiveSeq ? normalizedSeq : resolvedDiskId,
    seq: normalizedSeq,
    id: hasPositiveSeq ? normalizedSeq : resolvedDiskId,
    timestamp,
    epochMs: typeof record.epoch_ms === 'number' && Number.isFinite(record.epoch_ms) ? record.epoch_ms : null,
    secondDisplay,
    timeDisplay,
    level,
    displayLevel: `${level || 'LOG'}:`,
    scope,
    source,
    appName: '',
    message,
    traceId,
    subscribeId,
    workflowId,
    jobId,
    pluginId,
    raw,
    searchText: searchParts.join(' ').toLowerCase(),
  }
}

/** 判断请求异常是否为指定 HTTP 状态码。 */
function isHttpStatusError(error: unknown, status: number): boolean {
  if (typeof error !== 'object' || error === null || !('response' in error)) {
    return false
  }
  const response = (error as { response?: { status?: unknown } }).response
  return response?.status === status
}

/** 校验 SSE 推送负载是否为合法的 `LogRecordItem` 数组。 */
function parseBatchPayload(rawData: unknown): LogRecordItem[] {
  if (typeof rawData !== 'string' || !rawData.trim()) {
    return []
  }
  try {
    const parsed: unknown = JSON.parse(rawData)
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (item): item is LogRecordItem =>
          typeof item === 'object' &&
          item !== null &&
          typeof (item as { seq?: unknown }).seq === 'number' &&
          Number.isFinite((item as { seq: number }).seq),
      )
    }
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      typeof (parsed as { seq?: unknown }).seq === 'number' &&
      Number.isFinite((parsed as { seq: number }).seq)
    ) {
      return [parsed as LogRecordItem]
    }
  } catch (error) {
    console.warn('日志批量 SSE 负载解析失败:', error)
  }
  return []
}

export interface UseScopedLogsOptions {
  /** 固定板块模式（传入时隐藏多板块侧边栏，例如 `plugin:myplugin`）。 */
  fixedScope?: MaybeRef<string | undefined>
  /** 兼容旧版传入的日志文件（如 `moviepilot.log` 或 `plugins/myplugin.log`）。 */
  logfile?: MaybeRef<string | undefined>
  /** 非固定模式下的初始板块，默认为 `all`。 */
  initialScope?: string
  /** 每次批量刷入新条目后触发，可用于更新未读数或自动跟随最新行。 */
  onBatchFlushed?: (appended: LogViewEntry[]) => void
}

/**
 * 范围多板块日志核心组合式函数。
 *
 * 统一封装：
 * 1. 板块元数据加载、15 秒前台自动轻刷新与手动刷新；
 * 2. 结构化历史查询（`GET /system/logging/query`）与 `before_cursor` 游标向前翻页；
 * 3. 事件驱动批量 SSE（`event: batch`）、150ms + rAF 批刷与 2,000 条环形缓冲；
 * 4. 断连/切后台回前台携带 `after_seq` 无损续传（绝不清屏）；
 * 5. 老后端返回 404 时无缝自动降级到旧 `/system/logging` 单流模式。
 */
export function useScopedLogs(options: UseScopedLogsOptions = {}) {
  const authStore = useAuthStore()

  const resolvedInitialScope = () => {
    const fixed = unref(options.fixedScope)?.trim()
    if (fixed) return fixed
    const fromFile = resolveScopeFromLogfile(unref(options.logfile))
    if (fromFile !== 'all') return fromFile
    return options.initialScope?.trim() || 'all'
  }

  /** 是否处于固定单板块 / 单插件模式（如 PluginLogDialog）。 */
  const isFixedScopeMode = computed(() => {
    const fixed = unref(options.fixedScope)?.trim()
    if (fixed) return true
    const file = (unref(options.logfile) ?? '').trim().replace(/^\/+/, '')
    return file.startsWith('plugins/')
  })

  const mode = ref<LogSystemMode>('detecting')
  const streamStatus = ref<LogStreamStatus>('connecting')
  const loadError = ref<string | null>(null)
  const isInitialLoading = ref(true)
  const isLoadingOlder = ref(false)
  const isRefreshingScopes = ref(false)
  const isPaused = ref(false)

  const scopes = ref<LogScopeInfo[]>([])
  const plugins = ref<LogPluginScopeInfo[]>([])
  const totalSize = ref(0)
  const totalQuotaMb = ref(200)

  const activeScope = ref<string>(resolvedInitialScope())
  const selectedLevel = ref<string>('ALL')
  const searchQuery = ref<string | null>('')
  const debouncedSearchQuery = ref<string>('')
  const selectedTimeRange = ref<LogTimeRange>('all')

  const activeTraceId = ref<string | null>(null)
  const activeSubscribeId = ref<number | null>(null)
  const activeWorkflowId = ref<number | null>(null)
  const activeJobId = ref<string | null>(null)

  const entries = shallowRef<LogViewEntry[]>([])
  const nextCursor = ref<string | null>(null)
  const hasMore = ref(false)
  const latestSeq = ref(0)

  const instanceId = `scoped-logs-${Math.random().toString(36).slice(2, 10)}`
  const scopesTimerId = `${instanceId}:scopes-refresh`

  // 内部可变运行态（避免不必要响应式代理开销）
  let isUnmounted = false
  let loadGeneration = 0
  let activeQueryAbortController: AbortController | null = null
  let olderQueryAbortController: AbortController | null = null
  let searchDebounceTimerId: number | null = null
  let flushTimerId: number | null = null
  let flushRafId: number | null = null
  let scopedEventSource: EventSource | null = null
  let scopedReconnectTimerId: number | null = null
  let scopedBackgroundCloseTimerId: number | null = null
  let scopedReconnectAttempts = 0
  let isPageHidden = typeof document !== 'undefined' ? document.hidden : false
  let legacyManager: SSEManager | null = null
  let legacyUrl = ''
  let legacySequence = 0
  let nextDiskKeyId = 0
  const pendingRecords: LogRecordItem[] = []
  const pendingLegacyLines: string[] = []
  const seenSeqSet = new Set<number>()
  const seenNonPositiveFingerprints = new Set<string>()

  /** 当前左侧导航栏高亮的主板块 ID（选中具体插件时左侧仍高亮 `plugin`）。 */
  const activeNavScopeId = computed(() => (activeScope.value.startsWith('plugin:') ? 'plugin' : activeScope.value))

  /** 当前是否处于多板块插件浏览态（需要展示二级插件下拉选择器）。 */
  const showPluginSelector = computed(
    () => mode.value === 'scoped' && !isFixedScopeMode.value && activeNavScopeId.value === 'plugin',
  )

  /** 当前是否有任意关联链路筛选生效。 */
  const hasActiveCorrelation = computed(
    () =>
      Boolean(activeTraceId.value) ||
      activeSubscribeId.value !== null ||
      activeWorkflowId.value !== null ||
      Boolean(activeJobId.value),
  )

  /** 当前时间窗对应的起点毫秒时间戳（无限制时为 `null`）。 */
  const computeSinceEpochMs = (): number | null => {
    if (selectedTimeRange.value === 'all') return null
    return Date.now() - TIME_RANGE_DURATION_MS[selectedTimeRange.value]
  }

  /** 判断单条日志是否匹配当前级别、关键字、时间窗与链路筛选。 */
  function matchesEntryFilter(entry: LogViewEntry): boolean {
    if (selectedLevel.value !== 'ALL' && entry.level !== selectedLevel.value) {
      return false
    }
    if (activeTraceId.value && entry.traceId !== activeTraceId.value) {
      return false
    }
    if (activeSubscribeId.value !== null && entry.subscribeId !== activeSubscribeId.value) {
      return false
    }
    if (activeWorkflowId.value !== null && entry.workflowId !== activeWorkflowId.value) {
      return false
    }
    if (activeJobId.value && entry.jobId !== activeJobId.value) {
      return false
    }
    if (selectedTimeRange.value !== 'all' && entry.epochMs !== null) {
      const cutoff = Date.now() - TIME_RANGE_DURATION_MS[selectedTimeRange.value]
      if (entry.epochMs < cutoff) {
        return false
      }
    }
    if (debouncedSearchQuery.value && !entry.searchText.includes(debouncedSearchQuery.value)) {
      return false
    }
    return true
  }

  /** 按当前多维条件过滤后的可见条目（保持时间正序）。 */
  const filteredEntries = computed(() => entries.value.filter(matchesEntryFilter))

  /** 级别下拉/分段选项列表。 */
  const levelOptions = computed(() => {
    const extraLevels = entries.value
      .map(item => item.level)
      .filter(
        level =>
          level &&
          !DEFAULT_LOG_LEVELS.includes(level as (typeof DEFAULT_LOG_LEVELS)[number]) &&
          !HIDDEN_LOG_LEVELS.includes(level as (typeof HIDDEN_LOG_LEVELS)[number]),
      )
    return ['ALL', ...DEFAULT_LOG_LEVELS, ...new Set(extraLevels)]
  })

  /** 清理批刷定时器与动画帧。 */
  function clearFlushSchedulers() {
    if (flushTimerId !== null) {
      window.clearTimeout(flushTimerId)
      flushTimerId = null
    }
    if (flushRafId !== null) {
      window.cancelAnimationFrame(flushRafId)
      flushRafId = null
    }
  }

  /** 清理 Scoped SSE 重连与后台延时关闭定时器。 */
  function clearScopedStreamTimers() {
    if (scopedReconnectTimerId !== null) {
      window.clearTimeout(scopedReconnectTimerId)
      scopedReconnectTimerId = null
    }
    if (scopedBackgroundCloseTimerId !== null) {
      window.clearTimeout(scopedBackgroundCloseTimerId)
      scopedBackgroundCloseTimerId = null
    }
  }

  /** 关闭当前 Scoped SSE 连接实例。 */
  function closeScopedEventSource() {
    if (!scopedEventSource) return
    scopedEventSource.removeEventListener('batch', handleScopedBatchEvent)
    scopedEventSource.onopen = null
    scopedEventSource.onerror = null
    scopedEventSource.onmessage = null
    scopedEventSource.close()
    scopedEventSource = null
  }

  /** 记录非正 `seq` 指纹并维持有限滑动窗口上限，防止内存无限增长。 */
  function rememberNonPositiveFingerprint(fingerprint: string) {
    if (seenNonPositiveFingerprints.has(fingerprint)) return
    seenNonPositiveFingerprints.add(fingerprint)
    while (seenNonPositiveFingerprints.size > MAX_SCOPED_LOG_RECORDS) {
      const oldest = seenNonPositiveFingerprints.values().next().value
      if (oldest === undefined) break
      seenNonPositiveFingerprints.delete(oldest)
    }
  }

  /** 为结构化日志生成视图条目，磁盘历史与非正 `seq` 自动分配稳定递增键与斑马纹序号。 */
  function createScopedViewEntry(record: LogRecordItem): LogViewEntry {
    if (typeof record.seq === 'number' && Number.isFinite(record.seq) && record.seq > 0) {
      return toViewEntryFromRecord(record)
    }
    return toViewEntryFromRecord(record, ++nextDiskKeyId)
  }

  /** 按当前展示数组重建去重索引，确保内存占用与环形缓冲大小保持一致。 */
  function syncSeenSeqSet(list: LogViewEntry[]) {
    seenSeqSet.clear()
    for (const item of list) {
      if (item.seq > 0) {
        seenSeqSet.add(item.seq)
      }
    }
  }

  /** 将旧版原始日志行转换为 `LogViewEntry`。 */
  function toLegacyViewEntry(line: string): LogViewEntry {
    const raw = stripAnsi(line).replace(CARRIAGE_RETURN_PATTERN, '').trimEnd()
    const parsed = parseLogLine(raw)
    const level = parsed?.level ?? ''
    const appName = parsed?.appName ?? ''
    const timestamp = parsed?.timestamp ?? extractTimestamp(raw)
    const { secondDisplay, timeDisplay } = formatLogTimestampDisplay(timestamp)
    const source = parsed?.source ?? ''
    const message = parsed?.message ?? raw
    const id = ++legacySequence

    return {
      key: `legacy:${id}`,
      stripeIndex: id,
      seq: 0,
      id,
      timestamp,
      epochMs: getTimestampMs(timestamp),
      secondDisplay,
      timeDisplay,
      level,
      displayLevel: `${level || 'LOG'}:`,
      scope: activeScope.value,
      source,
      appName,
      message,
      traceId: null,
      subscribeId: null,
      workflowId: null,
      jobId: null,
      pluginId: null,
      raw,
      searchText: `${raw} ${level} ${appName} ${timestamp} ${source} ${message}`.toLowerCase(),
    }
  }

  /** 将待刷队列中的结构化记录批量写入环形缓冲（上限 2,000 条）。 */
  function flushScopedRecords() {
    clearFlushSchedulers()
    if (pendingRecords.length === 0) return

    const incomingRaw = pendingRecords.splice(0, pendingRecords.length)
    const incomingEntries: LogViewEntry[] = []

    for (const record of incomingRaw) {
      if (record.seq > 0) {
        if (seenSeqSet.has(record.seq)) {
          continue
        }
        const entry = createScopedViewEntry(record)
        seenSeqSet.add(entry.seq)
        if (entry.seq > latestSeq.value) {
          latestSeq.value = entry.seq
        }
        incomingEntries.push(entry)
      } else {
        const fingerprint = buildNonPositiveSeqFingerprint(record)
        if (seenNonPositiveFingerprints.has(fingerprint)) {
          continue
        }
        rememberNonPositiveFingerprint(fingerprint)
        incomingEntries.push(createScopedViewEntry(record))
      }
    }

    if (incomingEntries.length === 0) return

    const merged = mergeScopedEntries(entries.value, incomingEntries)
    if (merged.length > MAX_SCOPED_LOG_RECORDS) {
      const trimmed = merged.slice(-MAX_SCOPED_LOG_RECORDS)
      entries.value = trimmed
      syncSeenSeqSet(trimmed)
    } else {
      entries.value = merged
    }

    options.onBatchFlushed?.(incomingEntries)
  }

  /** 将旧版降级模式缓冲队列中的文本行批量写入列表（上限 2,000 条）。 */
  function flushLegacyLines() {
    clearFlushSchedulers()
    if (pendingLegacyLines.length === 0) return

    const incomingEntries = pendingLegacyLines
      .splice(0, pendingLegacyLines.length)
      .flatMap(chunk => chunk.split(LINE_BREAK_PATTERN))
      .filter(line => line.length > 0)
      .map(toLegacyViewEntry)

    if (incomingEntries.length === 0) return

    const merged = [...entries.value, ...incomingEntries]
    entries.value = merged.length > MAX_SCOPED_LOG_RECORDS ? merged.slice(-MAX_SCOPED_LOG_RECORDS) : merged
    options.onBatchFlushed?.(incomingEntries)
  }

  /** 立即刷出当前模式下的待写入缓冲。 */
  function flushBuffer() {
    if (mode.value === 'legacy') {
      flushLegacyLines()
    } else {
      flushScopedRecords()
    }
  }

  /** 安排 150ms + rAF 合并批刷（旧版降级模式 80ms）。 */
  function scheduleFlush() {
    if (flushTimerId !== null || flushRafId !== null) return
    const delay = mode.value === 'legacy' ? LEGACY_FLUSH_INTERVAL_MS : SCOPED_FLUSH_INTERVAL_MS

    flushTimerId = window.setTimeout(() => {
      flushTimerId = null
      if (isUnmounted) return
      if (typeof window.requestAnimationFrame === 'function' && !isPageHidden) {
        flushRafId = window.requestAnimationFrame(() => {
          flushRafId = null
          if (!isUnmounted) {
            flushBuffer()
          }
        })
      } else {
        flushBuffer()
      }
    }, delay)
  }

  /** 构造 `GET /api/v1/system/logging/query` 请求参数对象。 */
  function buildQueryParams(beforeCursor?: string | null): Record<string, string | number> {
    const params: Record<string, string | number> = {
      scope: activeScope.value,
      limit: INITIAL_QUERY_LIMIT,
    }
    if (selectedLevel.value !== 'ALL') {
      params.level = selectedLevel.value
    }
    if (debouncedSearchQuery.value) {
      params.q = debouncedSearchQuery.value
    }
    if (activeTraceId.value) {
      params.trace_id = activeTraceId.value
    }
    if (activeSubscribeId.value !== null) {
      params.subscribe_id = activeSubscribeId.value
    }
    if (activeWorkflowId.value !== null) {
      params.workflow_id = activeWorkflowId.value
    }
    const since = computeSinceEpochMs()
    if (since !== null) {
      params.since = since
    }
    if (beforeCursor) {
      params.before_cursor = beforeCursor
    }
    return params
  }

  /** 构造 `GET /api/v1/system/logging/stream` 批量 SSE 连接 URL（走同源 HttpOnly Cookie 鉴权，绝不在 URL 暴露 JWT）。 */
  function buildScopedStreamUrl(): string {
    const base = normalizeApiBaseUrl()
    const params = new URLSearchParams()
    params.set('scope', activeScope.value)
    if (selectedLevel.value !== 'ALL') {
      params.set('level', selectedLevel.value)
    }
    if (debouncedSearchQuery.value) {
      params.set('q', debouncedSearchQuery.value)
    }
    if (activeTraceId.value) {
      params.set('trace_id', activeTraceId.value)
    }
    if (activeSubscribeId.value !== null) {
      params.set('subscribe_id', String(activeSubscribeId.value))
    }
    if (activeWorkflowId.value !== null) {
      params.set('workflow_id', String(activeWorkflowId.value))
    }
    if (latestSeq.value > 0) {
      params.set('after_seq', String(latestSeq.value))
    }
    return `${base}system/logging/stream?${params.toString()}`
  }

  /** 消费后端推送的 `event: batch` 结构化日志批次。 */
  function handleScopedBatchEvent(event: Event) {
    if (isUnmounted || isPaused.value || mode.value !== 'scoped') return
    const messageEvent = event as MessageEvent
    const lastEventSeq = Number(messageEvent.lastEventId)
    if (Number.isFinite(lastEventSeq) && lastEventSeq > latestSeq.value) {
      latestSeq.value = lastEventSeq
    }
    const batch = parseBatchPayload(messageEvent.data)
    if (batch.length === 0) return

    streamStatus.value = 'live'
    for (const record of batch) {
      if (record.seq > latestSeq.value) {
        latestSeq.value = record.seq
      }
      pendingRecords.push(record)
    }
    scheduleFlush()
  }

  /** 安排带指数退避的 Scoped SSE 断点续传重连。 */
  function scheduleScopedReconnect() {
    if (isUnmounted || isDeactivated || isPaused.value || isPageHidden || mode.value !== 'scoped') {
      return
    }
    if (!authStore.token) {
      clearScopedStreamTimers()
      closeScopedEventSource()
      streamStatus.value = 'disconnected'
      return
    }
    if (scopedReconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
      clearScopedStreamTimers()
      closeScopedEventSource()
      streamStatus.value = 'disconnected'
      return
    }
    clearScopedStreamTimers()
    scopedReconnectAttempts += 1
    streamStatus.value = 'reconnecting'
    const delay = Math.min(
      BASE_RECONNECT_DELAY_MS * 2 ** Math.max(0, scopedReconnectAttempts - 1),
      MAX_RECONNECT_DELAY_MS,
    )
    scopedReconnectTimerId = window.setTimeout(() => {
      scopedReconnectTimerId = null
      openScopedStream()
    }, delay)
  }

  /** 建立批量 SSE 连接，携带最新 `after_seq` 无损续传（绝不清屏）。 */
  function openScopedStream() {
    if (isUnmounted || isDeactivated || isPaused.value || isPageHidden || mode.value !== 'scoped') {
      return
    }
    clearScopedStreamTimers()
    closeScopedEventSource()

    if (typeof EventSource === 'undefined') {
      return
    }

    const url = buildScopedStreamUrl()
    streamStatus.value = scopedReconnectAttempts > 0 ? 'reconnecting' : 'connecting'

    try {
      const source = new EventSource(url, { withCredentials: true })
      scopedEventSource = source

      source.onopen = () => {
        if (source !== scopedEventSource || isUnmounted) return
        scopedReconnectAttempts = 0
        loadError.value = null
        streamStatus.value = 'live'
      }

      source.addEventListener('batch', handleScopedBatchEvent)
      source.onmessage = handleScopedBatchEvent

      source.onerror = event => {
        if (source !== scopedEventSource || isUnmounted) return
        // 无论 readyState 为 CONNECTING(0) 还是 CLOSED(2)，都主动关闭旧实例，
        // 防止浏览器绕过退避机制无限重连并用旧 after_seq 重复回放历史日志。
        closeScopedEventSource()
        const status = (event as { status?: number } | null)?.status
        if (status === 401 || status === 403 || !authStore.token) {
          clearScopedStreamTimers()
          streamStatus.value = 'disconnected'
          return
        }
        streamStatus.value = 'reconnecting'
        scheduleScopedReconnect()
      }
    } catch (error) {
      console.warn('建立多板块日志 SSE 失败:', error)
      streamStatus.value = 'reconnecting'
      scheduleScopedReconnect()
    }
  }

  /** 刷新板块列表与 1 小时异常统计徽标。 */
  async function refreshScopes(): Promise<LogScopesResponse | null> {
    if (isUnmounted || isRefreshingScopes.value) return null
    isRefreshingScopes.value = true
    try {
      const res = await api.get<never, LogScopesResponse>('system/logging/scopes')
      if (isUnmounted) return null
      if (res && Array.isArray(res.scopes)) {
        scopes.value = res.scopes
        plugins.value = Array.isArray(res.plugins) ? res.plugins : []
        totalSize.value = typeof res.total_size === 'number' ? res.total_size : 0
        totalQuotaMb.value = typeof res.total_quota_mb === 'number' && res.total_quota_mb > 0 ? res.total_quota_mb : 200
        return res
      }
      return null
    } catch (error) {
      if (isRequestCanceledError(error)) {
        return null
      }
      console.warn('加载日志板块列表失败:', error)
      throw error
    } finally {
      isRefreshingScopes.value = false
    }
  }

  /** 加载当前板块及筛选条件的最新结构化日志，并建立批量 SSE 续流。 */
  async function loadInitialAndConnect() {
    if (isUnmounted || mode.value !== 'scoped') return

    const currentGen = ++loadGeneration
    activeQueryAbortController?.abort()
    olderQueryAbortController?.abort()
    activeQueryAbortController = new AbortController()

    clearScopedStreamTimers()
    closeScopedEventSource()
    clearFlushSchedulers()
    pendingRecords.length = 0
    seenSeqSet.clear()
    seenNonPositiveFingerprints.clear()
    scopedReconnectAttempts = 0
    loadError.value = null
    entries.value = []
    nextCursor.value = null
    hasMore.value = false
    latestSeq.value = 0
    isInitialLoading.value = true

    try {
      const res = await api.get<never, LogQueryResponse>('system/logging/query', {
        params: buildQueryParams(),
        signal: activeQueryAbortController.signal,
      })

      if (isUnmounted || currentGen !== loadGeneration) return

      const items = Array.isArray(res?.items) ? res.items : []
      const mapped: LogViewEntry[] = []
      let maxSeq = typeof res?.latest_seq === 'number' && Number.isFinite(res.latest_seq) ? res.latest_seq : 0

      for (const record of items) {
        if (record.seq > 0 && seenSeqSet.has(record.seq)) continue
        if (record.seq <= 0) {
          rememberNonPositiveFingerprint(buildNonPositiveSeqFingerprint(record))
        }
        const entry = createScopedViewEntry(record)
        if (entry.seq > 0) {
          seenSeqSet.add(entry.seq)
          if (entry.seq > maxSeq) maxSeq = entry.seq
        }
        mapped.push(entry)
      }

      const ordered = mergeScopedEntries([], mapped)
      const trimmed = ordered.length > MAX_SCOPED_LOG_RECORDS ? ordered.slice(-MAX_SCOPED_LOG_RECORDS) : ordered
      if (trimmed.length !== ordered.length) {
        syncSeenSeqSet(trimmed)
      }

      entries.value = trimmed
      nextCursor.value = res?.next_cursor ?? null
      hasMore.value = Boolean(res?.has_more && res?.next_cursor)
      latestSeq.value = maxSeq
      isInitialLoading.value = false

      if (isPaused.value) {
        streamStatus.value = 'paused'
      } else {
        openScopedStream()
      }
    } catch (error) {
      if (isUnmounted || currentGen !== loadGeneration) return
      if (isHttpStatusError(error, 404)) {
        activateLegacyMode()
        return
      }
      if (!isRequestCanceledError(error)) {
        console.warn('查询多板块日志失败:', error)
        isInitialLoading.value = false
        loadError.value = getApiErrorMessage(error) || ''
        streamStatus.value = isPaused.value ? 'paused' : 'error'
      }
    }
  }

  /** 使用游标 `before_cursor` 加载更早的历史日志并无重复前置合并。 */
  async function loadOlderHistory(): Promise<number> {
    if (isUnmounted || mode.value !== 'scoped' || isLoadingOlder.value || !hasMore.value || !nextCursor.value) {
      return 0
    }

    const currentGen = loadGeneration
    const cursor = nextCursor.value
    olderQueryAbortController?.abort()
    olderQueryAbortController = new AbortController()
    isLoadingOlder.value = true

    try {
      const res = await api.get<never, LogQueryResponse>('system/logging/query', {
        params: buildQueryParams(cursor),
        signal: olderQueryAbortController.signal,
      })

      if (isUnmounted || currentGen !== loadGeneration) return 0

      const items = Array.isArray(res?.items) ? res.items : []
      const olderEntries: LogViewEntry[] = []

      for (const record of items) {
        if (record.seq > 0 && seenSeqSet.has(record.seq)) continue
        if (record.seq <= 0) {
          rememberNonPositiveFingerprint(buildNonPositiveSeqFingerprint(record))
        }
        const entry = createScopedViewEntry(record)
        if (entry.seq > 0) {
          seenSeqSet.add(entry.seq)
        }
        olderEntries.push(entry)
      }

      if (olderEntries.length > 0) {
        const merged = [...olderEntries, ...entries.value]
        if (merged.length > MAX_SCOPED_LOG_RECORDS) {
          // 主动加载更早历史时保留头部刚加载区间，避免翻历史时新结果被裁剪
          const kept = merged.slice(0, MAX_SCOPED_LOG_RECORDS)
          entries.value = kept
          syncSeenSeqSet(kept)
        } else {
          entries.value = merged
        }
      }

      nextCursor.value = res?.next_cursor ?? null
      hasMore.value = Boolean(res?.has_more && res?.next_cursor)
      return olderEntries.length
    } catch (error) {
      if (!isRequestCanceledError(error)) {
        console.warn('加载更早日志历史失败:', error)
      }
      return 0
    } finally {
      if (currentGen === loadGeneration) {
        isLoadingOlder.value = false
      }
    }
  }

  /** 清空旧版降级模式的缓冲和列表（仅在旧流重连重发历史尾部时使用）。 */
  function resetLegacyLogs() {
    clearFlushSchedulers()
    pendingLegacyLines.length = 0
    entries.value = []
  }

  /** 处理旧版 `/system/logging` 单流文本消息。 */
  function handleLegacyMessage(event: MessageEvent) {
    if (isUnmounted || isPaused.value || !event.data) return
    pendingLegacyLines.push(String(event.data))
    scheduleFlush()
  }

  /** 处理旧版单流连接状态变化。 */
  function handleLegacyStatus(status: SSEConnectionStatus) {
    if (isUnmounted) return
    if (status === 'open') {
      if (!isPaused.value) {
        resetLegacyLogs()
        streamStatus.value = 'legacy'
      }
    } else if (status === 'error' && !isPaused.value) {
      streamStatus.value = 'reconnecting'
    }
  }

  /** 清理旧版降级 SSE 连接。 */
  function closeLegacyStream() {
    if (!legacyManager) return
    legacyManager.removeStatusListener(`${instanceId}:legacy-status`)
    legacyManager.removeMessageListener(`${instanceId}:legacy-msg`)
    sseManagerSingleton.closeIndependentManager(legacyUrl, `${instanceId}:legacy-msg`)
    legacyManager = null
    legacyUrl = ''
  }

  /** 解析旧版降级模式当前目标日志文件 URL。 */
  function buildLegacyStreamUrl(): string {
    const explicitLogfile = unref(options.logfile)?.trim()
    // 若用户显式切换了板块，则优先按 activeScope 映射对应日志文件，避免 legacy 切源失效
    const logfile =
      isFixedScopeMode.value && explicitLogfile ? explicitLogfile : resolveLogfileFromScope(activeScope.value)
    return `${normalizeApiBaseUrl()}system/logging?logfile=${encodeURIComponent(logfile)}`
  }

  /** 按当前板块/logfile 建立或切换旧版单流 SSE 连接。 */
  function connectLegacyStream(forceReconnect = false) {
    if (isUnmounted || isDeactivated || mode.value !== 'legacy') return
    const nextUrl = buildLegacyStreamUrl()
    if (!forceReconnect && legacyManager && legacyUrl === nextUrl) {
      return
    }
    closeLegacyStream()
    resetLegacyLogs()
    streamStatus.value = isPaused.value ? 'paused' : 'legacy'

    legacyUrl = nextUrl
    legacyManager = sseManagerSingleton.getIndependentManager(legacyUrl, `${instanceId}:legacy-msg`, {
      backgroundCloseDelay: BACKGROUND_CLOSE_DELAY_MS,
      reconnectDelay: 3000,
      maxReconnectAttempts: 3,
    })
    legacyManager.addStatusListener(`${instanceId}:legacy-status`, handleLegacyStatus, false)
    if (!isPaused.value) {
      legacyManager.addMessageListener(`${instanceId}:legacy-msg`, handleLegacyMessage)
    }
  }

  /** 当后端返回 404 时无缝降级至原有 `/api/v1/system/logging?logfile=...` 单流模式。 */
  function activateLegacyMode() {
    if (isUnmounted || mode.value === 'legacy') return

    removeBackgroundTimer(scopesTimerId)
    clearScopedStreamTimers()
    closeScopedEventSource()
    clearFlushSchedulers()
    pendingRecords.length = 0
    seenSeqSet.clear()
    seenNonPositiveFingerprints.clear()

    mode.value = 'legacy'
    loadError.value = null
    streamStatus.value = isPaused.value ? 'paused' : 'legacy'
    isInitialLoading.value = false
    hasMore.value = false
    nextCursor.value = null

    const explicitLogfile = unref(options.logfile)?.trim()
    const initialLogfile = explicitLogfile || resolveLogfileFromScope(activeScope.value)
    legacyUrl = `${normalizeApiBaseUrl()}system/logging?logfile=${encodeURIComponent(initialLogfile)}`
    legacyManager = sseManagerSingleton.getIndependentManager(legacyUrl, `${instanceId}:legacy-msg`, {
      backgroundCloseDelay: BACKGROUND_CLOSE_DELAY_MS,
      reconnectDelay: 3000,
      maxReconnectAttempts: 3,
    })
    legacyManager.addStatusListener(`${instanceId}:legacy-status`, handleLegacyStatus, false)
    if (!isPaused.value && !isDeactivated) {
      legacyManager.addMessageListener(`${instanceId}:legacy-msg`, handleLegacyMessage)
    }
  }

  /** 切换当前日志板块（支持 `all`、`subscribe`..`system` 及 `plugin:<id>`）。 */
  function selectScope(nextScope: string) {
    const normalized = nextScope.trim() || 'all'
    if (normalized === activeScope.value) return
    activeScope.value = normalized
  }

  /** 应用日志行点击触发的链路关联筛选。 */
  function applyCorrelationFilter(kind: LogCorrelationKind, value: string | number, switchToAll = false) {
    if (kind === 'trace') {
      activeTraceId.value = String(value)
    } else if (kind === 'subscribe') {
      activeSubscribeId.value = Number(value)
    } else if (kind === 'workflow') {
      activeWorkflowId.value = Number(value)
    } else {
      activeJobId.value = String(value)
    }
    if (switchToAll && !isFixedScopeMode.value) {
      activeScope.value = 'all'
    }
  }

  /** 清除单个或全部链路关联筛选。 */
  function clearCorrelationFilter(kind?: LogCorrelationKind) {
    if (!kind || kind === 'trace') activeTraceId.value = null
    if (!kind || kind === 'subscribe') activeSubscribeId.value = null
    if (!kind || kind === 'workflow') activeWorkflowId.value = null
    if (!kind || kind === 'job') activeJobId.value = null
  }

  /** 保持当前链路筛选并一键切换到「全部汇总」查看完整跨板块轨迹。 */
  function viewCorrelationInAllScopes() {
    if (isFixedScopeMode.value) return
    activeScope.value = 'all'
  }

  /** 暂停实时日志流（先刷出已缓存条目，不清空当前视图）。 */
  function pauseStream() {
    if (isPaused.value) return
    flushBuffer()
    isPaused.value = true
    streamStatus.value = 'paused'

    if (mode.value === 'legacy') {
      legacyManager?.removeMessageListener(`${instanceId}:legacy-msg`)
      return
    }
    clearScopedStreamTimers()
    closeScopedEventSource()
  }

  /** 恢复实时日志流（scoped 模式携带 `after_seq` 增量续传，绝不清屏）。 */
  function resumeStream() {
    if (!isPaused.value) return
    isPaused.value = false

    if (mode.value === 'legacy') {
      streamStatus.value = 'legacy'
      legacyManager?.addMessageListener(`${instanceId}:legacy-msg`, handleLegacyMessage)
      return
    }
    scopedReconnectAttempts = 0
    openScopedStream()
  }

  /** 切换实时日志流的暂停/恢复状态。 */
  function toggleStreamState() {
    if (isPaused.value) {
      resumeStream()
    } else {
      pauseStream()
    }
  }

  /** 手动重新连接日志流或重试失败的初始化/历史查询（不清空已有日志）。 */
  async function reconnectStream() {
    if (isUnmounted) return
    loadError.value = null

    if (mode.value === 'detecting') {
      await initialize()
      return
    }

    if (mode.value === 'legacy') {
      isPaused.value = false
      streamStatus.value = 'legacy'
      legacyManager?.addMessageListener(`${instanceId}:legacy-msg`, handleLegacyMessage)
      return
    }

    if (streamStatus.value === 'error' && entries.value.length === 0) {
      await loadInitialAndConnect()
      return
    }

    isPaused.value = false
    scopedReconnectAttempts = 0
    openScopedStream()
  }

  /** 处理页面前后台切换：后台 5 秒断开节省连接，回前台携带 `after_seq` 无损续连不清屏。 */
  const handleVisibilityChange = () => {
    if (isUnmounted || mode.value !== 'scoped') return
    isPageHidden = document.hidden

    if (isPageHidden) {
      clearScopedStreamTimers()
      scopedBackgroundCloseTimerId = window.setTimeout(() => {
        scopedBackgroundCloseTimerId = null
        if (isPageHidden) {
          closeScopedEventSource()
        }
      }, BACKGROUND_CLOSE_DELAY_MS)
      return
    }

    clearScopedStreamTimers()
    if (
      !isPaused.value &&
      streamStatus.value !== 'error' &&
      (!scopedEventSource || scopedEventSource.readyState === EventSource.CLOSED)
    ) {
      scopedReconnectAttempts = 0
      openScopedStream()
    }
  }

  /** 初始化：先探测 `/system/logging/scopes`，404 时无缝回退至旧单流，其他错误进入错误态。 */
  async function initialize() {
    loadError.value = null
    isInitialLoading.value = true
    streamStatus.value = 'connecting'

    try {
      await refreshScopes()
      if (isUnmounted) return

      mode.value = 'scoped'

      if (!isFixedScopeMode.value) {
        addBackgroundTimer(
          scopesTimerId,
          () => {
            void refreshScopes().catch(() => {
              // 后台轻刷新失败静默忽略，保留上次板块统计
            })
          },
          SCOPES_REFRESH_INTERVAL_MS,
          { runInBackground: false, skipInitialRun: true },
        )
      }

      await loadInitialAndConnect()
    } catch (error) {
      if (isUnmounted || isRequestCanceledError(error)) return
      if (isHttpStatusError(error, 404)) {
        activateLegacyMode()
      } else {
        console.warn('初始化多板块日志系统失败:', error)
        isInitialLoading.value = false
        loadError.value = getApiErrorMessage(error) || ''
        streamStatus.value = 'error'
      }
    }
  }

  // 关键字搜索 200ms 防抖（清空时立即响应）
  watch(searchQuery, value => {
    if (searchDebounceTimerId !== null) {
      window.clearTimeout(searchDebounceTimerId)
      searchDebounceTimerId = null
    }
    const normalized = (value ?? '').trim().toLowerCase()
    if (!normalized) {
      debouncedSearchQuery.value = ''
      return
    }
    searchDebounceTimerId = window.setTimeout(() => {
      searchDebounceTimerId = null
      debouncedSearchQuery.value = normalized
    }, SEARCH_DEBOUNCE_MS)
  })

  let isDeactivated = false

  // scoped 模式下，板块或后端支持的筛选条件变更时重新 query + 重建对应过滤 SSE；
  // legacy 模式下切换 activeScope 时同样重建对应日志文件的旧单流连接。
  watch(
    [
      activeScope,
      selectedLevel,
      debouncedSearchQuery,
      selectedTimeRange,
      activeTraceId,
      activeSubscribeId,
      activeWorkflowId,
    ],
    ([nextScope], [prevScope]) => {
      if (mode.value === 'legacy') {
        if (nextScope !== prevScope) {
          connectLegacyStream(true)
        }
        return
      }
      if (mode.value !== 'scoped') return
      void loadInitialAndConnect()
    },
  )

  // 外部传入的 fixedScope 或 logfile 变更时同步切换板块（含 legacy 模式切流）
  watch(
    () => [unref(options.fixedScope), unref(options.logfile)] as const,
    () => {
      const target = resolvedInitialScope()
      const scopeChanged = target !== activeScope.value
      if (scopeChanged) {
        activeScope.value = target
      }
      if (mode.value === 'legacy') {
        connectLegacyStream(true)
      }
    },
  )

  onMounted(() => {
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange)
    }
    void initialize()
  })

  onDeactivated(() => {
    isDeactivated = true
    clearScopedStreamTimers()
    closeScopedEventSource()
    removeBackgroundTimer(scopesTimerId)
    if (legacyManager) {
      legacyManager.removeMessageListener(`${instanceId}:legacy-msg`)
    }
  })

  onActivated(() => {
    if (!isDeactivated || isUnmounted) return
    isDeactivated = false
    if (mode.value === 'legacy') {
      if (!isPaused.value) {
        if (legacyManager) {
          legacyManager.addMessageListener(`${instanceId}:legacy-msg`, handleLegacyMessage)
        } else {
          connectLegacyStream(true)
        }
      }
      return
    }
    if (mode.value === 'scoped') {
      if (!isFixedScopeMode.value) {
        addBackgroundTimer(
          scopesTimerId,
          () => {
            void refreshScopes().catch(() => {})
          },
          SCOPES_REFRESH_INTERVAL_MS,
          { runInBackground: false, skipInitialRun: true },
        )
      }
      if (!isPaused.value && !isPageHidden && streamStatus.value !== 'error') {
        scopedReconnectAttempts = 0
        openScopedStream()
      }
    }
  })

  onUnmounted(() => {
    isUnmounted = true
    activeQueryAbortController?.abort()
    olderQueryAbortController?.abort()
    if (searchDebounceTimerId !== null) {
      window.clearTimeout(searchDebounceTimerId)
      searchDebounceTimerId = null
    }
    clearFlushSchedulers()
    clearScopedStreamTimers()
    closeScopedEventSource()
    closeLegacyStream()
    removeBackgroundTimer(scopesTimerId)
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  })

  return {
    mode,
    streamStatus,
    loadError,
    isFixedScopeMode,
    isInitialLoading,
    isLoadingOlder,
    isRefreshingScopes,
    isPaused,
    scopes,
    plugins,
    totalSize,
    totalQuotaMb,
    activeScope,
    activeNavScopeId,
    showPluginSelector,
    selectedLevel,
    searchQuery,
    debouncedSearchQuery,
    selectedTimeRange,
    activeTraceId,
    activeSubscribeId,
    activeWorkflowId,
    activeJobId,
    hasActiveCorrelation,
    entries,
    filteredEntries,
    levelOptions,
    nextCursor,
    hasMore,
    latestSeq,
    matchesEntryFilter,
    refreshScopes,
    loadOlderHistory,
    selectScope,
    applyCorrelationFilter,
    clearCorrelationFilter,
    viewCorrelationInAllScopes,
    pauseStream,
    resumeStream,
    reconnectStream,
    toggleStreamState,
    flushBuffer,
  }
}
