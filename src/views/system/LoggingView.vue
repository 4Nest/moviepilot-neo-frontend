<script lang="ts">
export { parseLogLine, type LogViewEntry, type ParsedLog } from '@/composables/useScopedLogs'
export type { LogViewEntry as LogEntry } from '@/composables/useScopedLogs'
</script>

<script lang="ts" setup>
import { formatFileSize } from '@/@core/utils/formatters'
import type { LogScopeInfo } from '@/api/types'
import { useAvailableHeight } from '@/composables/useAvailableHeight'
import { useI18n } from '@/composables/useChineseText'
import {
  getLogScopeIcon,
  STANDARD_LOG_SCOPES,
  useScopedLogs,
  type LogTimeRange,
  type LogViewEntry,
} from '@/composables/useScopedLogs'
import { useDisplay } from 'vuetify'

const props = withDefaults(
  defineProps<{
    /** 兼容旧版传入日志文件（如 `moviepilot.log` 或 `plugins/myplugin.log`）。 */
    logfile?: string
    /** 固定板块模式（如插件弹窗传入 `plugin:<plugin_id>`），传入时隐藏左侧多板块导航。 */
    scope?: string
    /** 非固定模式下的初始板块，默认 `all`。 */
    initialScope?: string
  }>(),
  {
    logfile: 'moviepilot.log',
    scope: undefined,
    initialScope: 'all',
  },
)

const emit = defineEmits<{
  /** 当前激活板块变化时通知外层弹窗同步下载与新窗口链接。 */
  'update:activeScope': [scope: string]
}>()

const SCROLL_BOTTOM_THRESHOLD = 32
const VIRTUAL_ITEM_HEIGHT = 34
const DETAIL_TAGS_STORAGE_KEY = 'MP_LOG_SHOW_DETAIL_TAGS'

const COMPACT_LEVEL_LABELS: Record<string, string> = {
  TRACE: 'TRACE',
  DEBUG: 'DEBUG',
  INFO: 'INFO',
  WARNING: 'WARN',
  ERROR: 'ERROR',
  CRITICAL: 'CRIT',
}

const COMPACT_SCOPE_LABELS: Record<string, string> = {
  subscribe: '订阅',
  search: '搜索',
  download: '下载',
  transfer: '整理',
  metadata: '识别',
  mediaserver: '媒体',
  workflow: '工作流',
  notification: '通知',
  plugin: '插件',
  system: '系统',
}

interface InlineCorrelationTag {
  kind: 'subscribe' | 'workflow' | 'trace' | 'job'
  label: string
  tooltipTag: string
  value: string | number
}

const { t } = useI18n()
const display = useDisplay()
const { availableHeight } = useAvailableHeight(96, 320)

const logViewportRef = ref<HTMLElement | null>(null)
const virtualScrollRef = ref<{ calculateVisibleItems?: () => void } | null>(null)
const followTail = ref(true)
// 倒序显示：最新日志在最上方，选择持久化
const newestFirst = ref(localStorage.getItem('MP_LOG_NEWEST_FIRST') === '1')
// 是否常驻展开完整链路标签（trace / 冗余 job），默认精简以保证正文可读性
const showDetailTags = ref(localStorage.getItem(DETAIL_TAGS_STORAGE_KEY) === '1')
const pendingLogCount = ref(0)

let scrollRafId: number | null = null
let pendingScrollBehavior: ScrollBehavior = 'auto'

const logColorMap: Record<string, string> = {
  TRACE: 'secondary',
  DEBUG: 'secondary',
  INFO: 'success',
  WARNING: 'warning',
  ERROR: 'error',
  CRITICAL: 'error',
}

/** 根据实时批刷条目更新末尾跟随或待查看计数（零同步 DOM 布局读取）。 */
function handleBatchFlushed(appendedEntries: LogViewEntry[]) {
  if (followTail.value) {
    scheduleScrollToLatest('auto')
    return
  }

  const matchedCount = appendedEntries.filter(matchesEntryFilter).length
  if (matchedCount > 0) {
    pendingLogCount.value += matchedCount
  }
}

const {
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
  selectedTimeRange,
  activeTraceId,
  activeSubscribeId,
  activeWorkflowId,
  activeJobId,
  hasActiveCorrelation,
  entries,
  filteredEntries,
  levelOptions,
  hasMore,
  matchesEntryFilter,
  refreshScopes,
  loadOlderHistory,
  selectScope,
  applyCorrelationFilter,
  clearCorrelationFilter,
  viewCorrelationInAllScopes,
  reconnectStream,
  toggleStreamState,
} = useScopedLogs({
  fixedScope: computed(() => props.scope),
  logfile: computed(() => props.logfile),
  initialScope: props.initialScope,
  onBatchFlushed: handleBatchFlushed,
})

const loggingViewStyle = computed(() => (display.mdAndUp.value ? { blockSize: `${availableHeight.value}px` } : {}))

/** 是否展示多板块导航（非固定插件模式且后端支持多板块时启用）。 */
const showScopeNavigation = computed(() => mode.value === 'scoped' && !isFixedScopeMode.value)

/** 规范化后的标准板块展示列表（优先使用后端统计数据，兜底 11 个标准板块顺序）。 */
const displayScopes = computed<LogScopeInfo[]>(() => {
  const byId = new Map(scopes.value.map(item => [item.id, item]))
  const ordered: LogScopeInfo[] = STANDARD_LOG_SCOPES.map(meta => {
    const serverInfo = byId.get(meta.id)
    if (serverInfo) {
      byId.delete(meta.id)
      return serverInfo
    }
    return {
      id: meta.id,
      name: t(`logging.scopes.${meta.id}`) || meta.defaultName,
      description: '',
      category: meta.category,
      file_size: 0,
      latest_seq: 0,
      error_count_1h: 0,
      warn_count_1h: 0,
    }
  })

  for (const extra of byId.values()) {
    ordered.push(extra)
  }
  return ordered
})

/** 板块中文名称映射表（用于汇总视图中的来源板块徽标）。 */
const scopeNameMap = computed(() => {
  const map = new Map<string, string>()
  for (const item of displayScopes.value) {
    map.set(item.id, item.name)
  }
  for (const plugin of plugins.value) {
    map.set(plugin.id, plugin.name || plugin.plugin_id)
  }
  return map
})

/** 按分组整理的侧边栏板块集合。 */
const scopeSections = computed(() => {
  const overview = displayScopes.value.filter(item => item.category === 'overview' || item.id === 'all')
  const business = displayScopes.value.filter(
    item => item.category === 'business' && item.id !== 'all' && item.id !== 'plugin' && item.id !== 'system',
  )
  const systemAndPlugin = displayScopes.value.filter(item => !overview.includes(item) && !business.includes(item))

  return [
    { key: 'overview', label: t('logging.categoryOverview'), items: overview },
    { key: 'business', label: t('logging.categoryBusiness'), items: business },
    { key: 'system', label: t('logging.categorySystem'), items: systemAndPlugin },
  ].filter(section => section.items.length > 0)
})

