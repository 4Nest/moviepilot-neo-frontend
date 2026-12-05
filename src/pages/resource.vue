<script setup lang="ts">
import type { LocationQuery } from 'vue-router'
import NoDataFound from '@/components/states/NoDataFound.vue'
import SearchDiagnosticsPanel from '@/components/states/SearchDiagnosticsPanel.vue'
import api from '@/api'
import type { Context, FilterRuleGroup, RejectedSearchItem, SearchDiagnostics, Site } from '@/api/types'
import {
  SEARCH_RULE_NONE_TOKEN,
  decodeSearchRuleGroupsParam,
  normalizeSearchMediaType,
} from '@/composables/useSearchSelection'
import {
  hasRuleConfigurationError,
  normalizeRejectedSearchItems,
  normalizeSearchDiagnostics,
} from '@/utils/searchDiagnostics'
import RejectedTorrentCard from '@/components/cards/RejectedTorrentCard.vue'
import TorrentCard from '@/components/cards/TorrentCard.vue'
import TorrentItem from '@/components/cards/TorrentItem.vue'
import ProgressiveCardGrid from '@/components/misc/ProgressiveCardGrid.vue'
import TorrentFilterBar from '@/components/filter/TorrentFilterBar.vue'
import { useI18n } from '@/composables/useChineseText'
import { useKeepAliveRefresh } from '@/composables/useKeepAliveRefresh'
import { SearchReplaceBatchCollector, isSearchReplaceBatchEvent } from '@/utils/searchStream'
import { useTorrentFilter } from '@/composables/useTorrentFilter'
import { openSharedDialog } from '@/composables/useSharedDialog'
import { markTorrentDownloaded } from '@/utils/torrentDownloadCache'

const AddDownloadDialog = defineAsyncComponent(() => import('@/components/dialog/AddDownloadDialog.vue'))
const SearchSiteDialog = defineAsyncComponent(() => import('@/components/dialog/SearchSiteDialog.vue'))

// 国际化
const { t } = useI18n()

// 使用筛选 composable
const torrentFilter = useTorrentFilter()

// 路由参数
const route = useRoute()
const router = useRouter()

interface SearchParams {
  keyword: string
  type: string
  area: string
  title: string
  year: string
  season: string
  sites: string
  rule_groups: string
}

interface LastSearchContextResponse {
  success?: boolean
  data?: {
    params?: Partial<SearchParams>
    results?: Context[]
    diagnostics?: unknown
    rejected_results?: unknown
  }
}

const resourceSearchParamsStorageKey = 'MP_ResourceSearchParams'
type TorrentViewType = 'card' | 'row'
// 只有最新搜索可以提交结果和可重放参数，避免旧请求覆盖新查询。
let activeSearchRequestId = 0
// 最近一次搜索完整结束的时间戳；KeepAlive 返回时据此判断结果是否仍然新鲜，避免每次回到页面都重新请求全部站点。
let lastSearchSettledAt = 0
/** KeepAlive 返回页面时静默重搜的最小间隔，期间直接展示已有结果。 */
const SILENT_REFRESH_MIN_INTERVAL_MS = 10 * 60 * 1000
const searchDiagnostics = shallowRef<SearchDiagnostics | null>(null)
const rejectedItems = shallowRef<RejectedSearchItem[]>([])
const showRejected = ref(false)
const REJECTED_BATCH_SIZE = 24
const rejectedVisibleCount = ref(REJECTED_BATCH_SIZE)
const visibleRejectedItems = computed(() => rejectedItems.value.slice(0, rejectedVisibleCount.value))
const remainingRejectedCount = computed(() =>
  Math.max(0, rejectedItems.value.length - visibleRejectedItems.value.length),
)

function loadMoreRejectedItems() {
  rejectedVisibleCount.value += REJECTED_BATCH_SIZE
}

function resetRejectedResults() {
  rejectedItems.value = []
  showRejected.value = false
  rejectedVisibleCount.value = REJECTED_BATCH_SIZE
}

watch(showRejected, open => {
  if (!open) {
    rejectedVisibleCount.value = REJECTED_BATCH_SIZE
  }
})

function createSearchParams(query: LocationQuery): SearchParams {
  return {
    keyword: query?.keyword?.toString() ?? '',
    type: query?.type?.toString() ?? '',
    area: query?.area?.toString() ?? '',
    title: query?.title?.toString() ?? '',
    year: query?.year?.toString() ?? '',
    season: query?.season?.toString() ?? '',
    sites: query?.sites?.toString() ?? '',
    rule_groups: query?.rule_groups?.toString() ?? '',
  }
}

function normalizeSearchParams(params?: Partial<SearchParams> | null): SearchParams {
  return {
    keyword: params?.keyword?.toString() ?? '',
    type: params?.type?.toString() ?? '',
    area: params?.area?.toString() ?? '',
    title: params?.title?.toString() ?? '',
    year: params?.year?.toString() ?? '',
    season: params?.season?.toString() ?? '',
    sites: params?.sites?.toString() ?? '',
    rule_groups: params?.rule_groups?.toString() ?? '',
  }
}

function hasSearchKeyword(params: SearchParams): boolean {
  return params.keyword.trim().length > 0
}