/** 插件运行二级下拉选择器选项。 */
const pluginSelectItems = computed(() => {
  const pluginRoot = displayScopes.value.find(item => item.id === 'plugin')
  return [
    {
      value: 'plugin',
      title: t('logging.allPlugins'),
      subtitle: '',
      fileSize: pluginRoot?.file_size ?? 0,
      errorCount: pluginRoot?.error_count_1h ?? 0,
      warnCount: pluginRoot?.warn_count_1h ?? 0,
    },
    ...plugins.value.map(item => ({
      value: item.id,
      title: item.name || item.plugin_id,
      subtitle: item.plugin_id,
      fileSize: item.file_size,
      errorCount: item.error_count_1h,
      warnCount: item.warn_count_1h,
    })),
  ]
})

/** 时间窗下拉选项。 */
const timeRangeOptions = computed<Array<{ value: LogTimeRange; title: string }>>(() => [
  { value: 'all', title: t('logging.timeRangeAll') },
  { value: '15m', title: t('logging.timeRange15m') },
  { value: '1h', title: t('logging.timeRange1h') },
  { value: '6h', title: t('logging.timeRange6h') },
  { value: '24h', title: t('logging.timeRange24h') },
])

/** 磁盘配额使用率（0~100）。 */
const quotaUsagePercent = computed(() => {
  const quotaBytes = totalQuotaMb.value * 1024 * 1024
  if (quotaBytes <= 0 || totalSize.value <= 0) return 0
  return Math.min(100, Math.round((totalSize.value / quotaBytes) * 100))
})

/** 磁盘配额状态样式类。 */
const quotaToneClass = computed(() => {
  if (quotaUsagePercent.value >= 95) return 'is-danger'
  if (quotaUsagePercent.value >= 80) return 'is-warning'
  return 'is-normal'
})

/** 轻量状态指示点文案与语义类。 */
const statusIndicator = computed(() => {
  switch (streamStatus.value) {
    case 'live':
      return { label: t('logging.statusLive'), tone: 'live' }
    case 'paused':
      return { label: t('logging.statusPaused'), tone: 'paused' }
    case 'reconnecting':
      return { label: t('logging.statusReconnecting'), tone: 'reconnecting' }
    case 'disconnected':
      return { label: t('logging.statusDisconnected'), tone: 'disconnected' }
    case 'error':
      return { label: t('logging.statusError'), tone: 'error' }
    case 'legacy':
      return { label: t('logging.statusLegacy'), tone: 'legacy' }
    default:
      return { label: t('logging.statusConnecting'), tone: 'connecting' }
  }
})

/** 按正序/倒序排列后的虚拟滚动渲染数据源（扁平条目，单行独立渲染）。 */
const displayLogs = computed<LogViewEntry[]>(() => {
  if (!newestFirst.value) {
    return filteredEntries.value
  }
  return [...filteredEntries.value].reverse()
})

/** 跟随滚动锚定到最新一条可见日志。 */
const followAnchorKey = computed(() => {
  if (displayLogs.value.length === 0) return ''
  return newestFirst.value ? displayLogs.value[0].key : displayLogs.value[displayLogs.value.length - 1].key
})

/** 获取板块完整展示名称（用于 tooltip 与兜底）。 */
function getScopeShortLabel(scopeId: string): string {
  return scopeNameMap.value.get(scopeId) ?? scopeId
}

/** 获取「全部汇总」行首使用的 2~3 字极简板块短标，保证正文起点定宽对齐。 */
function getScopeCompactLabel(scopeId: string): string {
  if (scopeId.startsWith('plugin:')) {
    return COMPACT_SCOPE_LABELS.plugin
  }
  return COMPACT_SCOPE_LABELS[scopeId] ?? getScopeShortLabel(scopeId)
}

/** 将完整时间戳裁剪为紧凑的 MM-DD HH:mm:ss（完整年份与毫秒保留于 hover tooltip）。 */
function formatCompactTime(entry: LogViewEntry): string {
  const src = entry.secondDisplay || entry.timestamp
  if (!src) return '...'
  const normalized = src.replace('T', ' ').replaceAll('/', '-')
  if (normalized.length >= 19 && normalized[4] === '-' && normalized[7] === '-') {
    return normalized.slice(5, 19)
  }
  return normalized.slice(0, 14)
}

/** 获取无冒号的定宽精简日志级别标签（WARNING -> WARN，CRITICAL -> CRIT）。 */
function getCompactLevelLabel(level: string): string {
  const upper = (level || 'LOG').toUpperCase()
  return COMPACT_LEVEL_LABELS[upper] ?? upper
}

/** 判断 jobId 是否与 workflowId / subscribeId 语义重复（如 wf#2 与 job:workflow-2）。 */
function isRedundantJobTag(entry: LogViewEntry): boolean {
  if (!entry.jobId) return false
  const normalizedJob = entry.jobId.trim().toLowerCase()
  if (
    entry.workflowId !== null &&
    (normalizedJob === `workflow-${entry.workflowId}` || normalizedJob === `workflow_${entry.workflowId}`)
  ) {
    return true
  }
  if (
    entry.subscribeId !== null &&
    (normalizedJob === `subscribe-${entry.subscribeId}` || normalizedJob === `subscribe_${entry.subscribeId}`)
  ) {
    return true
  }
  return false
}

/** 是否展开详细链路标签（用户手动开启或已激活链路筛选时自动展开）。 */
const shouldShowDetailTags = computed(() => showDetailTags.value || hasActiveCorrelation.value)

/** O(1) 判断当前行是否存在需要渲染的链路标签。 */
function hasVisibleCorrelationTags(entry: LogViewEntry): boolean {
  if (entry.subscribeId !== null || entry.workflowId !== null) return true
  if (shouldShowDetailTags.value && entry.traceId) return true
  if (!entry.jobId) return false
  if (showDetailTags.value) return true
  return !isRedundantJobTag(entry)
}

/** 生成当前行尾展示的链路标签：默认仅展示 1 个核心业务锚点，详细/链路态展开 trace 与 job。 */
function getVisibleCorrelationTags(entry: LogViewEntry): InlineCorrelationTag[] {
  const tags: InlineCorrelationTag[] = []
  const showAll = shouldShowDetailTags.value
  const redundantJob = isRedundantJobTag(entry)

  if (entry.subscribeId !== null) {
    tags.push({
      kind: 'subscribe',
      label: `sub#${entry.subscribeId}`,
      tooltipTag: `sub#${entry.subscribeId}`,
      value: entry.subscribeId,
    })
  }
  if (entry.workflowId !== null && (showAll || tags.length === 0)) {
    tags.push({
      kind: 'workflow',
      label: `wf#${entry.workflowId}`,
      tooltipTag: `wf#${entry.workflowId}`,
      value: entry.workflowId,
    })
  }
  if (entry.traceId && showAll) {
    tags.push({
      kind: 'trace',
      label: `trace:${entry.traceId.slice(0, 8)}`,
      tooltipTag: `trace:${entry.traceId}`,
      value: entry.traceId,
    })
  }
  if (entry.jobId) {
    const shouldIncludeJob = showDetailTags.value ? true : !redundantJob && (showAll || tags.length === 0)
    if (shouldIncludeJob) {
      tags.push({
        kind: 'job',
        label: `job:${entry.jobId}`,
        tooltipTag: `job:${entry.jobId}`,
        value: entry.jobId,
      })
    }
  }
  return tags
}

/** 切换行尾完整链路标签展示模式并持久化。 */
function toggleDetailTags() {
  showDetailTags.value = !showDetailTags.value
  localStorage.setItem(DETAIL_TAGS_STORAGE_KEY, showDetailTags.value ? '1' : '0')
}

/** 格式化文件体积，0 字节显示轻量占位。 */
function formatCompactSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B'
  return formatFileSize(bytes, 1)
}

/** 判断日志视口是否接近底部。 */
function isNearBottom(): boolean {
  if (!logViewportRef.value) return true
  const { scrollTop, scrollHeight, clientHeight } = logViewportRef.value
  return scrollHeight - scrollTop - clientHeight <= SCROLL_BOTTOM_THRESHOLD
}

/** 判断日志视口是否接近最新日志一端（正序为底部，倒序为顶部）。 */
function isNearLatest(): boolean {
  if (newestFirst.value) {
    return (logViewportRef.value?.scrollTop ?? 0) <= SCROLL_BOTTOM_THRESHOLD
  }
  return isNearBottom()
}

/** 将日志视口滚动到最新日志一端（正序为底部，倒序为顶部）。 */
function scrollToLatest(behavior: ScrollBehavior = 'auto') {
  const viewport = logViewportRef.value
  if (!viewport) return

  const targetTop = newestFirst.value ? 0 : viewport.scrollHeight
  if (typeof viewport.scrollTo === 'function') {
    viewport.scrollTo({
      top: targetTop,
      behavior,
    })
  } else {
    viewport.scrollTop = targetTop
  }
  virtualScrollRef.value?.calculateVisibleItems?.()
}

let isUnmounted = false

/** 合并同一帧内的多次滚动请求为单一 requestAnimationFrame 调度。 */
function scheduleScrollToLatest(behavior: ScrollBehavior = 'auto') {
  if (isUnmounted) return
  if (behavior === 'smooth') {
    pendingScrollBehavior = 'smooth'
  }
  if (scrollRafId !== null) return

  scrollRafId = window.requestAnimationFrame(() => {
    scrollRafId = null
    if (isUnmounted) return
    const nextBehavior = pendingScrollBehavior
    pendingScrollBehavior = 'auto'
    scrollToLatest(nextBehavior)
  })
}

/** 启用日志末尾跟随并清空待查看计数。 */
function enableFollow(behavior: ScrollBehavior = 'auto') {
  followTail.value = true
  pendingLogCount.value = 0
  scheduleScrollToLatest(behavior)
}

/** 切换日志倒序显示，切换后吸附到最新日志一端。 */
function toggleNewestFirst() {
  newestFirst.value = !newestFirst.value
  localStorage.setItem('MP_LOG_NEWEST_FIRST', newestFirst.value ? '1' : '0')
  enableFollow()
}

/** 根据被动滚动事件更新末尾跟随状态。 */
function handleScroll() {
  if (isNearLatest()) {
    followTail.value = true
    pendingLogCount.value = 0
    return
  }
  followTail.value = false
}

/** 点击左侧/移动端板块按钮切换板块。 */
function handleSelectScope(scopeId: string) {
  selectScope(scopeId)
  enableFollow()
}

/** 插件二级下拉切换。 */
function handlePluginScopeChange(scopeId: string | null) {
  selectScope(scopeId || 'plugin')
  enableFollow()
}

/** 加载更早历史前暂停末尾跟随，避免视口被拉回最新端。 */
async function handleLoadOlderHistory() {
  followTail.value = false
  await loadOlderHistory()
}

/** 手动刷新板块 1h 徽标与磁盘体积。 */
function handleRefreshScopes() {
  void refreshScopes().catch(() => {
    // 手动刷新板块统计失败时静默保留上次结果，避免未捕获拒绝
  })
}

/** 手动重新连接日志流或重试失败的加载。 */
function handleReconnectStream() {
  void reconnectStream()
}

watch(
  activeScope,
  nextScope => {
    pendingLogCount.value = 0
    followTail.value = true
    emit('update:activeScope', nextScope)
  },
  { immediate: true },
)

watch(followAnchorKey, (currentKey, previousKey) => {
  if (!followTail.value || !currentKey || currentKey === previousKey) {
    return
  }
  scheduleScrollToLatest()
})

onUnmounted(() => {
  isUnmounted = true
  if (scrollRafId !== null) {
    window.cancelAnimationFrame(scrollRafId)
    scrollRafId = null
  }
})
</script>