function createSearchRequestToken(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function normalizeTorrentViewType(value: string | null): TorrentViewType {
  return value === 'row' ? 'row' : 'card'
}

function loadStoredSearchParams(): SearchParams | null {
  try {
    const rawParams = localStorage.getItem(resourceSearchParamsStorageKey)
    if (!rawParams) return null

    const params = normalizeSearchParams(JSON.parse(rawParams) as Partial<SearchParams>)
    return hasSearchKeyword(params) ? params : null
  } catch (error) {
    console.warn('读取资源搜索参数失败:', error)
    localStorage.removeItem(resourceSearchParamsStorageKey)
    return null
  }
}

function saveStoredSearchParams(params: SearchParams) {
  if (!hasSearchKeyword(params)) return
  localStorage.setItem(resourceSearchParamsStorageKey, JSON.stringify(params))
}

const initialSearchParams = createSearchParams(route.query)
const activeSearchParams = ref<SearchParams>(initialSearchParams)
const lastSearchParams = ref<SearchParams | null>(
  hasSearchKeyword(initialSearchParams) ? { ...initialSearchParams } : loadStoredSearchParams(),
)

function rememberSearchParams(params: SearchParams) {
  if (!hasSearchKeyword(params)) return

  const nextParams = { ...params }
  lastSearchParams.value = nextParams
  saveStoredSearchParams(nextParams)
}

function applyRememberedSearchParams(params?: Partial<SearchParams> | null, syncActive: boolean = false) {
  const nextParams = normalizeSearchParams(params)
  if (!hasSearchKeyword(nextParams)) return null

  rememberSearchParams(nextParams)
  if (syncActive || !hasSearchKeyword(activeSearchParams.value)) {
    activeSearchParams.value = { ...nextParams }
  }
  return nextParams
}

if (hasSearchKeyword(initialSearchParams)) {
  rememberSearchParams(initialSearchParams)
}

async function fetchLastSearchContext() {
  const requestId = activeSearchRequestId
  try {
    const result = (await api.get('search/last/context')) as LastSearchContextResponse
    if (requestId === activeSearchRequestId) {
      applyRememberedSearchParams(result?.data?.params, true)
      searchDiagnostics.value = normalizeSearchDiagnostics(result?.data?.diagnostics)
      rejectedItems.value = normalizeRejectedSearchItems(result?.data?.rejected_results)
      showRejected.value = false
    }
    return Array.isArray(result?.data?.results) ? result.data.results : []
  } catch (error) {
    console.warn('读取上次搜索上下文失败，回退到仅加载结果:', error)
    if (requestId === activeSearchRequestId) {
      searchDiagnostics.value = null
      resetRejectedResults()
    }
    const results = await api.get('search/last')
    return (results as unknown as Context[]) || []
  }
}

async function resolveRefreshSearchParams() {
  if (hasSearchKeyword(activeSearchParams.value)) {
    return { ...activeSearchParams.value }
  }
  if (lastSearchParams.value && hasSearchKeyword(lastSearchParams.value)) {
    return { ...lastSearchParams.value }
  }

  const storedParams = loadStoredSearchParams()
  if (storedParams) {
    applyRememberedSearchParams(storedParams, true)
    return { ...storedParams }
  }

  await fetchLastSearchContext()
  if (lastSearchParams.value && hasSearchKeyword(lastSearchParams.value)) {
    return { ...lastSearchParams.value }
  }

  return null
}

// 查询TMDBID或标题
const keyword = computed(() => activeSearchParams.value.keyword)

// 查询类型
const type = computed(() => activeSearchParams.value.type)

// 搜索字段
const area = computed(() => activeSearchParams.value.area)

// 搜索标题
const title = computed(() => activeSearchParams.value.title)

// 搜索年份
const year = computed(() => activeSearchParams.value.year)

// 搜索季
const season = computed(() => activeSearchParams.value.season)

// 搜索站点，以,分离多个
const sites = computed(() => activeSearchParams.value.sites)

// 视图类型，从localStorage中读取
const viewType = ref<TorrentViewType>(normalizeTorrentViewType(localStorage.getItem('MPTorrentsViewType')))

// 排序设置的存储键
const sortFieldStorageKey = 'MPTorrentsSortField'
const sortTypeStorageKey = 'MPTorrentsSortType'

// 从localStorage恢复排序设置，字段必须是合法排序键，方向仅接受asc/desc，否则保持默认
function restoreSortPreference() {
  const storedField = localStorage.getItem(sortFieldStorageKey)
  if (storedField && Object.prototype.hasOwnProperty.call(torrentFilter.sortTitles, storedField)) {
    torrentFilter.sortField.value = storedField
  }
  const storedType = localStorage.getItem(sortTypeStorageKey)
  if (storedType === 'asc' || storedType === 'desc') {
    torrentFilter.sortType.value = storedType
  }
}
restoreSortPreference()

// 标题已存在时隐藏媒体 ID 前缀关键词（如 tmdb:xxxx），无标题或普通关键词搜索时照常展示
const showKeywordSearchTag = computed(() => {
  const normalizedKeyword = keyword.value.trim()
  if (!normalizedKeyword) return false
  if (title.value.trim() && /^[a-zA-Z]+:/.test(normalizedKeyword)) return false
  return true
})

// 是否有搜索标签
const hasSearchTags = computed(() => {
  return !!(showKeywordSearchTag.value || title.value || year.value || season.value)
})

// 是否启用筛选栏动画
const enableFilterAnimation = ref(true)

// 原始数据列表（未筛选）
const rawDataList = shallowRef<Array<Context>>([])

// 筛选后的数据列表（用于行视图）
const filteredRowDataList = shallowRef<Array<Context>>([])

// 筛选后的数据列表（用于卡片视图）
interface SearchTorrent extends Context {
  more?: Array<Context>
}
const filteredCardDataList = shallowRef<Array<SearchTorrent>>([])

// 是否刷新过
const isRefreshed = ref(false)

const isBatchMode = ref(false)
const selectedTorrents = ref<Context[]>([])
const selectedTorrentSet = computed(() => new Set(selectedTorrents.value.map(item => getTorrentItemKey(item))))
const visibleTorrentItems = computed(() =>
  viewType.value === 'card' ? filteredCardDataList.value : filteredRowDataList.value,
)
const isAllTorrentsSelected = computed(
  () =>
    visibleTorrentItems.value.length > 0 &&
    visibleTorrentItems.value.every(item => selectedTorrentSet.value.has(getTorrentItemKey(item))),
)
const viewToggleIcon = computed(() => (viewType.value === 'card' ? 'mdi-view-list-outline' : 'mdi-view-grid-outline'))

function resetBatchSelection() {
  isBatchMode.value = false
  selectedTorrents.value = []
}

// 筛选/视图/排序变更时裁剪已不在当前可见列表中的勾选项，防止误下载隐藏种子。
function pruneSelectedTorrents() {
  if (!selectedTorrents.value.length) return
  const visibleKeys = new Set(visibleTorrentItems.value.map(item => getTorrentItemKey(item)))
  const nextSelected = selectedTorrents.value.filter(item => visibleKeys.has(getTorrentItemKey(item)))
  if (nextSelected.length !== selectedTorrents.value.length) {
    selectedTorrents.value = nextSelected
  }
}

let activeBatchDialogController: ReturnType<typeof openSharedDialog> | null = null
let activeSiteSettingDialogController: ReturnType<typeof openSharedDialog> | null = null

function closeResourceSharedDialogs() {
  activeBatchDialogController?.close()
  activeBatchDialogController = null
  activeSiteSettingDialogController?.close()
  activeSiteSettingDialogController = null
}

function toggleBatchMode() {
  if (isBatchMode.value) resetBatchSelection()
  else if (visibleTorrentItems.value.length) isBatchMode.value = true
}

function toggleTorrentSelection(item: Context) {
  const itemKey = getTorrentItemKey(item)
  if (selectedTorrentSet.value.has(itemKey))
    selectedTorrents.value = selectedTorrents.value.filter(value => getTorrentItemKey(value) !== itemKey)
  else selectedTorrents.value = [...selectedTorrents.value, item]
}

function toggleSelectAllTorrents() {
  if (isAllTorrentsSelected.value) {
    const visibleKeys = new Set(visibleTorrentItems.value.map(item => getTorrentItemKey(item)))
    selectedTorrents.value = selectedTorrents.value.filter(item => !visibleKeys.has(getTorrentItemKey(item)))
    return
  }
  const missingItems = visibleTorrentItems.value.filter(item => !selectedTorrentSet.value.has(getTorrentItemKey(item)))
  selectedTorrents.value = [...selectedTorrents.value, ...missingItems]
}

function openBatchDownloadDialog() {
  pruneSelectedTorrents()
  const selectedItems = [...selectedTorrents.value]
  const torrents = selectedItems.flatMap(item => (item.torrent_info ? [item.torrent_info] : []))
  if (!torrents.length) return

  activeBatchDialogController?.close()
  activeBatchDialogController = openSharedDialog(
    AddDownloadDialog,
    { torrents },
    {
      close: () => {
        activeBatchDialogController = null
      },
      done: (downloaded: string | Array<{ enclosure?: string }> | undefined) => {
        activeBatchDialogController = null
        const downloadedUrls = new Set(
          typeof downloaded === 'string'
            ? downloaded
              ? [downloaded]
              : []
            : Array.isArray(downloaded)
              ? downloaded.map(item => item?.enclosure).filter((url): url is string => Boolean(url))
              : [],
        )
        selectedItems.forEach(item => {
          const url = item.torrent_info?.enclosure
          if (url && downloadedUrls.has(url)) markTorrentDownloaded(url)
        })
        resetBatchSelection()
      },
      error: (error: string) => {
        activeBatchDialogController = null
        console.error(error)
      },
    },
    { closeOn: ['close', 'done', 'error'] },
  )
}

// 切换搜索结果卡片/列表视图。
function toggleViewType() {
  changeViewType(viewType.value === 'card' ? 'row' : 'card')
}

// 是否正在重新搜索
const isRefreshing = ref(false)

// 加载进度文本
const progressText = ref(t('common.pleaseWait'))

// 加载进度
const progressValue = ref(0)

// 进度是否有效
const progressEnabled = ref(false)

// 进度是否激活
const progressActive = ref(false)

let progressResetTimer: ReturnType<typeof setTimeout> | null = null

// 是否显示搜索进度
const isSearchProgressVisible = computed(
  () => progressActive.value || (!isRefreshed.value && (progressEnabled.value || progressValue.value > 0)),
)

// 归一化搜索进度，避免 SSE 异常值影响显示
const searchProgressPercent = computed(() => Math.min(100, Math.max(0, Math.ceil(Number(progressValue.value) || 0))))

// 搜索进度文案
const searchProgressLabel = computed(() =>
  progressEnabled.value || progressValue.value > 0 ? `${searchProgressPercent.value}%` : '...',
)

// 进度未返回前使用不确定态
const searchProgressIndeterminate = computed(() => !progressEnabled.value && searchProgressPercent.value <= 0)

// 错误标题
const errorTitle = ref(t('resource.noData'))

// 错误描述
const errorDescription = ref(t('resource.noResourceFound'))

const ruleConfigurationError = computed(() => hasRuleConfigurationError(searchDiagnostics.value))
const displayErrorTitle = computed(() =>
  ruleConfigurationError.value ? t('resource.ruleConfigurationError') : errorTitle.value,
)
const displayErrorDescription = computed(() =>
  ruleConfigurationError.value ? t('resource.ruleConfigurationErrorHint') : errorDescription.value,
)

let searchEventSource: EventSource | null = null
let searchStreamIdleTimer: ReturnType<typeof setTimeout> | null = null
let cancelActiveSearchStream: (() => void) | null = null

const streamPreviewLimit = 24
const streamUiFlushDelay = 1000
const streamPreviewBufferLimit = streamPreviewLimit * 4
// 兼容尚未提供心跳的旧后端，同时保留异常半开连接的最终兜底。
const searchStreamIdleTimeout = 5 * 60_000
const searchStreamDoneCloseDelay = 1500

const streamTotalCount = ref(0)
const streamPreviewDataList = shallowRef<Array<Context>>([])

// 搜索过程中还没有任何可展示结果时，显示骨架卡片，等搜索结束后再切换为空态。
const isSearchLoading = computed(() => {
  if (!isSearchProgressVisible.value) return false

  return rawDataList.value.length === 0 && streamPreviewDataList.value.length === 0
})

const displayResourceCount = computed(() =>
  progressActive.value ? streamTotalCount.value : torrentFilter.totalFilteredCount.value,
)

// 搜索中只显示进度区域，避免结果抬头和进度条同时占用顶部空间。
const showResultHeader = computed(() => isRefreshed.value && !progressActive.value)

let pendingStreamItems: Array<Context> = []
const streamReplaceBatchCollector = new SearchReplaceBatchCollector<Context>()
let streamFlushTimer: ReturnType<typeof setTimeout> | null = null
let streamFinalResultApplied = false
let pendingProgressText: string | null = null
let pendingProgressValue: number | null = null
let pendingStreamTotalCount: number | null = null

// 监听筛选条件变化，重新筛选数据
watch(
  () => torrentFilter.filterForm,
  () => {
    applyFilter()
  },
  { deep: true },
)

// 排序变化时持久化到localStorage，并仅执行纯排序避免重跑全量过滤与选项重建
watch([() => torrentFilter.sortField.value, () => torrentFilter.sortType.value], ([field, type]) => {
  localStorage.setItem(sortFieldStorageKey, field)
  localStorage.setItem(sortTypeStorageKey, type)
  applySortOnly()
})

// 应用筛选
function applyFilter() {
  if (viewType.value === 'row') {
    filteredRowDataList.value = torrentFilter.filterRowData(rawDataList.value)
  } else {
    filteredCardDataList.value = torrentFilter.filterCardData(rawDataList.value)
  }
  pruneSelectedTorrents()
}

// 仅应用排序（跳过选项重建和全量筛选）
function applySortOnly() {
  if (viewType.value === 'row') {
    filteredRowDataList.value = torrentFilter.resortRowData(filteredRowDataList.value)
  } else {
    filteredCardDataList.value = torrentFilter.resortCardData(filteredCardDataList.value)
  }
  pruneSelectedTorrents()
}

// 处理筛选表单更新
function handleFilterFormUpdate(key: string, values: string[]) {
  torrentFilter.filterForm[key] = values
}

// 处理全选
function handleSelectAll(key: string) {
  torrentFilter.selectAll(key)
}

// 处理清除筛选
function handleClearFilter(key: string) {
  torrentFilter.clearFilter(key)
}

// 处理清除所有筛选
function handleClearAllFilters() {
  torrentFilter.clearAllFilters()
}

// 处理移除单个筛选
function handleRemoveFilter(key: string, value: string) {
  torrentFilter.removeFilter(key, value)
}

// 使用SSE监听加载进度
function startLoadingProgress() {
  clearProgressResetTimer()
  progressText.value = t('resource.searching')
  progressValue.value = 0
  progressEnabled.value = true
  progressActive.value = true
}

// 停止监听加载进度
function stopLoadingProgress() {
  progressActive.value = false

  // 确保进度显示100%，然后再渐进清零
  progressValue.value = 100
  clearProgressResetTimer()
  progressResetTimer = setTimeout(() => {
    progressResetTimer = null
    progressValue.value = 0
    progressEnabled.value = false
  }, 1500)
}

// 清除延迟归零任务，避免新搜索继承上一轮的进度重置。
function clearProgressResetTimer() {
  if (progressResetTimer) {
    clearTimeout(progressResetTimer)
    progressResetTimer = null
  }
}

// 关闭SSE连接
function closeSearchEventSource(source?: EventSource) {
  if (source && searchEventSource !== source) {
    source.close()
    return
  }

  if (searchEventSource) {
    searchEventSource.close()
    searchEventSource = null
  }

  clearSearchStreamIdleTimer()
}

// 清除搜索流空闲计时器。
function clearSearchStreamIdleTimer() {
  if (searchStreamIdleTimer) {
    clearTimeout(searchStreamIdleTimer)
    searchStreamIdleTimer = null
  }
}

// 渐进式搜索期间只保留有限预览数据，避免每个批次都触发完整筛选和分组计算。
function clearStreamFlushTimer() {
  if (streamFlushTimer) {
    clearTimeout(streamFlushTimer)
    streamFlushTimer = null
  }
}

function clearStreamPreviewState(resetFinalState: boolean = false) {
  clearStreamFlushTimer()
  pendingStreamItems = []
  pendingProgressText = null
  pendingProgressValue = null
  pendingStreamTotalCount = null
  streamReplaceBatchCollector.reset()
  streamPreviewDataList.value = []
  if (resetFinalState) {
    streamFinalResultApplied = false
  }
}

// 将进度和预览列表放到同一个节奏刷新，避免 SSE 到来时多处 UI 各自抖动。
function flushBufferedStreamState() {
  clearStreamFlushTimer()

  if (pendingProgressText !== null) {
    progressText.value = pendingProgressText
  }
  if (pendingProgressValue !== null) {
    progressValue.value = pendingProgressValue
  }
  if (pendingStreamTotalCount !== null) {
    streamTotalCount.value = pendingStreamTotalCount
  }

  pendingProgressText = null
  pendingProgressValue = null
  pendingStreamTotalCount = null

  if (!pendingStreamItems.length) return

  streamPreviewDataList.value = [...pendingStreamItems, ...streamPreviewDataList.value].slice(0, streamPreviewLimit)
  pendingStreamItems = []
  isRefreshed.value = true
}

// 合并短时间内到达的预览和进度更新。
function scheduleStreamFlush() {
  if (streamFlushTimer) return
  streamFlushTimer = setTimeout(() => {
    flushBufferedStreamState()
  }, streamUiFlushDelay)
}

// 获取API URL
function getApiUrl(path: string) {
  const apiBaseUrl = import.meta.env.VITE_API_BASE_URL
  const normalizedBaseUrl = apiBaseUrl.startsWith('http')
    ? apiBaseUrl
    : `${window.location.origin}${apiBaseUrl.startsWith('/') ? apiBaseUrl : `/${apiBaseUrl}`}`

  return new URL(path, normalizedBaseUrl.endsWith('/') ? normalizedBaseUrl : `${normalizedBaseUrl}/`)
}

// 设置搜索参数
function setSearchParam(params: URLSearchParams, key: string, value: unknown) {
  if (value !== undefined && value !== null && value !== '') {
    params.set(key, String(value))
  }
}

// 构建搜索流URL
function buildSearchStreamUrl(params: SearchParams, requestToken?: string) {
  const isMediaSearch = /^[a-zA-Z]+:/.test(params.keyword)
  const url = getApiUrl(
    isMediaSearch ? `search/media/${encodeURIComponent(params.keyword)}/stream` : 'search/title/stream',
  )
  // NEO 前端固定简体中文；后端仍依赖 locale 选择搜索结果语言。
  setSearchParam(url.searchParams, 'locale', 'zh-CN')

  if (isMediaSearch) {
    setSearchParam(url.searchParams, 'mtype', params.type)
    setSearchParam(url.searchParams, 'area', params.area)
    setSearchParam(url.searchParams, 'title', params.title)
    setSearchParam(url.searchParams, 'year', params.year)
    setSearchParam(url.searchParams, 'season', params.season)
    setSearchParam(url.searchParams, 'sites', params.sites)
    setSearchParam(url.searchParams, 'rule_groups', params.rule_groups)
  } else {
    setSearchParam(url.searchParams, 'keyword', params.keyword)
    setSearchParam(url.searchParams, 'sites', params.sites)
    setSearchParam(url.searchParams, 'rule_groups', params.rule_groups)
  }

  if (requestToken) {
    setSearchParam(url.searchParams, '_ts', requestToken)
  }

  return url.toString()
}

// 重置搜索结果
function resetSearchResults() {
  searchDiagnostics.value = null
  resetRejectedResults()
  resetBatchSelection()
  clearStreamPreviewState(true)
  // 新搜索开始时先回到未完成态，避免上一轮空态在 SSE 返回前抢先显示。
  isRefreshed.value = false
  errorDescription.value = t('resource.noResourceFound')
  rawDataList.value = []
  streamTotalCount.value = 0
  torrentFilter.clearAllFilters()
  applyFilter()
}

// 判断已有结果是否仍在新鲜期内；新鲜期内 KeepAlive 返回直接复用，不再向站点发起整轮搜索。
function hasFreshSearchResults() {
  if (!isRefreshed.value || rawDataList.value.length === 0 || lastSearchSettledAt === 0) return false
  return Date.now() - lastSearchSettledAt < SILENT_REFRESH_MIN_INTERVAL_MS
}

// 判断当前页面是否已经完成过一次带关键词的空结果搜索，避免 keep-alive 返回时自动重搜。
function hasLoadedEmptySearchResult() {
  return (
    isRefreshed.value &&
    !progressActive.value &&
    rawDataList.value.length === 0 &&
    hasSearchKeyword(activeSearchParams.value)
  )
}

// 更新搜索进度
function updateSearchProgress(eventData: { [key: string]: any }, flushNow: boolean = false) {
  const text = eventData.text_i18n || eventData.text
  if (text) {
    pendingProgressText = text
  }
  if (typeof eventData.value === 'number') {
    pendingProgressValue = eventData.value
  }
  if (typeof eventData.total_items === 'number') {
    pendingStreamTotalCount = eventData.total_items
  }
  progressEnabled.value = true

  if (flushNow) {
    flushBufferedStreamState()
  } else {
    scheduleStreamFlush()
  }
}

// 设置流式搜索结果
function setStreamResults(items: Context[]) {
  resetBatchSelection()
  clearStreamPreviewState()
  rawDataList.value = items
  if (!progressActive.value) {
    streamTotalCount.value = items.length
  }
  isRefreshed.value = true
  applyFilter()
}

// 追加流式搜索预览结果
function appendStreamResults(items: Context[]) {
  if (!items.length) return

  pendingStreamItems.unshift(...items)
  if (pendingStreamItems.length > streamPreviewBufferLimit) {
    pendingStreamItems = pendingStreamItems.slice(0, streamPreviewBufferLimit)
  }
  scheduleStreamFlush()
}

// 完整最终结果到达后原子替换资源列表。
function applyFinalStreamResults(items: Context[]) {
  streamFinalResultApplied = true
  flushBufferedStreamState()
  setStreamResults(items)
}

// 获取磁力链接的key
function getTorrentItemKey(item: Context, index = 0) {
  return (
    item.torrent_info?.page_url ||
    item.torrent_info?.enclosure ||
    `${item.torrent_info?.site_name || ''}-${item.torrent_info?.title || ''}-${item.torrent_info?.description || ''}` ||
    `torrent-${index}`
  )
}

// 处理搜索流消息
function handleSearchStreamMessage(eventData: { [key: string]: any }) {
  if (eventData.type === 'heartbeat') return

  if (eventData.type === 'error') {
    searchDiagnostics.value = null
    resetRejectedResults()
    updateSearchProgress(eventData, true)
    errorDescription.value = eventData.message_i18n || eventData.message || t('resource.noResourceFound')
    return
  }

  if (isSearchReplaceBatchEvent<Context>(eventData)) {
    const completedItems = streamReplaceBatchCollector.append(eventData)
    updateSearchProgress(eventData, completedItems !== null)
    if (completedItems) applyFinalStreamResults(completedItems)
    return
  }

  if (eventData.type === 'done') {
    searchDiagnostics.value = normalizeSearchDiagnostics(eventData.diagnostics)
    rejectedItems.value = normalizeRejectedSearchItems(eventData.rejected_items)
    showRejected.value = false
  }
  const items = Array.isArray(eventData.items) ? (eventData.items as Context[]) : []
  if (eventData.type === 'append') {
    updateSearchProgress(eventData)
    appendStreamResults(items)
  } else if (eventData.type === 'replace') {
    updateSearchProgress(eventData, true)
    applyFinalStreamResults(items)
  } else if (eventData.type === 'done' && items.length > 0 && !streamFinalResultApplied) {
    updateSearchProgress(eventData, true)
    applyFinalStreamResults(items)
  } else {
    updateSearchProgress(eventData)
  }
}

// 按请求搜索
async function searchByRequest(params: SearchParams, requestToken: string | undefined, requestId: number) {
  const items = await requestSearchResults(params, requestToken)
  if (requestId !== activeSearchRequestId) return false

  searchDiagnostics.value = null
  resetRejectedResults()
  errorDescription.value = t('resource.noResourceFound')
  streamTotalCount.value = items.length
  setStreamResults(items)
  return true
}

// 静默刷新使用普通请求，保留当前结果直到新数据完整返回，避免返回页面时露出搜索进度态。
async function requestSearchResults(params: SearchParams, requestToken?: string) {
  let result: { [key: string]: any }
  const isMediaSearch = /^[a-zA-Z]+:/.test(params.keyword)
  // 如果keyword的格式是 xxxx:xxxxx 且:前面的xxxx为字符，则按照媒体ID格式搜索
  if (isMediaSearch) {
    result = await api.get(`search/media/${params.keyword}`, {
      params: {
        mtype: params.type,
        area: params.area,
        title: params.title,
        year: params.year,
        season: params.season,
        sites: params.sites,
        ...(params.rule_groups ? { rule_groups: params.rule_groups } : {}),
        _ts: requestToken,
      },
    })
  } else {
    // 按标题模糊查询
    result = await api.get(`search/title`, {
      params: {
        keyword: params.keyword,
        sites: params.sites,
        ...(params.rule_groups ? { rule_groups: params.rule_groups } : {}),
        _ts: requestToken,
      },
    })
  }

  if (result && result.success) {
    return (result.data || []) as Context[]
  }

  throw new Error(result?.message || t('resource.noResourceFound'))
}

// 按流搜索
function searchByStream(params: SearchParams, requestToken?: string) {
  // 新搜索必须显式结束上一轮 Promise；EventSource.close() 本身不会触发 error。
  cancelActiveSearchStream?.()

  return new Promise<void>((resolve, reject) => {
    let settled = false
    let receivedDone = false
    const source = new EventSource(buildSearchStreamUrl(params, requestToken))
    searchEventSource = source

    const settleSearchStream = (callback: () => void) => {
      if (settled) return

      settled = true
      if (cancelActiveSearchStream === cancelThisSearch) {
        cancelActiveSearchStream = null
      }
      closeSearchEventSource(source)
      callback()
    }
    const cancelThisSearch = () => settleSearchStream(resolve)
    cancelActiveSearchStream = cancelThisSearch

    const resetIdleTimeout = () => {
      clearSearchStreamIdleTimer()
      searchStreamIdleTimer = setTimeout(() => {
        errorDescription.value = t('resource.searchStreamTimeout')
        settleSearchStream(() => reject(new Error(errorDescription.value)))
      }, searchStreamIdleTimeout)
    }

    resetIdleTimeout()

    source.onmessage = event => {
      if (source !== searchEventSource || settled) return

      try {
        resetIdleTimeout()
        const eventData = JSON.parse(event.data)
        handleSearchStreamMessage(eventData)

        if (eventData.type === 'error') {
          settleSearchStream(resolve)
          return
        }

        if (eventData.type === 'done') {
          // 收到 done 后给后端留出收尾时间，避免过早关闭连接中断搜索结果缓存写入
          receivedDone = true
          clearSearchStreamIdleTimer()
          searchStreamIdleTimer = setTimeout(() => {
            settleSearchStream(resolve)
          }, searchStreamDoneCloseDelay)
        }
      } catch (error) {
        settleSearchStream(() => reject(error))
      }
    }

    source.onerror = () => {
      if (source !== searchEventSource || settled) return

      if (receivedDone) {
        settleSearchStream(resolve)
        return
      }

      errorDescription.value = t('resource.searchStreamDisconnected')
      settleSearchStream(() => reject(new Error(errorDescription.value)))
    }
  })
}

// 设置视图类型
function changeViewType(newType: TorrentViewType) {
  if (viewType.value !== newType) {
    // 立即更新视图类型
    viewType.value = newType
    localStorage.setItem('MPTorrentsViewType', newType)

    // 切换视图时重新应用筛选
    applyFilter()
  }
}

// 获取搜索列表数据
async function fetchData(options: { force?: boolean; params?: SearchParams; silent?: boolean } = {}) {
  const requestId = ++activeSearchRequestId
  const currentSearchParams = { ...(options.params ?? activeSearchParams.value) }
  if (hasSearchKeyword(currentSearchParams)) {
    activeSearchParams.value = { ...currentSearchParams }
    rememberSearchParams(currentSearchParams)
  }
  const requestToken = options.force || Boolean(currentSearchParams.keyword) ? createSearchRequestToken() : undefined
  const hasCurrentResults = rawDataList.value.length > 0
  const silentRefresh = Boolean(options.silent && isRefreshed.value && hasCurrentResults)

  try {
    enableFilterAnimation.value = true
    if (!hasSearchKeyword(currentSearchParams)) {
      // 查询上次搜索结果，并同步可重放的搜索参数
      const results = await fetchLastSearchContext()
      if (requestId !== activeSearchRequestId) return
      setStreamResults((results || []) as Context[])
    } else if (silentRefresh) {
      // keep-alive 重新进入时后台刷新，旧结果继续显示，等新结果完整返回后一次性替换。
      let results: Context[]
      try {
        results = await requestSearchResults(currentSearchParams, requestToken)
      } catch (error) {
        if (requestId !== activeSearchRequestId) return
        errorDescription.value = error instanceof Error ? error.message : t('resource.noResourceFound')
        throw error
      }
      if (requestId !== activeSearchRequestId) return
      if (results.length === 0) {
        // 后台静默刷新只用于更新做种数等信息；站点限流或超时返回空列表时保留已有结果，
        // 避免用户离开再回来后结果被清空。显式「重新搜索」仍会按新结果替换。
        errorDescription.value = t('resource.noResourceFound')
        lastSearchSettledAt = Date.now()
        return
      }
      errorDescription.value = t('resource.noResourceFound')
      searchDiagnostics.value = null
      resetRejectedResults()
      streamTotalCount.value = results.length
      setStreamResults(results)
    } else {
      resetSearchResults()
      startLoadingProgress()
      try {
        await searchByStream(currentSearchParams, requestToken)
      } catch (error) {
        const streamErrorMessage = error instanceof Error ? error.message : t('resource.searchStreamDisconnected')
        console.warn('渐进式搜索连接失败，回退到普通搜索:', error)
        try {
          const applied = await searchByRequest(currentSearchParams, requestToken, requestId)
          if (!applied) return
        } catch (fallbackError) {
          if (requestId !== activeSearchRequestId) return
          errorDescription.value = streamErrorMessage
          throw fallbackError
        }
      }
      if (requestId !== activeSearchRequestId) return
      stopLoadingProgress()
      lastSearchSettledAt = Date.now()
      // 搜索完成后仅在当前页仍是 /resource 时移除地址栏参数，避免误抹除其他目标页 query
      if (route.path === '/resource' && Object.keys(route.query).length > 0) {
        await router.replace({ path: '/resource', query: {} })
      }
    }
    if (requestId !== activeSearchRequestId) return
    // 标记已刷新
    isRefreshed.value = true
    lastSearchSettledAt = Date.now()
  } catch (error) {
    if (requestId !== activeSearchRequestId) return
    console.error(error)
    if (!errorDescription.value) {
      errorDescription.value = error instanceof Error ? error.message : t('resource.noResourceFound')
    }
    closeSearchEventSource()
    stopLoadingProgress()
    isRefreshed.value = true
  }
}

// 重新搜索（使用相同参数重新触发搜索）
async function refreshSearch() {
  if (isRefreshing.value || progressActive.value) return
  isRefreshing.value = true
  try {
    const refreshParams = await resolveRefreshSearchParams()
    if (!refreshParams) {
      console.warn('未找到可用于重新搜索的搜索参数')
      return
    }
    await fetchData({ force: true, params: refreshParams })
  } catch (error) {
    console.error('重新搜索失败:', error)
  } finally {
    isRefreshing.value = false
  }
}

// 搜索结果页规则微调与快捷重搜（按需懒加载，不在首屏增加多余请求）
const ruleMenuOpen = ref(false)
const quickRuleGroupsLoading = ref(false)
const quickRuleGroupsLoaded = ref(false)
const quickRuleGroups = ref<FilterRuleGroup[]>([])

const researchBaseParams = computed<SearchParams | null>(() => {
  if (hasSearchKeyword(activeSearchParams.value)) {
    return activeSearchParams.value
  }
  if (lastSearchParams.value && hasSearchKeyword(lastSearchParams.value)) {
    return lastSearchParams.value
  }
  return null
})

const currentRuleSelection = computed(() => decodeSearchRuleGroupsParam(researchBaseParams.value?.rule_groups))

const currentRuleLabel = computed(() => {
  const { ruleMode, ruleGroups, customRules } = currentRuleSelection.value
  if (ruleMode === 'none') return t('resource.ruleStatusNone')
  if (ruleMode === 'custom') {
    const total = ruleGroups.length + customRules.length
    if (total === 1 && ruleGroups.length === 1) {
      return t('resource.ruleStatusCustomSingle', { name: ruleGroups[0] })
    }
    return t('resource.ruleStatusCustomCount', { count: total })
  }
  return t('resource.ruleStatusDefault')
})

const sortedQuickRuleGroups = computed(() => {
  const targetType = normalizeSearchMediaType(researchBaseParams.value?.type)
  if (!targetType) return quickRuleGroups.value
  return [...quickRuleGroups.value].sort((a, b) => {
    const rank = (group: FilterRuleGroup) => {
      const groupType = normalizeSearchMediaType(group.media_type)
      if (groupType === targetType) return 0
      if (!groupType) return 1
      return 2
    }
    return rank(a) - rank(b)
  })
})

function isQuickRuleGroupMismatched(group: FilterRuleGroup): boolean {
  const targetType = normalizeSearchMediaType(researchBaseParams.value?.type)
  if (!targetType || !group.media_type) return false
  return normalizeSearchMediaType(group.media_type) !== targetType
}

async function ensureQuickRuleGroupsLoaded() {
  if (quickRuleGroupsLoaded.value || quickRuleGroupsLoading.value) return
  quickRuleGroupsLoading.value = true
  try {
    const res = (await api.get('system/setting/public/UserFilterRuleGroups')) as {
      data?: { value?: FilterRuleGroup[] }
    }
    const list = res?.data?.value
    quickRuleGroups.value = Array.isArray(list) ? list.filter(item => Boolean(item?.name)) : []
    quickRuleGroupsLoaded.value = true
  } catch (error) {
    console.warn('加载搜索规则组失败:', error)
  } finally {
    quickRuleGroupsLoading.value = false
  }
}

watch(ruleMenuOpen, open => {
  if (open) {
    void ensureQuickRuleGroupsLoaded()
  }
})

async function researchWithRuleOverride(nextRuleGroups: string) {
  if (isRefreshing.value || progressActive.value) return
  ruleMenuOpen.value = false
  const baseParams = await resolveRefreshSearchParams()
  if (!baseParams) return
  isRefreshing.value = true
  try {
    await fetchData({
      force: true,
      params: {
        ...baseParams,
        rule_groups: nextRuleGroups,
      },
    })
  } catch (error) {
    console.error('切换规则重搜失败:', error)
  } finally {
    isRefreshing.value = false
  }
}

async function openResourceSearchSettingDialog() {
  ruleMenuOpen.value = false
  const baseParams = await resolveRefreshSearchParams()
  if (!baseParams) return
  let activeSites: Site[] = []
  let defaultSiteIds: number[] = []
  try {
    const [sitesRes, selectedRes] = await Promise.allSettled([
      api.get('site/'),
      api.get('system/setting/public/IndexerSites'),
    ])
    if (sitesRes.status === 'fulfilled' && Array.isArray(sitesRes.value)) {
      activeSites = (sitesRes.value as Site[]).filter(site => site.is_active)
    }
    if (selectedRes.status === 'fulfilled') {
      const val = (selectedRes.value as { data?: { value?: number[] } })?.data?.value
      defaultSiteIds = Array.isArray(val) ? val : []
    }
  } catch (error) {
    console.warn('加载站点设置失败:', error)
  }

  const parsedSites = baseParams.sites
    ? baseParams.sites
        .split(',')
        .map(id => Number(id.trim()))
        .filter(id => Number.isInteger(id))
    : defaultSiteIds

  activeSiteSettingDialogController?.close()
  activeSiteSettingDialogController = openSharedDialog(
    SearchSiteDialog,
    {
      sites: activeSites,
      selected: parsedSites,
      mediaType: baseParams.type,
      initialRuleGroupsParam: baseParams.rule_groups,
    },
    {
      close: () => {
        activeSiteSettingDialogController = null
      },
      search: (nextSites: number[], nextRuleGroups?: string) => {
        activeSiteSettingDialogController = null
        void fetchData({
          force: true,
          params: {
            ...baseParams,
            sites: nextSites.join(','),
            rule_groups: nextRuleGroups ?? '',
          },
        })
      },
    },
    { closeOn: ['close', 'search'] },
  )
}

// 计算当前显示的数据是否有数据
const hasData = computed(() => {
  if (progressActive.value) {
    return streamPreviewDataList.value.length > 0 || rawDataList.value.length > 0
  }

  if (viewType.value === 'row') {
    return filteredRowDataList.value.length > 0 || rawDataList.value.length > 0
  } else {
    return filteredCardDataList.value.length > 0 || rawDataList.value.length > 0
  }
})

watch(
  () => route.query,
  query => {
    if (route.path !== '/resource') return
    if (Object.keys(query).length === 0) return

    const nextSearchParams = createSearchParams(query)
    if (!hasSearchKeyword(nextSearchParams)) return

    activeSearchParams.value = nextSearchParams
    void fetchData()
  },
  { deep: true },
)

// 加载数据
onMounted(async () => {
  void fetchData()
})

useKeepAliveRefresh(async () => {
  if (route.path !== '/resource') return
  if (progressActive.value || isRefreshing.value) return
  if (hasLoadedEmptySearchResult()) return
  if (hasFreshSearchResults()) return

  const refreshParams = await resolveRefreshSearchParams()
  if (!refreshParams) return

  await fetchData({ force: true, params: refreshParams, silent: true })
})

function abortInFlightSearchAndTimers() {
  const hasActiveSearch = Boolean(
    progressActive.value || isRefreshing.value || searchEventSource || cancelActiveSearchStream,
  )
  if (hasActiveSearch) {
    activeSearchRequestId += 1
  }
  cancelActiveSearchStream?.()
  closeSearchEventSource()
  clearProgressResetTimer()
  clearStreamPreviewState()
  progressActive.value = false
  progressEnabled.value = false
  progressValue.value = 0
  isRefreshing.value = false
}

// KeepAlive 失活时关闭弹窗并中止在途搜索流与定时器，防止后台继续推流或误清目标路由 query。
onDeactivated(() => {
  ruleMenuOpen.value = false
  closeResourceSharedDialogs()
  abortInFlightSearchAndTimers()
})

// 卸载时先让所有在途请求失效，并结束 EventSource.close() 不会主动完成的搜索 Promise。
onUnmounted(() => {
  activeSearchRequestId += 1
  ruleMenuOpen.value = false
  closeResourceSharedDialogs()
  abortInFlightSearchAndTimers()
})
</script>

<template>
  <div>
    <!-- 搜索加载状态 -->
    <VFadeTransition>
      <div
        v-if="isSearchProgressVisible"
        class="search-loading-state mb-3"
        :class="{ 'is-empty-loading': isSearchLoading }"
      >
        <VCard elevation="0" class="search-progress-card">
          <div class="progress-header">
            <div class="progress-icon-wrap">
              <VProgressCircular
                color="primary"
                :indeterminate="searchProgressIndeterminate"
                :model-value="searchProgressPercent"
                :size="40"
                :width="3.5"
              >
                <VIcon icon="mdi-movie-search" color="primary" size="19" />
              </VProgressCircular>
            </div>
            <div class="progress-copy">
              <span class="progress-title">{{ progressText }}</span>
              <div v-if="hasSearchTags" class="progress-tags d-flex flex-wrap">
                <VChip
                  v-if="showKeywordSearchTag"
                  class="search-tag progress-tag"
                  color="primary"
                  size="small"
                  variant="tonal"
                >
                  {{ t('resource.keyword') }}: {{ keyword }}
                </VChip>
                <VChip v-if="title" class="search-tag progress-tag" color="primary" size="small" variant="tonal">
                  {{ t('resource.title') }}: {{ title }}
                </VChip>
                <VChip v-if="year" class="search-tag progress-tag" color="primary" size="small" variant="tonal">
                  {{ t('resource.year') }}: {{ year }}
                </VChip>
                <VChip v-if="season" class="search-tag progress-tag" color="primary" size="small" variant="tonal">
                  {{ t('resource.season') }}: {{ season }}
                </VChip>
              </div>
            </div>
            <div class="progress-percentage">{{ searchProgressLabel }}</div>
          </div>
          <div class="progress-bar-container">
            <VProgressLinear
              color="primary"
              height="5"
              rounded
              :indeterminate="searchProgressIndeterminate"
              :model-value="searchProgressPercent"
            />
          </div>
        </VCard>

        <div v-if="isSearchLoading && viewType === 'card'" class="search-skeleton-grid">
          <VCard v-for="item in 6" :key="`search-card-skeleton-${item}`" class="search-skeleton-card" elevation="0">
            <VSkeletonLoader type="image, article" />
          </VCard>
        </div>

        <VCard v-else-if="isSearchLoading" class="search-skeleton-list" elevation="0">
          <div v-for="item in 6" :key="`search-row-skeleton-${item}`" class="search-skeleton-row">
            <VSkeletonLoader type="list-item-avatar-two-line" />
          </div>
        </VCard>
      </div>
    </VFadeTransition>

    <!-- 结果抬头：保持和站点管理一致的页面标题结构，筛选控制交给下方工具条。 -->
    <div v-if="showResultHeader" class="resource-page-header d-flex justify-space-between align-center mb-3">
      <div class="resource-page-header__copy">
        <VPageContentTitle
          :title="t('resource.searchResults')"
          class="resource-page-header__title my-0"
          style="margin-block: 0"
        />
      </div>

      <div class="resource-page-header__actions d-flex flex-wrap align-center gap-2">
        <template v-if="isRefreshed">
          <template v-if="isBatchMode">
            <VBtn
              size="small"
              variant="tonal"
              color="secondary"
              rounded="lg"
              :prepend-icon="
                isAllTorrentsSelected ? 'mdi-checkbox-multiple-marked' : 'mdi-checkbox-multiple-marked-outline'
              "
              :aria-label="isAllTorrentsSelected ? t('resource.clearSelection') : t('resource.selectAll')"
              @click="toggleSelectAllTorrents"
            >
              {{ isAllTorrentsSelected ? t('resource.clearSelection') : t('resource.selectAll') }}
            </VBtn>
            <VBtn
              size="small"
              variant="flat"
              color="primary"
              rounded="lg"
              prepend-icon="mdi-download"
              :disabled="selectedTorrents.length === 0"
              :aria-label="t('resource.batchDownloadCount', { count: selectedTorrents.length })"
              @click="openBatchDownloadDialog"
            >
              {{ t('resource.batchDownloadCount', { count: selectedTorrents.length }) }}
            </VBtn>
            <VBtn
              size="small"
              variant="text"
              rounded="lg"
              prepend-icon="mdi-close"
              :aria-label="t('resource.exitBatchMode')"
              @click="resetBatchSelection"
            >
              {{ t('resource.exitBatchMode') }}
            </VBtn>
          </template>
          <template v-else>
            <!-- 过滤规则微调与快捷重搜菜单 -->
            <VMenu
              v-if="researchBaseParams"
              v-model="ruleMenuOpen"
              location="bottom end"
              :close-on-content-click="false"
            >
              <template #activator="{ props: menuProps }">
                <VBtn
                  v-bind="menuProps"
                  size="small"
                  variant="tonal"
                  :color="
                    currentRuleSelection.ruleMode === 'none'
                      ? 'warning'
                      : currentRuleSelection.ruleMode === 'custom'
                        ? 'primary'
                        : 'secondary'
                  "
                  rounded="lg"
                  prepend-icon="mdi-filter-variant"
                  append-icon="mdi-chevron-down"
                  :disabled="isRefreshing || progressActive"
                >
                  {{ currentRuleLabel }}
                </VBtn>
              </template>
              <VList density="compact" min-width="220" max-height="360" class="resource-rule-menu">
                <VListItem
                  prepend-icon="mdi-shield-check-outline"
                  :active="currentRuleSelection.ruleMode === 'default'"
                  @click="researchWithRuleOverride('')"
                >
                  <VListItemTitle>{{ t('resource.researchWithDefault') }}</VListItemTitle>
                </VListItem>
                <VListItem
                  prepend-icon="mdi-filter-off-outline"
                  :active="currentRuleSelection.ruleMode === 'none'"
                  @click="researchWithRuleOverride(SEARCH_RULE_NONE_TOKEN)"
                >
                  <VListItemTitle>{{ t('resource.researchWithoutFilter') }}</VListItemTitle>
                </VListItem>
                <VDivider class="my-1" />
                <VListSubheader class="text-caption">
                  {{ t('resource.quickSwitchRuleGroup') }}
                </VListSubheader>
                <VListItem v-if="quickRuleGroupsLoading" disabled>
                  <VListItemTitle class="text-caption text-medium-emphasis">
                    {{ t('resource.loadingRuleGroups') }}
                  </VListItemTitle>
                </VListItem>
                <template v-else-if="sortedQuickRuleGroups.length > 0">
                  <VListItem
                    v-for="group in sortedQuickRuleGroups"
                    :key="group.name"
                    :active="
                      currentRuleSelection.ruleMode === 'custom' &&
                      currentRuleSelection.ruleGroups.length === 1 &&
                      currentRuleSelection.customRules.length === 0 &&
                      currentRuleSelection.ruleGroups[0] === group.name
                    "
                    :class="{ 'resource-rule-menu__item--muted': isQuickRuleGroupMismatched(group) }"
                    @click="researchWithRuleOverride(group.name)"
                  >
                    <VListItemTitle class="d-flex align-center justify-space-between gap-2">
                      <span class="text-truncate">{{ group.name }}</span>
                      <span v-if="group.media_type" class="text-caption text-medium-emphasis">
                        {{ group.media_type }}
                      </span>
                    </VListItemTitle>
                  </VListItem>
                </template>
                <VListItem v-else disabled>
                  <VListItemTitle class="text-caption text-medium-emphasis">
                    {{ t('resource.noRuleGroupsAvailable') }}
                  </VListItemTitle>
                </VListItem>
                <VDivider class="my-1" />
                <VListItem prepend-icon="mdi-tune-variant" @click="openResourceSearchSettingDialog">
                  <VListItemTitle>{{ t('resource.customizeSitesAndRules') }}</VListItemTitle>
                </VListItem>
              </VList>
            </VMenu>
            <VBtn
              v-if="visibleTorrentItems.length > 0"
              size="small"
              variant="tonal"
              color="secondary"
              rounded="lg"
              prepend-icon="mdi-checkbox-multiple-marked-outline"
              :aria-label="t('resource.batchSelect')"
              @click="toggleBatchMode"
            >
              {{ t('resource.batchSelect') }}
            </VBtn>
            <VBtn
              size="small"
              variant="tonal"
              color="secondary"
              rounded="lg"
              :prepend-icon="viewToggleIcon"
              :aria-label="t('resource.switchingView')"
              @click="toggleViewType"
            >
              {{ t('resource.switchingView') }}
            </VBtn>
          </template>
        </template>

        <!-- 重新搜索按钮 -->
        <IconBtn
          size="small"
          variant="text"
          class="resource-refresh-btn"
          :loading="isRefreshing"
          :disabled="isRefreshing || progressActive"
          @click="refreshSearch"
        >
          <VIcon icon="mdi-refresh" size="18" />
          <VTooltip activator="parent" location="top">
            {{ t('resource.refreshSearch') }}
          </VTooltip>
        </IconBtn>
      </div>
    </div>

    <SearchDiagnosticsPanel
      v-if="isRefreshed && !progressActive && searchDiagnostics"
      :diagnostics="searchDiagnostics"
      :rejected-count="rejectedItems.length"
      :show-rejected="showRejected"
      @toggle-rejected="showRejected = !showRejected"
    />

    <!-- 搜索结果 -->
    <div v-if="isRefreshed && hasData" class="search-results-container">
      <!-- 筛选栏 -->
      <TorrentFilterBar
        v-if="!progressActive"
        :filter-form="torrentFilter.filterForm"
        :filter-options="torrentFilter.filterOptions"
        :sort-field="torrentFilter.sortField.value"
        :sort-type="torrentFilter.sortType.value"
        :total-filtered-count="displayResourceCount"
        :filter-titles="torrentFilter.filterTitles"
        :sort-titles="torrentFilter.sortTitles"
        :enable-animation="enableFilterAnimation"
        @update:sort-field="val => (torrentFilter.sortField.value = val)"
        @update:sort-type="val => (torrentFilter.sortType.value = val)"
        @update:filter-form="handleFilterFormUpdate"
        @select-all="handleSelectAll"
        @clear-filter="handleClearFilter"
        @clear-all-filters="handleClearAllFilters"
        @remove-filter="handleRemoveFilter"
      />

      <!-- 视图切换区域 -->
      <VFadeTransition mode="out-in">
        <!-- 卡片视图模式 -->
        <div v-if="viewType === 'card'" key="card">
          <div
            v-if="progressActive && streamPreviewDataList.length > 0"
            class="grid gap-4 grid-torrent-card items-start"
          >
            <TorrentCard
              v-for="(item, index) in streamPreviewDataList"
              :key="getTorrentItemKey(item, index)"
              :torrent="item"
              class="stream-result-item"
            />
          </div>
          <ProgressiveCardGrid
            v-else-if="filteredCardDataList.length > 0"
            :items="filteredCardDataList"
            :get-item-key="getTorrentItemKey"
            :min-item-width="300"
            :estimated-item-height="400"
          >
            <template #default="{ item }">
              <TorrentCard
                :torrent="item"
                :more="item.more"
                :batch-mode="isBatchMode"
                :selected="selectedTorrentSet.has(getTorrentItemKey(item))"
                @select="toggleTorrentSelection(item)"
              />
            </template>
          </ProgressiveCardGrid>
          <!-- 无结果时显示 -->
          <NoDataFound
            v-if="!progressActive && filteredCardDataList.length === 0"
            icon="mdi-file-search-outline"
            :error-title="t('common.noData')"
            :error-description="t('torrent.noResults')"
          />
        </div>

        <!-- 列表视图模式 -->
        <div v-else-if="viewType === 'row'" key="row">
          <VCard class="resource-list-container">
            <!-- 无结果时显示 -->
            <NoDataFound
              v-if="!progressActive && filteredRowDataList.length === 0"
              icon="mdi-file-search-outline"
              :error-title="t('common.noData')"
              :error-description="t('torrent.noResults')"
            />
            <div v-else-if="progressActive && streamPreviewDataList.length > 0" class="resource-list overflow-visible">
              <div
                v-for="(item, index) in streamPreviewDataList"
                :key="getTorrentItemKey(item, index)"
                class="stream-result-item"
              >
                <TorrentItem :torrent="item" />
              </div>
            </div>
            <div v-else-if="filteredRowDataList.length > 0" class="resource-list">
              <ProgressiveCardGrid
                :items="filteredRowDataList"
                :columns="1"
                :gap="10"
                :estimated-item-height="240"
                :overscan-rows="6"
                :get-item-key="getTorrentItemKey"
              >
                <template #default="{ item }">
                  <TorrentItem
                    :torrent="item"
                    :batch-mode="isBatchMode"
                    :selected="selectedTorrentSet.has(getTorrentItemKey(item))"
                    @select="toggleTorrentSelection(item)"
                  />
                </template>
              </ProgressiveCardGrid>
            </div>
          </VCard>
        </div>
      </VFadeTransition>
    </div>

    <!-- 无数据显示（主动展开已过滤资源列表时收起空状态占位，将首屏直接留给被过滤卡片） -->
    <div
      v-else-if="isRefreshed && !progressActive && !(showRejected && rejectedItems.length)"
      class="resource-empty-state d-flex flex-column align-center justify-center py-6"
    >
      <NoDataFound :errorTitle="displayErrorTitle" :errorDescription="displayErrorDescription" />
      <div class="d-flex flex-wrap align-center justify-center gap-2">
        <VBtn
          v-if="researchBaseParams && currentRuleSelection.ruleMode !== 'none'"
          rounded="lg"
          size="small"
          color="primary"
          variant="flat"
          prepend-icon="mdi-filter-off-outline"
          :loading="isRefreshing"
          @click="researchWithRuleOverride(SEARCH_RULE_NONE_TOKEN)"
        >
          {{ t('resource.researchWithoutFilter') }}
        </VBtn>
        <VBtn
          rounded="lg"
          size="small"
          :color="researchBaseParams && currentRuleSelection.ruleMode !== 'none' ? 'secondary' : 'primary'"
          :variant="researchBaseParams && currentRuleSelection.ruleMode !== 'none' ? 'tonal' : 'flat'"
          prepend-icon="mdi-home-outline"
          to="/"
        >
          {{ t('resource.backToHome') }}
        </VBtn>
      </div>
    </div>

    <!-- 初始加载状态 -->
    <LoadingBanner v-else-if="!isRefreshed && !isSearchLoading" />

    <!-- 已过滤资源 -->
    <section
      v-if="showRejected && rejectedItems.length"
      class="mp-well rejected-results my-6"
      :aria-label="t('resource.diagnostics.rejectedTitle')"
    >
      <div class="rejected-results__header d-flex align-center gap-2 mb-3">
        <VIcon icon="mdi-filter-remove-outline" size="18" />
        <h2 class="rejected-results__title my-0">{{ t('resource.diagnostics.rejectedTitle') }}</h2>
        <span class="rejected-results__count">
          {{ t('resource.diagnostics.rejectedCount', { count: rejectedItems.length }) }}
        </span>
      </div>
      <div v-if="viewType === 'row'" class="resource-list resource-list--rejected">
        <RejectedTorrentCard
          v-for="(item, index) in visibleRejectedItems"
          :key="`${getTorrentItemKey(item.context, index)}-rejected-${index}`"
          :item="item"
          mode="row"
        />
      </div>
      <div v-else class="grid grid-rejected-torrent-card items-stretch">
        <RejectedTorrentCard
          v-for="(item, index) in visibleRejectedItems"
          :key="`${getTorrentItemKey(item.context, index)}-rejected-${index}`"
          :item="item"
          mode="card"
        />
      </div>
      <div v-if="remainingRejectedCount > 0" class="d-flex justify-center mt-3">
        <VBtn size="small" variant="tonal" color="secondary" rounded="lg" @click="loadMoreRejectedItems">
          {{ t('message.loadMore') }} ({{ remainingRejectedCount }})
        </VBtn>
      </div>
    </section>

    <!-- 滚动到顶部按钮 -->
    <Teleport to="body" v-if="route.path === '/resource'">
      <VScrollToTopBtn :offset-fab="false" />
    </Teleport>
  </div>
</template>

<style scoped>
.search-loading-state {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.search-loading-state.is-empty-loading {
  min-block-size: 50vh;
}

.search-progress-card {
  padding: 14px 16px;
  border: 1px solid var(--mp-border-card);
  border-radius: 12px;
  background: rgb(var(--v-theme-surface));
  inline-size: 100%;
}

.progress-header {
  display: flex;
  align-items: center;
  gap: 12px;
}

.progress-icon-wrap {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
}

.progress-copy {
  flex: 1 1 auto;
  min-inline-size: 0;
}

.progress-title {
  display: block;
  overflow: hidden;
  color: rgb(var(--v-theme-on-surface));
  font-size: 14.5px;
  font-weight: 600;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.progress-tags {
  gap: 5px;
  margin-block-start: 6px;
}

.progress-tag {
  border-radius: 6px !important;
  block-size: 22px !important;
  max-inline-size: 100%;
}

.progress-bar-container {
  display: flex;
  align-items: center;
  margin-block-start: 11px;
}

.progress-percentage {
  flex: 0 0 auto;
  color: rgb(var(--v-theme-primary));
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  min-inline-size: 40px;
  text-align: end;
}

.search-skeleton-grid {
  display: grid;
  gap: 16px;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 240px), 1fr));
}