<template>
  <div class="logging-workbench" :class="{ 'has-sidebar': showScopeNavigation }" :style="loggingViewStyle">
    <!-- 桌面端左侧多板块导航栏 -->
    <aside
      v-if="showScopeNavigation && display.mdAndUp.value"
      class="logging-sidebar"
      :aria-label="t('logging.scopesTitle')"
    >
      <div class="logging-sidebar__header">
        <span class="logging-sidebar__title">{{ t('logging.scopesTitle') }}</span>
        <VBtn
          variant="text"
          icon
          size="x-small"
          class="logging-sidebar__refresh"
          :loading="isRefreshingScopes"
          :title="t('logging.refreshScopes')"
          :aria-label="t('logging.refreshScopes')"
          @click="handleRefreshScopes"
        >
          <VIcon icon="mdi-refresh" size="15" />
        </VBtn>
      </div>

      <div class="logging-sidebar__list">
        <div v-for="section in scopeSections" :key="section.key" class="logging-sidebar__section">
          <div class="logging-sidebar__section-label">{{ section.label }}</div>

          <button
            v-for="item in section.items"
            :key="item.id"
            type="button"
            class="logging-scope-item"
            :class="{ 'is-active': activeNavScopeId === item.id }"
            :data-scope-id="item.id"
            :title="item.description || item.name"
            @click="handleSelectScope(item.id)"
          >
            <span class="logging-scope-item__main">
              <VIcon :icon="getLogScopeIcon(item.id)" size="15" class="logging-scope-item__icon" />
              <span class="logging-scope-item__name">{{ item.name }}</span>
            </span>

            <span class="logging-scope-item__meta">
              <span
                v-if="item.error_count_1h > 0"
                class="logging-scope-badge logging-scope-badge--error"
                :data-testid="`scope-error-badge-${item.id}`"
              >
                {{ item.error_count_1h }}
              </span>
              <span
                v-if="item.warn_count_1h > 0"
                class="logging-scope-badge logging-scope-badge--warn"
                :data-testid="`scope-warn-badge-${item.id}`"
              >
                {{ item.warn_count_1h }}
              </span>
              <span v-if="item.file_size > 0" class="logging-scope-item__size">
                {{ formatCompactSize(item.file_size) }}
              </span>
            </span>
          </button>
        </div>
      </div>

      <div class="logging-sidebar__footer">
        <div class="logging-quota-text">
          {{ t('logging.quotaUsage', { used: formatCompactSize(totalSize), quota: totalQuotaMb }) }}
        </div>
        <div class="logging-quota-bar">
          <div
            class="logging-quota-bar__fill"
            :class="quotaToneClass"
            :style="{ inlineSize: `${quotaUsagePercent}%` }"
          />
        </div>
      </div>
    </aside>

    <!-- 主工作区 -->
    <div class="logging-view">
      <!-- 移动端横向滚动板块选择条 -->
      <div
        v-if="showScopeNavigation && !display.mdAndUp.value"
        class="logging-mobile-scopes"
        role="tablist"
        :aria-label="t('logging.scopesTitle')"
      >
        <button
          v-for="item in displayScopes"
          :key="item.id"
          type="button"
          role="tab"
          :aria-selected="activeNavScopeId === item.id"
          class="logging-mobile-scope-chip"
          :class="{ 'is-active': activeNavScopeId === item.id }"
          @click="handleSelectScope(item.id)"
        >
          <VIcon :icon="getLogScopeIcon(item.id)" size="14" />
          <span>{{ item.name }}</span>
          <span v-if="item.error_count_1h > 0" class="logging-scope-badge logging-scope-badge--error">
            {{ item.error_count_1h }}
          </span>
          <span v-if="item.warn_count_1h > 0" class="logging-scope-badge logging-scope-badge--warn">
            {{ item.warn_count_1h }}
          </span>
        </button>
      </div>

      <!-- 插件运行二级下拉选择器 -->
      <div v-if="showPluginSelector" class="logging-plugin-bar">
        <VSelect
          :model-value="activeScope"
          :items="pluginSelectItems"
          item-title="title"
          item-value="value"
          density="compact"
          variant="solo-filled"
          flat
          hide-details
          class="mp-search-field logging-plugin-select"
          :placeholder="t('logging.selectPlugin')"
          :no-data-text="t('logging.noPlugins')"
          :aria-label="t('logging.selectPlugin')"
          @update:model-value="handlePluginScopeChange"
        >
          <template #prepend-inner>
            <VIcon icon="mdi-puzzle-outline" size="16" class="text-medium-emphasis" />
          </template>
          <template #item="{ props: itemProps, item }">
            <VListItem v-bind="itemProps" density="compact">
              <template #title>
                <div class="logging-plugin-option">
                  <span class="logging-plugin-option__title">{{ item.raw.title }}</span>
                  <span class="logging-plugin-option__badges">
                    <span v-if="item.raw.errorCount > 0" class="logging-scope-badge logging-scope-badge--error">
                      {{ item.raw.errorCount }}
                    </span>
                    <span v-if="item.raw.warnCount > 0" class="logging-scope-badge logging-scope-badge--warn">
                      {{ item.raw.warnCount }}
                    </span>
                    <span v-if="item.raw.fileSize > 0" class="logging-scope-item__size">
                      {{ formatCompactSize(item.raw.fileSize) }}
                    </span>
                  </span>
                </div>
              </template>
            </VListItem>
          </template>
        </VSelect>
      </div>

      <!-- 主筛选工具栏 -->
      <div class="logging-toolbar">
        <span
          class="logging-status-pill"
          :class="`is-${statusIndicator.tone}`"
          :title="mode === 'legacy' ? t('logging.legacyModeHint') : statusIndicator.label"
          data-testid="logging-status-pill"
        >
          <span class="logging-status-dot" />
          <span class="logging-status-label">{{ statusIndicator.label }}</span>
        </span>

        <VBtn
          v-if="streamStatus === 'disconnected' || streamStatus === 'error'"
          size="x-small"
          variant="tonal"
          color="primary"
          prepend-icon="mdi-refresh"
          class="logging-reconnect-btn"
          data-testid="logging-reconnect-btn"
          @click="handleReconnectStream"
        >
          {{ t('logging.reconnect') }}
        </VBtn>

        <div v-if="display.mdAndUp.value" class="mp-segmented logging-level-segmented" role="group">
          <button
            v-for="level in levelOptions"
            :key="level"
            type="button"
            class="mp-segmented__btn logging-level-btn"
            :class="[`logging-level-btn--${level.toLowerCase()}`, { 'is-active': selectedLevel === level }]"
            @click="selectedLevel = level"
          >
            {{ level === 'ALL' ? t('common.all') : level }}
          </button>
        </div>

        <VSelect
          v-else
          v-model="selectedLevel"
          :items="levelOptions"
          density="compact"
          variant="solo-filled"
          flat
          hide-details
          class="mp-search-field logging-level-select"
          :menu-props="{ width: 'auto' }"
        >
          <template #selection="{ item }">
            <span
              :class="item.value === 'ALL' ? 'text-primary' : `text-${logColorMap[item.value] || 'secondary'}`"
              class="font-weight-medium"
            >
              {{ item.value === 'ALL' ? t('logging.allLevels') : item.value }}
            </span>
          </template>
          <template #item="{ props: itemProps, item }">
            <VListItem v-bind="itemProps" density="compact">
              <template #title>
                <span
                  :class="item.value === 'ALL' ? 'text-primary' : `text-${logColorMap[item.value] || 'secondary'}`"
                  class="font-weight-medium"
                >
                  {{ item.value === 'ALL' ? t('logging.allLevels') : item.value }}
                </span>
              </template>
            </VListItem>
          </template>
        </VSelect>

        <VSelect
          v-model="selectedTimeRange"
          :items="timeRangeOptions"
          item-title="title"
          item-value="value"
          density="compact"
          variant="solo-filled"
          flat
          hide-details
          class="mp-search-field logging-time-select"
          :aria-label="t('logging.timeRangeAll')"
        />

        <VTextField
          v-model="searchQuery"
          class="mp-search-field logging-search"
          density="compact"
          variant="solo-filled"
          flat
          single-line
          hide-details
          clearable
          prepend-inner-icon="mdi-magnify"
          :placeholder="t('logging.searchPlaceholder')"
          @click:clear="searchQuery = ''"
        />

        <div class="logging-stream-actions">
          <VBtn
            :variant="showDetailTags ? 'tonal' : 'text'"
            :color="showDetailTags ? 'primary' : undefined"
            icon
            size="small"
            class="logging-stream-action"
            :class="{ 'is-active': showDetailTags }"
            :title="showDetailTags ? t('logging.hideDetailTags') : t('logging.showDetailTags')"
            :aria-label="showDetailTags ? t('logging.hideDetailTags') : t('logging.showDetailTags')"
            data-testid="logging-detail-tags-toggle"
            @click="toggleDetailTags"
          >
            <VIcon :icon="showDetailTags ? 'mdi-tag' : 'mdi-tag-outline'" size="16" />
          </VBtn>

          <VBtn
            :variant="newestFirst ? 'tonal' : 'text'"
            :color="newestFirst ? 'primary' : undefined"
            icon
            size="small"
            class="logging-stream-action"
            :class="{ 'is-active': newestFirst }"
            :title="newestFirst ? t('logging.oldestFirst') : t('logging.newestFirst')"
            :aria-label="newestFirst ? t('logging.oldestFirst') : t('logging.newestFirst')"
            @click="toggleNewestFirst"
          >
            <VIcon :icon="newestFirst ? 'mdi-sort-descending' : 'mdi-sort-ascending'" size="16" />
          </VBtn>

          <VBtn
            :variant="!isPaused ? 'tonal' : 'text'"
            :color="!isPaused ? 'success' : undefined"
            icon
            size="small"
            class="logging-stream-action"
            :class="{ 'is-live': !isPaused }"
            :title="isPaused ? t('logging.resumeStream') : t('logging.pauseStream')"
            :aria-label="isPaused ? t('logging.resumeStream') : t('logging.pauseStream')"
            @click="toggleStreamState"
          >
            <VIcon :icon="isPaused ? 'mdi-play' : 'mdi-pause'" size="16" />
          </VBtn>
        </div>
      </div>

      <!-- 跨板块任务链路激活筛选栏 -->
      <div v-if="hasActiveCorrelation" class="logging-correlation-bar" data-testid="logging-correlation-bar">
        <span class="logging-correlation-bar__label">
          <VIcon icon="mdi-transit-connection-variant" size="14" />
          {{ t('logging.correlationLabel') }}
        </span>

        <VChip
          v-if="activeSubscribeId !== null"
          size="x-small"
          color="primary"
          variant="tonal"
          closable
          @click:close="clearCorrelationFilter('subscribe')"
        >
          sub#{{ activeSubscribeId }}
        </VChip>

        <VChip
          v-if="activeWorkflowId !== null"
          size="x-small"
          color="info"
          variant="tonal"
          closable
          @click:close="clearCorrelationFilter('workflow')"
        >
          wf#{{ activeWorkflowId }}
        </VChip>

        <VChip
          v-if="activeTraceId"
          size="x-small"
          color="secondary"
          variant="tonal"
          closable
          :title="activeTraceId"
          @click:close="clearCorrelationFilter('trace')"
        >
          trace:{{ activeTraceId.slice(0, 8) }}
        </VChip>

        <VChip
          v-if="activeJobId"
          size="x-small"
          color="warning"
          variant="tonal"
          closable
          @click:close="clearCorrelationFilter('job')"
        >
          job:{{ activeJobId }}
        </VChip>

        <VBtn
          v-if="activeScope !== 'all' && !isFixedScopeMode"
          size="x-small"
          variant="tonal"
          color="primary"
          prepend-icon="mdi-view-list-outline"
          @click="viewCorrelationInAllScopes"
        >
          {{ t('logging.viewFullTraceInAll') }}
        </VBtn>

        <VBtn size="x-small" variant="text" color="secondary" @click="clearCorrelationFilter()">
          {{ t('logging.clearCorrelation') }}
        </VBtn>
      </div>

      <!-- 虚拟滚动日志视口 -->
      <div ref="logViewportRef" class="logging-shell mp-well is-wrap" @scroll.passive="handleScroll">
        <div v-if="isInitialLoading && displayLogs.length === 0" class="logging-loading-overlay">
          <LoadingBanner :text="t('logging.initializing') + ' ...'" />
        </div>

        <div
          v-else-if="streamStatus === 'error' && displayLogs.length === 0"
          class="logging-empty logging-empty--error"
          role="alert"
          data-testid="logging-error-state"
        >
          <VIcon icon="mdi-alert-circle-outline" size="20" color="error" />
          <span>{{ loadError || t('logging.loadFailed') }}</span>
          <VBtn
            size="small"
            variant="tonal"
            color="primary"
            prepend-icon="mdi-refresh"
            data-testid="logging-error-retry-btn"
            @click="handleReconnectStream"
          >
            {{ t('common.retry') }}
          </VBtn>
        </div>

        <div v-else-if="displayLogs.length === 0" class="logging-empty">
          <VIcon :icon="entries.length === 0 ? 'mdi-console-line' : 'mdi-filter-remove-outline'" size="20" />
          <span>
            {{ entries.length === 0 ? t('logging.waitingForLogs') : t('common.noMatchingData') }}
          </span>
        </div>

        <div v-else class="logging-list">
          <!-- 正序模式：顶部「加载更早历史」 -->
          <div v-if="!newestFirst && mode === 'scoped' && hasMore" class="logging-older-action">
            <VBtn
              size="small"
              variant="tonal"
              color="secondary"
              prepend-icon="mdi-history"
              :loading="isLoadingOlder"
              @click="handleLoadOlderHistory"
            >
              {{ isLoadingOlder ? t('logging.loadingOlderHistory') : t('logging.loadOlderHistory') }}
            </VBtn>
          </div>

          <VVirtualScroll ref="virtualScrollRef" renderless :items="displayLogs" :item-height="VIRTUAL_ITEM_HEIGHT">
            <template #default="{ item, itemRef }">
              <div
                :ref="itemRef"
                :key="item.key"
                class="logging-record"
                :class="[
                  item.stripeIndex % 2 === 0 ? 'is-even' : 'is-odd',
                  `level-${(item.level || 'plain').toLowerCase()}`,
                ]"
              >
                <div class="logging-record-prefix">
                  <span class="logging-record-time" :title="item.timestamp || item.secondDisplay">
                    {{ formatCompactTime(item) }}
                  </span>

                  <span class="logging-record-level" :class="`level-${(item.level || 'plain').toLowerCase()}`">
                    {{ getCompactLevelLabel(item.level) }}
                  </span>

                  <button
                    v-if="activeScope === 'all' && item.scope && item.scope !== 'all'"
                    type="button"
                    class="logging-record-scope"
                    :title="t('logging.switchToScope', { name: getScopeShortLabel(item.scope) })"
                    @click="handleSelectScope(item.scope)"
                  >
                    {{ getScopeCompactLabel(item.scope) }}
                  </button>
                  <span v-else-if="activeScope === 'all'" class="logging-record-scope-placeholder" aria-hidden="true" />
                </div>

                <div class="logging-record-panel" :class="item.stripeIndex % 2 === 0 ? 'is-even' : 'is-odd'">
                  <div class="logging-record-body">{{ item.message }}</div>

                  <div
                    v-if="item.source || item.appName || hasVisibleCorrelationTags(item)"
                    class="logging-record-meta"
                  >
                    <span v-if="item.appName" class="logging-record-app">[{{ item.appName }}]</span>

                    <span v-if="item.source" class="logging-record-source" :title="item.source">
                      {{ item.source }}
                    </span>

                    <span v-if="hasVisibleCorrelationTags(item)" class="logging-record-tags">
                      <button
                        v-for="tag in getVisibleCorrelationTags(item)"
                        :key="`${tag.kind}-${tag.value}`"
                        type="button"
                        class="logging-tag-chip"
                        :class="`logging-tag-chip--${tag.kind}`"
                        :title="t('logging.filterByCorrelation', { tag: tag.tooltipTag })"
                        @click="applyCorrelationFilter(tag.kind, tag.value)"
                      >
                        {{ tag.label }}
                      </button>
                    </span>
                  </div>
                </div>
              </div>
            </template>
          </VVirtualScroll>

          <!-- 倒序模式：底部「加载更早历史」 -->
          <div v-if="newestFirst && mode === 'scoped' && hasMore" class="logging-older-action">
            <VBtn
              size="small"
              variant="tonal"
              color="secondary"
              prepend-icon="mdi-history"
              :loading="isLoadingOlder"
              @click="handleLoadOlderHistory"
            >
              {{ isLoadingOlder ? t('logging.loadingOlderHistory') : t('logging.loadOlderHistory') }}
            </VBtn>
          </div>
        </div>

        <div v-if="pendingLogCount > 0 && !followTail" class="logging-latest-action">
          <VBtn
            size="small"
            color="primary"
            variant="elevated"
            :prepend-icon="newestFirst ? 'mdi-arrow-up' : 'mdi-arrow-down'"
            @click="enableFollow('smooth')"
          >
            {{ t('logging.jumpToLatest', { count: pendingLogCount }) }}
          </VBtn>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* stylelint-disable selector-pseudo-class-no-unknown */