.search-skeleton-card,
.search-skeleton-list {
  overflow: hidden;
  border: 1px solid var(--mp-border-card);
  border-radius: 10px;
  background: rgb(var(--v-theme-surface));
}

.search-skeleton-row + .search-skeleton-row {
  border-block-start: 1px solid rgba(var(--v-theme-on-surface), 0.08);
}

.stream-result-item {
  animation: stream-result-in 0.28s ease-out both;
}

@keyframes stream-result-in {
  from {
    opacity: 0;
    transform: translateY(8px);
  }

  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.resource-page-header {
  gap: 12px;
  min-block-size: 32px;
}

.resource-page-header__copy {
  flex: 1 1 auto;
  min-inline-size: 0;
}

.resource-page-header__title,
.resource-page-header__title :deep(*) {
  font-size: 20px !important;
  font-weight: 600 !important;
  letter-spacing: -0.01em;
  line-height: 1.35 !important;
  max-inline-size: 100%;
}

.resource-page-header__actions {
  flex: 0 0 auto;
  align-self: center;
}

.resource-refresh-btn {
  border-radius: 7px !important;
  block-size: 28px !important;
  inline-size: 28px !important;
  min-inline-size: 28px !important;
}

.resource-rule-menu__item--muted {
  opacity: 0.56;
}

.search-tag {
  max-inline-size: min(100%, 220px);
  font-size: 12px;
}

.search-results-container {
  position: relative;
}

.rejected-results {
  padding: 12px 14px;
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
}

.rejected-results__header {
  color: rgba(var(--v-theme-on-surface), 0.78);
}

.rejected-results__title {
  font-size: 13px;
  font-weight: 600;
  line-height: 1.35;
}

.rejected-results__count {
  display: inline-flex;
  align-items: center;
  block-size: 19px;
  padding-inline: 6px;
  border-radius: 5px;
  background: rgba(var(--v-theme-on-surface), 0.07);
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.grid-rejected-torrent-card {
  gap: 10px;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 250px), 1fr));
}