.logging-workbench {
  --logging-shell-background: rgb(var(--v-theme-surface));
  --logging-text: rgba(var(--v-theme-on-surface), 0.88);
  --logging-muted: rgba(var(--v-theme-on-surface), 0.56);

  display: flex;
  overflow: hidden;
  block-size: 100%;
  inline-size: 100%;
  min-block-size: 20rem;
}

.logging-sidebar {
  display: flex;
  flex: 0 0 13.75rem;
  flex-direction: column;
  border-inline-end: 1px solid var(--mp-hairline);
  background: var(--mp-surface-recessed);
  inline-size: 13.75rem;
  min-block-size: 0;
}

.logging-sidebar__header {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: space-between;
  border-block-end: 1px solid var(--mp-hairline);
  padding-block: 8px;
  padding-inline: 12px 6px;
}

.logging-sidebar__title {
  color: rgba(var(--v-theme-on-surface), 0.78);
  font-size: 12.5px;
  font-weight: 600;
  letter-spacing: 0.02em;
}

.logging-sidebar__list {
  display: flex;
  overflow: auto;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 8px;
  min-block-size: 0;
  padding-block: 8px;
  padding-inline: 6px;
}

.logging-sidebar__section {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.logging-sidebar__section-label {
  color: var(--logging-muted);
  font-size: 11px;
  font-weight: 600;
  padding-block: 2px 3px;
  padding-inline: 8px;
}

.logging-scope-item {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--logging-text);
  cursor: pointer;
  font-size: 12.5px;
  gap: 6px;
  inline-size: 100%;
  padding-block: 6px;
  padding-inline: 8px;
  text-align: start;
  transition:
    background-color 0.14s ease,
    border-color 0.14s ease;
}