/* 卡片网格布局 */
.grid-torrent-card {
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr));
}

/* 列表视图样式 */
.resource-list-container {
  padding: 0;
  border: none !important;
  background: transparent !important;
  box-shadow: none !important;
}

.resource-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

@media (width <= 600px) {
  .resource-page-header {
    flex-wrap: wrap;
    gap: 8px;
    margin-block-end: 10px !important;
  }

  .resource-page-header__title,
  .resource-page-header__title :deep(*) {
    font-size: 16px !important;
    line-height: 1.3 !important;
  }

  .resource-page-header__actions {
    gap: 6px;
    max-inline-size: 100%;
  }

  .resource-page-header__actions :deep(.v-btn:not(.resource-refresh-btn)) {
    border-radius: 7px !important;
    font-size: 12px !important;
    padding-inline: 9px !important;
  }

  .resource-refresh-btn {
    background: var(--mp-tile-bg);
  }

  :deep(.search-diagnostics) {
    border-radius: 10px;
    margin-block: 8px 10px !important;
  }

  :deep(.search-diagnostics__header) {
    flex-wrap: wrap;
    gap: 6px;
    padding: 8px 10px;
  }

  .search-loading-state {
    gap: 12px;
  }

  .search-progress-card {
    border-radius: 10px;
    padding: 11px 12px;
  }

  .progress-header {
    align-items: flex-start;
    gap: 10px;
  }

  .progress-icon-wrap {
    padding-block-start: 2px;
  }

  .progress-title {
    font-size: 13.5px;
    overflow-wrap: anywhere;
    white-space: normal;
    word-break: normal;
  }

  .progress-percentage {
    font-size: 12.5px;
    min-inline-size: 36px;
  }

  .progress-tags {
    flex-wrap: nowrap;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .progress-tags::-webkit-scrollbar {
    display: none;
  }

  .search-tag {
    flex: 0 0 auto;
  }

  .search-skeleton-grid {
    gap: 10px;
    grid-template-columns: 1fr;
  }

  .rejected-results {
    margin-block: 14px !important;
    padding: 10px 12px;
  }

  .rejected-results__header {
    flex-wrap: wrap;
    gap: 6px;
  }

  .grid-rejected-torrent-card {
    gap: 8px;
  }

  .resource-empty-state {
    padding-block: 16px 24px !important;
  }
}
</style>