.logging-scope-item:hover {
  background: var(--mp-tile-hover-bg);
}

.logging-scope-item.is-active {
  border-color: var(--mp-tile-selected-border);
  background: var(--mp-tile-selected-bg);
  color: rgb(var(--v-theme-primary));
  font-weight: 600;
}

.logging-scope-item__main {
  display: inline-flex;
  overflow: hidden;
  align-items: center;
  gap: 6px;
  min-inline-size: 0;
}

.logging-scope-item__icon {
  flex: 0 0 auto;
  opacity: 0.85;
}

.logging-scope-item__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.logging-scope-item__meta {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 4px;
}

.logging-scope-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 999px;
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
  font-weight: 700;
  line-height: 1;
  min-block-size: 16px;
  min-inline-size: 16px;
  padding-block: 2px;
  padding-inline: 5px;
}

.logging-scope-badge--error {
  background: rgba(var(--v-theme-error), 0.16);
  color: rgb(var(--v-theme-error));
}

.logging-scope-badge--warn {
  background: rgba(var(--v-theme-warning), 0.18);
  color: rgb(var(--v-theme-warning));
}

.logging-scope-item__size {
  color: var(--logging-muted);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.logging-sidebar__footer {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  border-block-start: 1px solid var(--mp-hairline);
  gap: 5px;
  padding-block: 8px;
  padding-inline: 10px;
}

.logging-quota-text {
  color: var(--logging-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.logging-quota-bar {
  overflow: hidden;
  border-radius: 999px;
  background: rgba(var(--v-theme-on-surface), 0.1);
  block-size: 4px;
  inline-size: 100%;
}

.logging-quota-bar__fill {
  border-radius: 999px;
  block-size: 100%;
  transition: inline-size 0.25s ease;
}

.logging-quota-bar__fill.is-normal {
  background: rgb(var(--v-theme-primary));
}

.logging-quota-bar__fill.is-warning {
  background: rgb(var(--v-theme-warning));
}

.logging-quota-bar__fill.is-danger {
  background: rgb(var(--v-theme-error));
}

.logging-view {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  block-size: 100%;
  gap: 8px;
  min-block-size: 0;
  min-inline-size: 0;
  padding-block: 8px;
  padding-inline: 10px;
}

.logging-mobile-scopes {
  display: flex;
  overflow-x: auto;
  flex: 0 0 auto;
  align-items: center;
  gap: 6px;
  padding-block: 2px 4px;
  scrollbar-width: none;
}

.logging-mobile-scopes::-webkit-scrollbar {
  display: none;
}

.logging-mobile-scope-chip {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  border: 1px solid transparent;
  border-radius: 999px;
  background: var(--mp-tile-bg);
  block-size: 32px;
  color: var(--logging-text);
  cursor: pointer;
  font-size: 12px;
  gap: 5px;
  padding-block: 0;
  padding-inline: 10px;
  white-space: nowrap;
}

.logging-mobile-scope-chip.is-active {
  border-color: var(--mp-tile-selected-border);
  background: var(--mp-tile-selected-bg);
  color: rgb(var(--v-theme-primary));
  font-weight: 600;
}

.logging-plugin-bar {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
}

.logging-plugin-select {
  max-inline-size: 26rem;
}

.logging-plugin-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  inline-size: 100%;
}

.logging-plugin-option__title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.logging-plugin-option__badges {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 4px;
}

.logging-toolbar {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.logging-status-pill {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  border: none;
  border-radius: 8px;
  background: var(--mp-tile-bg);
  block-size: 32px;
  font-size: 11px;
  font-weight: 700;
  gap: 5px;
  letter-spacing: 0.03em;
  padding-block: 0;
  padding-inline: 10px;
  white-space: nowrap;
}

.logging-status-dot {
  border-radius: 50%;
  block-size: 7px;
  inline-size: 7px;
}

.logging-status-pill.is-live {
  background: rgba(var(--v-theme-success), 0.11);
  color: rgb(var(--v-theme-success));
}

.logging-status-pill.is-live .logging-status-dot {
  background: rgb(var(--v-theme-success));
}

.logging-status-pill.is-paused {
  color: var(--logging-muted);
}

.logging-status-pill.is-paused .logging-status-dot {
  background: rgba(var(--v-theme-on-surface), 0.38);
}

.logging-status-pill.is-reconnecting {
  background: rgba(var(--v-theme-warning), 0.12);
  color: rgb(var(--v-theme-warning));
}

.logging-status-pill.is-reconnecting .logging-status-dot {
  background: rgb(var(--v-theme-warning));
}

.logging-status-pill.is-disconnected,
.logging-status-pill.is-error {
  background: rgba(var(--v-theme-error), 0.12);
  color: rgb(var(--v-theme-error));
}

.logging-status-pill.is-disconnected .logging-status-dot,
.logging-status-pill.is-error .logging-status-dot {
  background: rgb(var(--v-theme-error));
}

.logging-reconnect-btn {
  flex: 0 0 auto;
  block-size: 32px !important;
  border-radius: 8px !important;
}

.logging-status-pill.is-legacy {
  background: rgba(var(--v-theme-info), 0.11);
  color: rgb(var(--v-theme-info));
}

.logging-status-pill.is-legacy .logging-status-dot {
  background: rgb(var(--v-theme-info));
}

.logging-status-pill.is-connecting {
  color: var(--logging-muted);
}

.logging-status-pill.is-connecting .logging-status-dot {
  background: rgb(var(--v-theme-primary));
}

.logging-level-segmented {
  flex: 0 0 auto;
}

.logging-level-btn {
  font-size: 12px;
  font-weight: 600;
  padding-inline: 10px;
}

.logging-level-btn--debug:not(.is-active) {
  color: rgb(var(--v-theme-secondary));
}

.logging-level-btn--info:not(.is-active) {
  color: rgb(var(--v-theme-success));
}

.logging-level-btn--warning:not(.is-active) {
  color: rgb(var(--v-theme-warning));
}

.logging-level-btn--error:not(.is-active) {
  color: rgb(var(--v-theme-error));
}

.logging-level-select {
  flex: 0 0 7rem;
  min-inline-size: 7rem;
}

.logging-time-select {
  flex: 0 0 8.5rem;
  min-inline-size: 8.5rem;
}

.logging-search {
  flex: 1 1 10rem;
  min-inline-size: 6rem;
}

.logging-plugin-select :deep(.v-field),
.logging-level-select :deep(.v-field),
.logging-time-select :deep(.v-field),
.logging-search :deep(.v-field) {
  min-block-size: 32px;
}

.logging-plugin-select :deep(.v-field__input),
.logging-level-select :deep(.v-field__input),
.logging-time-select :deep(.v-field__input),
.logging-search :deep(.v-field__input) {
  min-block-size: 32px;
  padding-block: 0;
  font-size: 12.5px;
}

.logging-plugin-select :deep(.v-field__append-inner),
.logging-plugin-select :deep(.v-field__prepend-inner),
.logging-level-select :deep(.v-field__append-inner),
.logging-time-select :deep(.v-field__append-inner),
.logging-search :deep(.v-field__prepend-inner),
.logging-search :deep(.v-field__clearable) {
  align-items: center;
  min-block-size: 32px;
  padding-block: 0;
}

.logging-stream-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.logging-stream-action {
  border: none;
  border-radius: 8px !important;
  block-size: 32px !important;
  color: var(--logging-muted);
  inline-size: 32px !important;
  min-inline-size: 32px !important;
}

.logging-stream-action:not(.is-active):not(.is-live) {
  background: var(--mp-tile-bg);
}

.logging-stream-action:not(.is-active):not(.is-live):hover {
  background: var(--mp-tile-hover-bg);
  color: rgb(var(--v-theme-on-surface));
}

.logging-stream-action.is-active {
  color: rgb(var(--v-theme-primary));
}

.logging-stream-action.is-live {
  color: rgb(var(--v-theme-success));
}

.logging-correlation-bar {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  align-items: center;
  border: none;
  border-radius: 8px;
  background: rgba(var(--v-theme-primary), 0.08);
  gap: 6px;
  padding-block: 5px;
  padding-inline: 10px;
}

.logging-correlation-bar__label {
  display: inline-flex;
  align-items: center;
  color: rgb(var(--v-theme-primary));
  font-size: 12px;
  font-weight: 600;
  gap: 4px;
}

.logging-shell {
  position: relative;
  overflow: auto;
  flex: 1 1 auto;
  padding: 4px 0;
  min-block-size: 0;
}

.logging-loading-overlay {
  position: sticky;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  inset-block-start: 0;
  margin-block-end: 8px;
  padding-block: 8px 10px;
  padding-inline: 12px;
}

.logging-loading-overlay :deep(.initial-loading-container) {
  min-block-size: 10rem;
}

.logging-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  block-size: 100%;
  color: var(--logging-muted);
  font-size: 13px;
  gap: 8px;
  min-block-size: 16rem;
}

.logging-empty--error {
  flex-wrap: wrap;
  color: rgb(var(--v-theme-error));
  padding-inline: 16px;
  text-align: center;
}

.logging-list {
  display: flex;
  flex-direction: column;
  min-inline-size: 100%;
}

.logging-older-action {
  display: flex;
  justify-content: center;
  padding-block: 6px 8px;
}

.logging-record {
  display: grid;
  align-items: baseline;
  border-block-end: 1px solid var(--mp-hairline);
  border-inline-start: 2px solid transparent;
  contain: layout style;
  gap: 10px;
  grid-template-columns: auto minmax(0, 1fr);
  padding-block: 5px;
  padding-inline: 10px 12px;
  transition: background-color 0.12s var(--mp-motion-ease-standard);
}

.logging-record:last-child {
  border-block-end: none;
}

.logging-record.is-even {
  background: rgba(var(--v-theme-on-surface), 0.02);
}

.logging-record.is-odd {
  background: transparent;
}

.logging-record.level-warning {
  border-inline-start-color: rgba(var(--v-theme-warning), 0.72);
  background: rgba(var(--v-theme-warning), 0.045);
}

.logging-record.level-error,
.logging-record.level-critical {
  border-inline-start-color: rgba(var(--v-theme-error), 0.85);
  background: rgba(var(--v-theme-error), 0.06);
}

.logging-record:hover {
  background: var(--mp-tile-hover-bg);
}

.logging-record-prefix {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: baseline;
  font-family: 'JetBrains Mono', 'Fira Code', Consolas, monospace;
  gap: 8px;
  line-height: 1.55;
}

.logging-record-time {
  flex: 0 0 auto;
  color: rgba(var(--v-theme-on-surface), 0.46);
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  font-weight: 500;
  inline-size: 6.75rem;
  white-space: nowrap;
}

.logging-record-level {
  flex: 0 0 auto;
  font-size: 11.5px;
  font-weight: 700;
  inline-size: 2.75rem;
  letter-spacing: 0.02em;
  white-space: nowrap;
}

.logging-record-scope,
.logging-record-scope-placeholder {
  flex: 0 0 auto;
  inline-size: 3.15rem;
}

.logging-record-scope {
  display: inline-flex;
  overflow: hidden;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 4px;
  background: rgba(var(--v-theme-on-surface), 0.06);
  color: rgba(var(--v-theme-on-surface), 0.64);
  cursor: pointer;
  font-family: inherit;
  font-size: 11px;
  font-weight: 500;
  line-height: 1.45;
  padding-block: 0;
  padding-inline: 4px;
  text-overflow: ellipsis;
  transition:
    background-color 0.12s ease,
    color 0.12s ease;
  white-space: nowrap;
}

.logging-record-scope:hover {
  background: rgba(var(--v-theme-primary), 0.14);
  color: rgb(var(--v-theme-primary));
}

.logging-record-panel {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  border: none;
  border-radius: 0;
  background: transparent;
  font-family: 'JetBrains Mono', 'Fira Code', Consolas, monospace;
  font-size: 12.5px;
  gap: 4px 12px;
  line-height: 1.55;
  min-inline-size: 0;
  padding: 0;
}

.logging-record-body {
  flex: 1 1 18rem;
  color: rgba(var(--v-theme-on-surface), 0.92);
  min-inline-size: 0;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  word-break: normal;
}

.logging-record-meta {
  display: inline-flex;
  flex: 0 1 auto;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 5px;
  margin-inline-start: auto;
  max-inline-size: 100%;
  opacity: 0.72;
  transition: opacity 0.14s ease;
}

.logging-record:hover .logging-record-meta {
  opacity: 1;
}

.logging-record-source {
  overflow: hidden;
  flex: 0 1 auto;
  color: rgba(var(--v-theme-on-surface), 0.5);
  font-size: 11px;
  max-inline-size: 12rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.logging-record-app {
  flex: 0 0 auto;
  color: rgba(var(--v-theme-on-surface), 0.54);
  font-size: 11px;
}

.logging-record-tags {
  display: inline-flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
}

.logging-tag-chip {
  border: none;
  border-radius: 4px;
  background: rgba(var(--v-theme-on-surface), 0.06);
  color: rgba(var(--v-theme-on-surface), 0.66);
  cursor: pointer;
  font-family: inherit;
  font-size: 10.5px;
  font-weight: 500;
  line-height: 1.35;
  padding-block: 1px;
  padding-inline: 5px;
  transition:
    background-color 0.12s ease,
    color 0.12s ease;
}

.logging-tag-chip--subscribe {
  background: rgba(var(--v-theme-primary), 0.1);
  color: rgba(var(--v-theme-primary), 0.88);
}

.logging-tag-chip--subscribe:hover {
  background: rgba(var(--v-theme-primary), 0.18);
  color: rgb(var(--v-theme-primary));
}

.logging-tag-chip--workflow {
  background: rgba(var(--v-theme-info), 0.1);
  color: rgba(var(--v-theme-info), 0.88);
}

.logging-tag-chip--workflow:hover {
  background: rgba(var(--v-theme-info), 0.18);
  color: rgb(var(--v-theme-info));
}

.logging-tag-chip--trace {
  background: rgba(var(--v-theme-on-surface), 0.06);
  color: rgba(var(--v-theme-on-surface), 0.62);
}

.logging-tag-chip--trace:hover {
  background: rgba(var(--v-theme-on-surface), 0.12);
  color: rgb(var(--v-theme-on-surface));
}

.logging-tag-chip--job {
  background: rgba(var(--v-theme-warning), 0.1);
  color: rgba(var(--v-theme-warning), 0.86);
}

.logging-tag-chip--job:hover {
  background: rgba(var(--v-theme-warning), 0.18);
  color: rgb(var(--v-theme-warning));
}

.logging-record-level.level-trace,
.logging-record-level.level-debug {
  color: rgb(var(--v-theme-secondary));
}

.logging-record-level.level-info {
  color: rgb(var(--v-theme-success));
}

.logging-record-level.level-warning {
  color: rgb(var(--v-theme-warning));
}

.logging-record-level.level-error,
.logging-record-level.level-critical {
  color: rgb(var(--v-theme-error));
}

.logging-record-level.level-plain {
  color: var(--logging-muted);
}

.logging-latest-action {
  position: sticky;
  display: flex;
  justify-content: flex-end;
  inset-block-end: 10px;
  margin-block-start: 10px;
  padding-inline: 10px;
  pointer-events: none;
}

.logging-latest-action :deep(.v-btn) {
  pointer-events: auto;
}

@media (width <= 960px) {
  .logging-workbench {
    flex: 1 1 auto;
    block-size: auto;
    min-block-size: 0;
  }

  .logging-view {
    flex: 1 1 auto;
    block-size: auto;
    min-block-size: 0;
    padding-block: 6px;
    padding-inline: 8px;
  }

  .logging-record {
    gap: 8px;
  }
}

@media (width <= 640px) {
  .logging-toolbar {
    gap: 6px;
  }

  .logging-level-select,
  .logging-time-select {
    flex: 1 1 auto;
    min-inline-size: 0;
  }

  .logging-search {
    flex: 1 1 100%;
    min-inline-size: 0;
  }

  .logging-record {
    gap: 3px;
    grid-template-columns: minmax(0, 1fr);
    padding-block: 6px;
    padding-inline: 8px 10px;
  }

  .logging-record-prefix {
    gap: 6px;
  }

  .logging-record-time {
    font-size: 11px;
    inline-size: auto;
  }

  .logging-record-level {
    font-size: 11px;
    inline-size: auto;
  }

  .logging-record-scope {
    inline-size: auto;
    padding-inline: 5px;
  }

  .logging-record-scope-placeholder {
    display: none;
  }

  .logging-record-panel {
    font-size: 12px;
    gap: 3px 8px;
    padding: 0;
  }

  .logging-record-meta {
    justify-content: flex-start;
    margin-inline-start: 0;
  }

  .logging-shell {
    padding: 4px 0 calc(8px + env(safe-area-inset-bottom, 0px));
  }

  .logging-loading-overlay {
    padding-inline: 10px;
  }
}
</style>
