<script setup lang="ts">
import { debounce } from 'lodash-es'
import { useNow } from '@vueuse/core'
import { useToast } from 'vue-toastification'
import api from '@/api'
import type { StorageConf, TransferHistory } from '@/api/types'
import ReorganizeDialog from '@/components/dialog/ReorganizeDialog.vue'
import TransferQueueDialog from '@/components/dialog/TransferQueueDialog.vue'
import ProgressDialog from '@/components/dialog/ProgressDialog.vue'
import { useRoute, useRouter } from 'vue-router'
import { useDisplay } from 'vuetify'
import { formatFileSize } from '@/@core/utils/formatters'
import { copyToClipboard } from '@/@core/utils/navigator'
import { useI18n } from '@/composables/useChineseText'
import { useConfirm } from '@/composables/useConfirm'
import ProgressiveCardGrid from '@/components/misc/ProgressiveCardGrid.vue'
import { useAvailableHeight } from '@/composables/useAvailableHeight'
import { useGlobalSettingsStore } from '@/stores'
import { openSharedDialog } from '@/composables/useSharedDialog'
import { useRangeSelection } from '@/composables/useRangeSelection'
import type { PropType } from 'vue'
import { getDisplayImageUrl } from '@/utils/imageUtils'
import { bindOverflowTooltipActivator } from '@/utils/overflowTooltip'
import noImage from '@images/no-image.jpeg'

const TransferHistoryDeleteDialog = defineAsyncComponent(
  () => import('@/components/dialog/TransferHistoryDeleteDialog.vue'),
)

// i18n
const { t } = useI18n()

// 全局设置
const globalSettingsStore = useGlobalSettingsStore()

// APP
const display = useDisplay()
const isDesktop = computed(() => display.mdAndUp.value)
const isCompactDesktop = computed(() => isDesktop.value && display.width.value < 1440)
const isMobile = computed(() => display.smAndDown.value)

// 计算列表可用高度
const { availableHeight } = useAvailableHeight(135, 300)
const desktopHistoryCardRef = ref<{ $el?: HTMLElement } | HTMLElement | null>(null)
let displayedDesktopQueryKey: string | undefined
let historyViewActive = true

// 提示框
const $toast = useToast()

// 确认框
const createConfirm = useConfirm()

// 路由
const route = useRoute()
const router = useRouter()
const ownedRoutePath = route.path
let syncingRouteQuery = false
let fetchDataRequestSeed = 0
let mobileFetchDataRequestSeed = 0

// 组合式输入法状态
const isComposing = ref(false)

// 当前操作记录
const currentHistory = ref<TransferHistory>()

let progressDialogController: ReturnType<typeof openSharedDialog> | null = null
let deleteDialogController: ReturnType<typeof openSharedDialog> | null = null

// 重新整理IDS
const redoIds = ref<number[]>([])
const redoTargetStorage = ref<string>()

// 已选中的数据
const selected = ref<TransferHistory[]>([])

// 移动端批量选择模式
const mobileBatchMode = ref(false)

// 从季集字符串中提取可排序的数字。
const getNum = (s?: string) => (s ? parseInt(s.replace(/[^0-9]/g, ''), 10) || 0 : 0)

// 按媒体类型、标题和剧集序号排序历史记录。
function sortByTitle(a: TransferHistory, b: TransferHistory) {
  if (a.type !== b.type) {
    return (a.type ?? '').localeCompare(b.type ?? '')
  }
  if (a.title !== b.title) {
    return (a.title ?? '').toLocaleLowerCase().localeCompare((b.title ?? '').toLocaleLowerCase())
  }
  if (a.type === '电视剧') {
    if (a.seasons !== b.seasons) {
      return getNum(a.seasons) - getNum(b.seasons)
    }
    if (a.episodes !== b.episodes) {
      return getNum(a.episodes) - getNum(b.episodes)
    }
  }
  return 0
}

// 按源文件体积排序历史记录。
function sortBySourceSize(a: TransferHistory, b: TransferHistory) {
  return (a.src_fileitem?.size ?? 0) - (b.src_fileitem?.size ?? 0)
}

// 桌面端默认紧凑表头：右侧合并为「状态 / 大小」单列，始终优先保障标题与路径展示空间
const headers = [
  {
    title: t('transferHistory.titleColumn'),
    key: 'title',
    sortable: true,
    sortRaw: sortByTitle,
    headerProps: { class: 'history-title-th' },
    cellProps: { class: 'history-title-td' },
  },
  {
    title: t('transferHistory.pathColumn'),
    key: 'src',
    sortable: true,
    cellProps: { class: 'history-path-td' },
  },
  {
    title: `${t('transferHistory.statusColumn')} / ${t('transferHistory.sizeColumn')}`,
    key: 'size',
    sortable: true,
    sortRaw: sortBySourceSize,
    cellProps: { class: 'history-compact-meta-td' },
  },
  {
    title: '',
    key: 'actions',
    sortable: false,
  },
]

// 桌面端默认紧凑分组表头
const groupHeaders = [
  {
    title: t('transferHistory.seasonEpisode'),
    key: 'title',
    sortable: true,
    sortRaw: sortByTitle,
    headerProps: { class: 'history-title-th history-title-th--grouped' },
    cellProps: { class: 'history-title-td history-title-td--grouped' },
  },
  {
    title: t('transferHistory.pathColumn'),
    key: 'src',
    sortable: true,
    cellProps: { class: 'history-path-td' },
  },
  {
    title: `${t('transferHistory.statusColumn')} / ${t('transferHistory.sizeColumn')}`,
    key: 'size',
    sortable: true,
    sortRaw: sortBySourceSize,
    cellProps: { class: 'history-compact-meta-td' },
  },
  {
    title: '',
    key: 'actions',
    sortable: false,
  },
]

const pageRange = [
  { title: '25', value: 25 },
  { title: '50', value: 50 },
  { title: '100', value: 100 },
  { title: '500', value: 500 },
  { title: '1000', value: 1000 },
]

const pageRangeValues = pageRange.map(item => item.value)

// 数据列表
const dataList = ref<TransferHistory[]>([])

// 移动端历史记录列表，独立于桌面分页表格。
const mobileDataList = ref<TransferHistory[]>([])

// 移动端每次触底加载的记录数。
const mobilePageSize = 25

// 移动端触底加载页码。
const mobileCurrentPage = ref(1)

// 移动端是否还有下一页。
const mobileHasMore = ref(true)

// 移动端无限滚动组件重置键。
const mobileInfiniteKey = ref(0)

// 移动端加载状态。
const mobileLoading = ref(false)

// 移动端已展开完整路径的记录 ID。
const mobileExpandedPathIds = ref<number[]>([])

// 搜索
const search = ref(getRouteQueryString(route.query.search))

// 写入搜索值时统一把空字符串归一为 null，避免 VCombobox 把空字符串当作已有值。
function setSearchValue(value: unknown) {
  search.value = typeof value === 'string' && value !== '' ? value : null
}

// 空态一键清除搜索条件并立即刷新，避免等待 1 秒防抖。
async function clearDesktopSearch() {
  setSearchValue('')
  await nextTick()
  debouncedReloadSearchPage.cancel()
  await reloadPage(true)
}

// 搜索提示词列表
const searchHintList = ref<string[]>([])

// 加载状态
const loading = ref(false)

// 清空记录中状态
const clearing = ref(false)

// 总条数
const totalItems = ref(0)

// 是否要分组
const group = ref<boolean>(route.query.grouped === 'true')

// 根据分组状态选择桌面端紧凑表头
const activeHeaders = computed(() => (group.value ? groupHeaders : headers))

// 分组条件
const groupBy = ref<any>([
  {
    key: 'title',
  },
])

// 每页条数
const itemsPerPage = ref<number>(ensurePageSize(route.query.itemsPerPage, 50))

// 当前页码
const currentPage = ref<number>(Math.max(1, ensureNumber(route.query.currentPage, 1)))

// 进度条
const progressText = ref(t('transferHistory.progress.pleaseWait'))

// 进度值
const progressValue = ref(0)

// 是否已刷新
const isRefreshed = ref(false)

// 是否已完成首次激活
const hasActivatedOnce = ref(false)

// 确认框标题
const confirmTitle = ref('')

// 所有存储
const storages = ref<StorageConf[]>([])

// 查询存储
async function loadStorages() {
  try {
    const result: { [key: string]: any } = await api.get('system/setting/public/Storages')

    storages.value = result.data?.value ?? []
  } catch (error) {
    console.log(error)
  }
}

// 打开共享进度弹窗，长任务完成后统一关闭。
function openProgressDialog(text = progressText.value, value = progressValue.value) {
  progressDialogController?.close()
  progressDialogController = openSharedDialog(ProgressDialog, { text, value }, {}, { closeOn: false })
}

// 关闭共享进度弹窗。
function closeProgressDialog() {
  progressDialogController?.close()
  progressDialogController = null
}

// 打开整理队列进度弹窗。
function openTransferQueueDialog() {
  openSharedDialog(TransferQueueDialog, {}, {}, { closeOn: ['close'] })
}

// 打开共享删除确认弹窗。
function openDeleteConfirmDialog() {
  deleteDialogController?.close()
  deleteDialogController = openSharedDialog(
    TransferHistoryDeleteDialog,
    {
      title: confirmTitle.value,
    },
    {
      close: () => {
        deleteDialogController = null
      },
      delete: deleteConfirmHandler,
      'update:modelValue': (value: boolean) => {
        if (!value) deleteDialogController = null
      },
    },
    { closeOn: ['close', 'delete', 'update:modelValue'] },
  )
}

// 关闭共享删除确认弹窗。
function closeDeleteConfirmDialog() {
  deleteDialogController?.close()
  deleteDialogController = null
}

// 打开重新整理弹窗，完成后刷新历史列表。
function openRedoDialog() {
  openSharedDialog(
    ReorganizeDialog,
    {
      logids: redoIds.value,
      target_storage: redoTargetStorage.value,
    },
    {
      done: transferDone,
    },
    { closeOn: ['close', 'done'] },
  )
}

// 存储字典
const storageDict = computed(() => {
  return storages.value.reduce(
    (dict, item) => {
      dict[item.type] = item.name
      return dict
    },
    {} as Record<string, string>,
  )
})

// 转移方式字典
const TransferDict: { [key: string]: string } = {
  copy: t('transferHistory.transferMode.copy'),
  move: t('transferHistory.transferMode.move'),
  link: t('transferHistory.transferMode.link'),
  softlink: t('transferHistory.transferMode.softlink'),
  rclone_copy: t('transferHistory.transferMode.rclone_copy'),
  rclone_move: t('transferHistory.transferMode.rclone_move'),
}

// 分页提示
const pageTip = computed(() => {
  if (totalItems.value <= 0) {
    return {
      begin: 0,
      end: 0,
      total: 0,
    }
  }
  const begin = itemsPerPage.value * (currentPage.value - 1) + 1
  const end = Math.min(itemsPerPage.value * currentPage.value, totalItems.value)
  return {
    begin,
    end,
    total: totalItems.value,
  }
})

// 桌面端当前无记录时隐藏空表头并让空态/加载区完整居中铺满画布
const isDesktopTableEmpty = computed(() => dataList.value.length === 0)

// 仅在存在记录时展示底部分页栏，避免空列表下多出一栏无效的「0 / 0」分页框
const showDesktopFooter = computed(() => totalItems.value > 0 || dataList.value.length > 0)

// 底部分页栏隐藏时将 51px 高度归还表格，保持外层卡片总高度与有数据态恒定一致
const desktopTableHeight = computed(() => availableHeight.value + (showDesktopFooter.value ? 0 : 51))

// 分页总数
const totalPage = computed(() => {
  const total = Math.ceil(totalItems.value / itemsPerPage.value)
  return Math.max(1, total)
})

// 延迟同步分页参数到地址栏，避免快速翻页时连续触发请求。
const debouncedReloadPage = debounce(() => {
  void reloadPage()
}, 1000)

// 延迟同步搜索参数到地址栏，输入完成后再重置页码并刷新。
const debouncedReloadSearchPage = debounce(() => {
  console.log('search: ' + (search.value ?? ''))
  void reloadPage(true)
}, 1000)

// 延迟同步移动端搜索参数，路由监听会按新查询重置无限列表。
const debouncedReloadMobileSearchPage = debounce(() => {
  void reloadMobileSearchPage()
}, 600)

// 切换页签
watch([() => currentPage.value, () => itemsPerPage.value], () => {
  if (syncingRouteQuery || !isDesktop.value) return

  debouncedReloadPage()
})

// 搜索监听
watch([() => search.value, () => isComposing.value], () => {
  if (syncingRouteQuery || isComposing.value) return

  if (isMobile.value) {
    debouncedReloadMobileSearchPage()
    return
  }

  debouncedReloadSearchPage()
})

// 分组模式变化时同步到地址栏，方便返回页面时恢复用户选择。
watch(
  () => group.value,
  () => {
    if (syncingRouteQuery || !isDesktop.value) return

    void reloadPage()
  },
)

// 路由参数变化时同步页面状态并重新请求列表数据。
watch(
  () => route.query,
  () => {
    if (!historyViewActive || route.path !== ownedRoutePath) return
    if (isDesktop.value) {
      void refreshDataFromRouteQuery()
    } else {
      syncMobileSearchFromRouteQuery()
      resetMobileHistory()
    }
  },
  { deep: true },
)

// 响应桌面与移动端断点切换，进入对应布局后刷新对应数据源。
watch(isDesktop, desktop => {
  if (!historyViewActive) return
  selected.value = []
  if (desktop) {
    void refreshDataFromRouteQuery()
  } else {
    resetMobileHistory()
  }
})

// 获取历史记录数据，keep-alive 重新进入时可静默刷新，避免表格出现重新加载感。
async function fetchData(page = currentPage.value, count = itemsPerPage.value, options: { silent?: boolean } = {}) {
  if (!historyViewActive) return
  const requestSeed = ++fetchDataRequestSeed
  const queryKey = JSON.stringify([page, count, search.value ?? ''])
  const shouldShowLoading = !options.silent
  if (shouldShowLoading) {
    loading.value = true
  }

  try {
    const result: { [key: string]: any } = await api.get('history/transfer', {
      params: {
        page,
        count,
        title: search.value ?? '',
      },
    })
    if (requestSeed !== fetchDataRequestSeed) return

    const list: TransferHistory[] = Array.isArray(result.data?.list) ? result.data.list : []
    const isQueryChanged = displayedDesktopQueryKey !== undefined && displayedDesktopQueryKey !== queryKey

    isRefreshed.value = true
    dataList.value = list
    totalItems.value = ensureNumber(result.data?.total, 0)
    updateSearchHintList(list)

    if (isDesktop.value) {
      if (isQueryChanged) {
        selected.value = []
      } else if (selected.value.length > 0) {
        const validItems = new Map(list.map(item => [item.id, item]))
        selected.value = selected.value
          .map(item => validItems.get(item.id))
          .filter((item): item is TransferHistory => Boolean(item))
      }
    }

    // 等新数据和虚拟列表更新后再归零；同页刷新及 KeepAlive 返回保留阅读位置。
    await nextTick()
    if (historyViewActive && isDesktop.value && requestSeed === fetchDataRequestSeed) {
      if (displayedDesktopQueryKey !== queryKey) resetDesktopHistoryScroll()
      displayedDesktopQueryKey = queryKey
    }

    return {
      list,
      total: totalItems.value,
    }
  } catch (error) {
    console.error(error)
  } finally {
    // 静默刷新可能会接管前一个可见请求，也需要负责清掉遗留的表格加载态。
    if (requestSeed === fetchDataRequestSeed && (shouldShowLoading || loading.value)) {
      loading.value = false
    }
  }
}

/** 重置虚拟表格自身的滚动位置，让新一页或新查询从首条记录开始显示。 */
function resetDesktopHistoryScroll() {
  const rootEl =
    desktopHistoryCardRef.value instanceof HTMLElement ? desktopHistoryCardRef.value : desktopHistoryCardRef.value?.$el
  const viewport = rootEl?.querySelector<HTMLElement>('.v-table__wrapper')
  if (viewport) viewport.scrollTop = 0
}

// 更新搜索建议，移动端追加加载时会合并已加载记录的标题。
function updateSearchHintList(list: TransferHistory[]) {
  searchHintList.value = ['失败', '成功', ...new Set(list.map((item: TransferHistory) => item.title || ''))].filter(
    (title): title is string => title !== '',
  )
}

interface MobileHistoryResetOptions {
  /** 是否保持批量模式，通常用于失败项重试。 */
  preserveBatchMode?: boolean
  /** 重置分页时仍需保持选中的记录。 */
  selectedItems?: TransferHistory[]
}

// 重置移动端无限列表，让 VInfiniteScroll 从第一页重新触发加载。
function resetMobileHistory(options: MobileHistoryResetOptions = {}) {
  mobileFetchDataRequestSeed++
  mobileDataList.value = []
  mobileCurrentPage.value = 1
  mobileHasMore.value = true
  mobileLoading.value = false
  isRefreshed.value = false
  totalItems.value = 0
  mobileExpandedPathIds.value = []
  selected.value = options.selectedItems ?? []
  mobileBatchMode.value = Boolean(options.preserveBatchMode && selected.value.length > 0)
  mobileInfiniteKey.value++
}

// 移动端只从路由同步搜索词，不接收桌面分页和分组状态。
function syncMobileSearchFromRouteQuery() {
  syncingRouteQuery = true
  try {
    search.value = getRouteQueryString(route.query.search)
  } finally {
    void nextTick(() => {
      syncingRouteQuery = false
    })
  }
}

// 移动端触底加载历史记录，并将新页追加到虚拟列表数据源。
async function loadMobileHistory({ done }: { done: (status: 'ok' | 'empty' | 'error') => void }) {
  if (mobileLoading.value) {
    done('ok')
    return
  }

  if (!mobileHasMore.value) {
    done('empty')
    return
  }

  const requestSeed = ++mobileFetchDataRequestSeed

  try {
    mobileLoading.value = true
    const result: { [key: string]: any } = await api.get('history/transfer', {
      params: {
        page: mobileCurrentPage.value,
        count: mobilePageSize,
        title: search.value ?? '',
      },
    })
    if (requestSeed !== mobileFetchDataRequestSeed) {
      done('ok')
      return
    }

    const list: TransferHistory[] = Array.isArray(result.data?.list) ? result.data.list : []
    const total = ensureNumber(result.data?.total, 0)

    appendMobileHistory(list, total)
    done(mobileHasMore.value ? 'ok' : 'empty')
  } catch (error) {
    console.error(error)
    done('error')
  } finally {
    if (requestSeed === mobileFetchDataRequestSeed) {
      mobileLoading.value = false
    }
  }
}

// 将移动端新页数据合并到列表，并维护下一页状态。
function appendMobileHistory(list: TransferHistory[], total: number) {
  isRefreshed.value = true
  totalItems.value = total

  if (list.length === 0) {
    mobileHasMore.value = false
    // 所有分页均已加载完成时，裁剪仍不在列表中的残留选中项，防止不可见项误操作
    if (selected.value.length > 0) {
      const loadedIds = new Set(mobileDataList.value.map(item => item.id))
      selected.value = selected.value.filter(item => loadedIds.has(item.id))
    }
    updateSearchHintList(mobileDataList.value)
    return
  }

  const existingIds = new Set(mobileDataList.value.map(item => item.id))
  const newItems = list.filter(item => !existingIds.has(item.id))

  mobileDataList.value = [...mobileDataList.value, ...newItems]
  mobileCurrentPage.value++
  mobileHasMore.value = mobileDataList.value.length < total && list.length >= mobilePageSize
  if (selected.value.length > 0) {
    const refreshedItems = new Map(mobileDataList.value.map(item => [item.id, item]))
    if (!mobileHasMore.value) {
      selected.value = selected.value
        .map(item => refreshedItems.get(item.id))
        .filter((item): item is TransferHistory => Boolean(item))
    } else {
      selected.value = selected.value.map(item => refreshedItems.get(item.id) ?? item)
    }
  }
  updateSearchHintList(mobileDataList.value)
}

// 从路由查询参数中取出单值字符串，空搜索统一返回 null 以保持输入框 placeholder 可见。
function getRouteQueryString(value: unknown): string | null {
  if (Array.isArray(value)) {
    return value.find(item => typeof item === 'string' && item !== '') ?? null
  }

  return typeof value === 'string' && value !== '' ? value : null
}

// 将当前路由查询参数同步回页面状态，并避免触发本地监听器反向写入地址栏。
async function syncStateFromRouteQuery() {
  syncingRouteQuery = true
  try {
    search.value = getRouteQueryString(route.query.search)
    itemsPerPage.value = ensurePageSize(route.query.itemsPerPage, 50)
    currentPage.value = Math.max(1, ensureNumber(route.query.currentPage, 1))
    group.value = route.query.grouped === 'true'
  } finally {
    await nextTick()
    syncingRouteQuery = false
  }
}

// 根据地址栏中的查询参数刷新历史列表。
async function refreshDataFromRouteQuery(options: { silent?: boolean } = {}) {
  await syncStateFromRouteQuery()
  await fetchData(currentPage.value, itemsPerPage.value, options)
}

// 操作完成后刷新列表；如果当前页被删空，则跳回最后一个有效页。
async function refreshDataAfterOperation(mobileSelection: TransferHistory[] = []) {
  if (isMobile.value) {
    resetMobileHistory({
      preserveBatchMode: mobileSelection.length > 0,
      selectedItems: mobileSelection,
    })
    return
  }

  const result = await fetchData()
  if (!result) return

  const lastAvailablePage = Math.max(1, Math.ceil(result.total / itemsPerPage.value))
  if (currentPage.value <= lastAvailablePage) return

  await router.replace(createHistoryUrl(false, lastAvailablePage))
}

// 当前布局下是否已加载整理记录，用于控制清空入口可用性。
const hasHistoryRecords = computed(() => {
  return (isDesktop.value ? dataList.value.length : mobileDataList.value.length) > 0
})

// 清空记录后刷新视图：退出批量模式、清空选择与当前操作记录，保留搜索词与筛选。
async function refreshAfterClear() {
  currentHistory.value = undefined
  if (isMobile.value) {
    resetMobileHistory()
    return
  }
  selected.value = []
  await refreshDataFromRouteQuery()
}

// 清空全部整理记录，仅删除记录，不影响已整理的文件。
async function clearAllHistory() {
  if (clearing.value || !hasHistoryRecords.value) return

  const confirmed = await createConfirm({
    type: 'error',
    title: t('transferHistory.clearConfirmTitle'),
    content: t('transferHistory.clearConfirmContent'),
    confirmText: t('transferHistory.actions.clearAll'),
  })
  if (!confirmed) return

  try {
    clearing.value = true
    const result: { [key: string]: any } = await api.delete('history/empty/transfer')
    if (!result.success) {
      $toast.error(t('transferHistory.clearFailed', { message: result.message || '' }))
      return
    }
    $toast.success(t('transferHistory.clearSuccess', { count: ensureNumber(result.data?.deleted, 0) }))
    await refreshAfterClear()
  } catch (error) {
    console.error(error)
    $toast.error(t('transferHistory.clearFailed', { message: error instanceof Error ? error.message : '' }))
  } finally {
    clearing.value = false
  }
}

// 根据 type 返回不同的图标
function getIcon(type: string) {
  if (type === '电影') return 'mdi-movie'
  else if (type === '电视剧') return 'mdi-television-classic'
  else return 'mdi-help-circle'
}

// 计算移动端卡片海报地址，优先使用后端图片代理并兼顾全局缓存设置。
function getHistoryPosterUrl(item: TransferHistory) {
  const image = item.image
  if (!image) return noImage

  if (!/^https?:\/\//i.test(image)) {
    return `${import.meta.env.VITE_API_BASE_URL}system/img/0?imgurl=${encodeURIComponent(image)}`
  }

  return getDisplayImageUrl(image, globalSettingsStore.globalSettings.GLOBAL_IMAGE_CACHE)
}

// 删除历史记录
async function removeHistory(item: TransferHistory) {
  currentHistory.value = item
  confirmTitle.value = t('transferHistory.deleteConfirm', {
    title: item.title,
    seasons: item.seasons || '',
    episodes: item.episodes || '',
  })
  openDeleteConfirmDialog()
}

// 调用API删除记录
async function remove(item: TransferHistory, deleteSrc: boolean, deleteDest: boolean, notifyError = true) {
  try {
    // 调用删除API
    const result: {
      [key: string]: any
    } = await api.delete(`history/transfer?deletesrc=${deleteSrc}&deletedest=${deleteDest}`, {
      data: item,
    })

    if (!result.success) {
      if (notifyError) {
        $toast.error(t('transferHistory.deleteFailed', { message: result.message || '' }))
      }
      return false
    }
    return true
  } catch (error) {
    console.error(error)
    if (notifyError) {
      $toast.error(t('transferHistory.deleteRequestFailed'))
    }
    return false
  }
}

// 删除单条记录
async function removeSingle(deleteSrc: boolean, deleteDest: boolean) {
  // 关闭弹窗
  closeDeleteConfirmDialog()
  const targetHistory = currentHistory.value
  if (!targetHistory) return

  // 删除
  const deleted = await remove(targetHistory, deleteSrc, deleteDest)
  if (deleted) {
    selected.value = selected.value.filter(item => item.id !== targetHistory.id)
    currentHistory.value = undefined
  }
  // 刷新
  await refreshDataAfterOperation(isMobile.value ? selected.value : [])
}

// 批量删除记录（严格只操作当前可见/已加载列表中的选中项，避免隐藏残留项被连带误删物理文件）
async function removeBatch(deleteSrc: boolean, deleteDest: boolean) {
  // 关闭弹窗
  closeDeleteConfirmDialog()
  // 总条数
  const targetItems = effectiveSelectedItems.value
  const total = targetItems.length
  if (total === 0) return

  // 已处理条数
  let handled = 0
  const failedItems: TransferHistory[] = []
  // 显示进度条
  openProgressDialog()
  // 循环调用removeHistory
  for (const item of targetItems) {
    // 开始删除
    const seasonEpisode = `${item.seasons || ''}${item.episodes || ''}`
    const name = [item.title, seasonEpisode].filter(Boolean).join(' ')
    progressText.value = t('transferHistory.deleting', { name })
    const success = await remove(item, deleteSrc, deleteDest, false)
    if (!success) {
      failedItems.push(item)
    }
    // 删除完成
    handled++
    progressValue.value = (handled / total) * 100
    progressDialogController?.updateProps({ text: progressText.value, value: progressValue.value })
  }
  // 失败项保持选中，方便用户修正条件后重试；同时剔除未参与本次操作的隐藏残留项。
  selected.value = failedItems
  if (isMobile.value && failedItems.length === 0) {
    mobileBatchMode.value = false
  }
  // 隐藏进度条
  closeProgressDialog()
  if (failedItems.length > 0) {
    $toast.error(t('transferHistory.batchDeleteFailed', { failed: failedItems.length, total }))
  }
  // 重新获取数据
  await refreshDataAfterOperation(failedItems)
}

// 响应删除操作
async function deleteConfirmHandler(deleteSrc: boolean, deleteDest: boolean) {
  if (currentHistory.value) await removeSingle(deleteSrc, deleteDest)
  else await removeBatch(deleteSrc, deleteDest)
}

// 批量删除历史记录
async function removeHistoryBatch() {
  const targetItems = effectiveSelectedItems.value
  if (targetItems.length === 0) return

  // 清空当前操作记录
  currentHistory.value = undefined
  confirmTitle.value = t('transferHistory.deleteConfirmBatch', {
    count: targetItems.length,
  })
  // 打开确认弹窗
  openDeleteConfirmDialog()
}
// 批量重新整理
async function retransferBatch() {
  const targetItems = effectiveSelectedItems.value
  if (targetItems.length === 0) return

  // 清空当前操作记录与单条重整理残留的目标存储
  currentHistory.value = undefined
  redoTargetStorage.value = undefined
  // 重新整理IDS
  redoIds.value = targetItems.map(item => item.id)
  // 打开识别弹窗
  openRedoDialog()
}

// 整理完成
async function transferDone() {
  // 清空当前操作记录
  currentHistory.value = undefined
  selected.value = []
  if (isMobile.value) {
    mobileBatchMode.value = false
  }
  // 刷新
  await refreshDataAfterOperation()
}

// 计算下拉菜单
function getDropdownItems(item: TransferHistory): Array<{
  title: string
  value: number
  props: {
    prependIcon: string
    color?: string
    disabled?: boolean
    click: () => void
  }
}> {
  return [
    {
      title: t('transferHistory.actions.redo'),
      value: 0,
      props: {
        prependIcon: 'mdi-redo-variant',
        click: () => {
          redoIds.value = [item.id]
          redoTargetStorage.value = item.dest_storage
          openRedoDialog()
        },
      },
    },
    {
      title: t('transferHistory.actions.delete'),
      value: 1,
      props: {
        prependIcon: 'mdi-trash-can-outline',
        color: 'error',
        click: () => {
          removeHistory(item)
        },
      },
    },
  ]
}

// 生成历史记录页地址，确保刷新入口和分页入口使用一致的查询参数。
function createHistoryUrl(resetPage = false, page = resetPage ? 1 : currentPage.value) {
  const query: Record<string, string> = {}

  if (search.value) {
    query.search = search.value
  }
  if (itemsPerPage.value) {
    query.itemsPerPage = String(itemsPerPage.value)
  }
  if (page) {
    query.currentPage = String(page)
  }
  if (group.value) {
    query.grouped = 'true'
  }

  return {
    path: '/history',
    query,
  }
}

// 重载页面，先更新路由，再由路由监听统一拉取列表数据。
async function reloadPage(resetPage = false) {
  if (!historyViewActive || route.path !== ownedRoutePath) return
  await router.push(createHistoryUrl(resetPage))
}

// 移动端搜索同样以 URL 为持久事实源，刷新和断点切换后可恢复同一查询。
async function reloadMobileSearchPage() {
  if (!historyViewActive || route.path !== ownedRoutePath) return
  await router.push(createHistoryUrl(true))
}

// 确保值为number类型
function ensureNumber(value: any, defaultValue: number = 0) {
  value = Number(value)
  // 如果不是数字
  if (Number.isNaN(value)) {
    value = defaultValue
  }
  return value
}

// 校验分页条数，避免地址栏参数超出可选范围。
function ensurePageSize(value: any, defaultValue: number = 50) {
  const pageSize = ensureNumber(value, defaultValue)
  return pageRangeValues.includes(pageSize) ? pageSize : defaultValue
}

// 已选历史记录 ID 集合，供移动端卡片和分组选择状态复用。
const selectedIdSet = computed(() => new Set(selected.value.map(item => item.id)))

// 当前视口中实际可见/已加载的已选记录集合，作为批量操作的唯一真相源，防止隐藏残留项误删。
const effectiveSelectedItems = computed<TransferHistory[]>(() => {
  if (!selected.value.length) return []
  const visibleList = isDesktop.value ? dataList.value : mobileDataList.value
  return visibleList.filter(item => selectedIdSet.value.has(item.id))
})

// 移动端当前已加载记录数量，用于批量菜单展示选择进度。
const mobileBatchTotalCount = computed(() => mobileDataList.value.length)

// 移动端当前已加载记录中的已选数量。
const mobileBatchSelectedCount = computed(() => {
  return mobileDataList.value.filter(item => selectedIdSet.value.has(item.id)).length
})

// 移动端当前已加载记录是否已全部选中。
const isAllMobileHistorySelected = computed(() => {
  return mobileBatchTotalCount.value > 0 && mobileBatchSelectedCount.value === mobileBatchTotalCount.value
})

// 拼接移动端展示用的季集文本。
function getHistoryEpisodeText(item: TransferHistory) {
  return `${item.seasons || ''}${item.episodes || ''}`
}

// 获取桌面端标题列主行文案：列表态展示作品名，分组态剧集优先展示季集，缺失时回退作品名。
function getDesktopPrimaryTitle(item: TransferHistory) {
  const fallbackTitle = item.title || item.year || item.type || t('common.unknown')
  if (group.value && item.type === '电视剧') {
    return getHistoryEpisodeText(item) || fallbackTitle
  }
  return fallbackTitle
}

// 获取桌面端标题列副行中的季集文本：仅在非分组剧集行独立展示，避免被超长标题截断。
function getDesktopTitleEpisode(item: TransferHistory) {
  if (group.value || item.type !== '电视剧') return ''
  return getHistoryEpisodeText(item)
}

// 获取移动端卡片标题，剧集记录会追加季集信息。
function getHistoryDisplayTitle(item: TransferHistory) {
  const title = item.title || t('common.unknown')
  const episodeText = getHistoryEpisodeText(item)

  return item.type === '电视剧' && episodeText ? `${title} ${episodeText}` : title
}

// 获取移动端卡片副标题，优先展示二级分类和年份。
function getHistorySubtitle(item: TransferHistory) {
  return [item.category, item.year].filter(Boolean).join(' / ')
}

// 获取存储展示名称，配置缺失时回退到原始存储标识。
function getHistoryStorageName(storage?: string) {
  if (!storage) return t('common.unknown')

  const fallbackNames: Record<string, string> = {
    local: '本地',
    downloads: '下载',
    library: '媒体库',
    smb: 'SMB',
  }

  return storageDict.value[storage] || fallbackNames[storage] || storage
}

/** 拆分完整路径为「目录前缀 + 末尾完整文件名」，既完整保留路径又突出核心文件名。 */
function splitHistoryPath(rawPath?: string | null): { dir: string; file: string } {
  const text = rawPath || ''
  const slashIdx = Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\'))
  if (slashIdx < 0 || slashIdx === text.length - 1) {
    return { dir: '', file: text }
  }
  return {
    dir: text.slice(0, slashIdx + 1),
    file: text.slice(slashIdx + 1),
  }
}

/** 判断是否需要展示独立的云盘路径行（存在且与目标路径不同）。 */
function shouldShowCloudPath(item?: TransferHistory): boolean {
  const cloudPath = item?.cloud_path?.trim()
  return Boolean(cloudPath && cloudPath !== item?.dest)
}

/** 判断移动端记录卡片是否存在云盘或 STRM 附加路径（默认折叠，点击展开）。 */
function hasMobileExtraPaths(item?: TransferHistory): boolean {
  return shouldShowCloudPath(item) || Boolean(item?.strm_path)
}

/** 复制路径到剪贴板并给出提示。 */
async function copyHistoryPath(path?: string | null) {
  if (!path) return

  try {
    const success = await copyToClipboard(path)
    if (success) $toast.success(t('transferHistory.copyPathSuccess'))
    else $toast.error(t('transferHistory.copyPathFailed'))
  } catch (error) {
    console.error(error)
    $toast.error(t('transferHistory.copyPathFailed'))
  }
}

// 获取移动端卡片状态对应的主题色。
function getHistoryStatusColor(item: TransferHistory) {
  return item.status ? 'success' : 'error'
}

// 获取移动端卡片状态文本。
function getHistoryStatusText(item: TransferHistory) {
  return item.status ? t('transferHistory.status.success') : t('transferHistory.status.failed')
}

// 共享时钟每分钟驱动相对日期更新，避免跨自然日后停留在旧的“今天/昨天”文案。
const historyTimeNow = useNow({ interval: 60000 })

/**
 * 解析展示用日期时间：无时区整理记录按浏览器本地时间解释，ISO 时区偏移与毫秒保持不变。
 * 空值、日历越界或无法解析的文本返回 null，由调用方保留原始文本。
 */
function parseDisplayDate(value?: string): Date | null {
  if (!value) return null

  const normalized = value.trim().replace(/^(\d{4}-\d{2}-\d{2}) /, '$1T')
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})T/.exec(normalized)
  if (dateMatch) {
    const year = Number(dateMatch[1])
    const month = Number(dateMatch[2])
    const day = Number(dateMatch[3])
    const utcProbe = new Date(Date.UTC(year, month - 1, day))
    if (utcProbe.getUTCFullYear() !== year || utcProbe.getUTCMonth() + 1 !== month || utcProbe.getUTCDate() !== day) {
      return null
    }
  }

  const date = new Date(normalized)
  return Number.isFinite(date.getTime()) ? date : null
}

/**
 * 将有效日期的浏览器本地年月日编码为连续自然日序号，不受夏令时的 23/25 小时影响。
 * Date.UTC 仅编码本地日历字段，不代表按 UTC 日期分组或计算本地零点的经过时长。
 */
function getLocalCalendarDay(date: Date): number {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000
}

// 按浏览器本地自然日压缩桌面紧凑列与移动端卡片时间，无法解析时保留原文本。
function getHistoryDateText(date?: string) {
  if (!date) return ''

  const recordDate = parseDisplayDate(date)
  if (!recordDate) return date

  const diffDays = getLocalCalendarDay(recordDate) - getLocalCalendarDay(historyTimeNow.value)
  const month = String(recordDate.getMonth() + 1).padStart(2, '0')
  const day = String(recordDate.getDate()).padStart(2, '0')
  const hour = String(recordDate.getHours()).padStart(2, '0')
  const minute = String(recordDate.getMinutes()).padStart(2, '0')
  const time = `${hour}:${minute}`

  if (diffDays === 0) return `今天 ${time}`
  if (diffDays === -1) return `昨天 ${time}`

  return `${month}-${day} ${time}`
}

// 判断移动端路径是否已展开。
function isMobilePathExpanded(item: TransferHistory) {
  return mobileExpandedPathIds.value.includes(item.id)
}

// 切换移动端路径完整展示状态。
function toggleMobilePathExpanded(item: TransferHistory) {
  if (isMobilePathExpanded(item)) {
    mobileExpandedPathIds.value = mobileExpandedPathIds.value.filter(id => id !== item.id)
    return
  }

  mobileExpandedPathIds.value = [...mobileExpandedPathIds.value, item.id]
}

// 判断指定历史记录是否已被选中。
function isHistorySelected(item: TransferHistory) {
  return selectedIdSet.value.has(item.id)
}

// 获取移动端历史记录卡片的稳定渲染 key。
function getMobileHistoryItemKey(item: TransferHistory) {
  return item.id
}

// 批量设置历史记录选中状态，并按 ID 去重。
function updateHistorySelection(items: readonly TransferHistory[], checked: boolean | null) {
  const itemIds = new Set(items.map(item => item.id))

  if (checked) {
    const selectedIds = new Set(selected.value.map(item => item.id))

    selected.value = [...selected.value, ...items.filter(item => !selectedIds.has(item.id))]
    return
  }

  selected.value = selected.value.filter(item => !itemIds.has(item.id))
}

// 切换单条历史记录的选中状态。
function toggleHistorySelection(item: TransferHistory, checked: boolean | null) {
  updateHistorySelection([item], checked)
}

// 桌面表格经排序、分组并去掉折叠分组后的显示顺序，由主体插槽中的探针同步。
const desktopDisplayedHistory = shallowRef<readonly TransferHistory[]>([])

/** 表格 groupedItems 的条目：分组标题或记录行，只包含展开分组内的记录。 */
type DesktopGroupedEntry = { type: 'group' } | { type: 'item'; raw: TransferHistory }

// Vuetify 3.7 只在主体插槽参数中提供实际显示顺序；items 还会包含折叠分组内的记录。
const DesktopDisplayOrderProbe = defineComponent({
  props: {
    groupedItems: { type: Array as PropType<readonly DesktopGroupedEntry[]>, required: true },
  },
  setup(probeProps) {
    watchEffect(() => {
      desktopDisplayedHistory.value = probeProps.groupedItems.flatMap(entry =>
        entry.type === 'item' ? [entry.raw] : [],
      )
    })
    return () => null
  },
})

// 桌面记录按住 Shift 连选，范围不覆盖筛选隐藏或折叠分组内的记录。
const historyRangeSelection = useRangeSelection<TransferHistory>({
  items: () => desktopDisplayedHistory.value,
  getKey: item => item.id,
  isSelected: isHistorySelected,
  setSelected: updateHistorySelection,
})

// 选择被清空后不再沿用旧起点。
watch(
  () => selected.value.length === 0,
  empty => {
    if (empty) historyRangeSelection.reset()
  },
)

// 切换移动端批量选择模式，退出时清空移动端选择状态。
function toggleMobileBatchMode() {
  if (mobileBatchMode.value) {
    exitMobileBatchMode()
    return
  }

  selected.value = []
  mobileBatchMode.value = true
}

// 退出移动端批量选择模式并清空选择状态。
function exitMobileBatchMode() {
  mobileBatchMode.value = false
  selected.value = []
}

// 批量模式下点击移动端记录卡片时切换该记录的选择状态。
function handleMobileRecordClick(item: TransferHistory) {
  if (!mobileBatchMode.value) return

  toggleHistorySelection(item, !isHistorySelected(item))
}

// 移动端路径点击在批量模式下转为选择记录，普通模式下展开路径。
function handleMobilePathClick(item: TransferHistory) {
  if (mobileBatchMode.value) {
    handleMobileRecordClick(item)
    return
  }

  toggleMobilePathExpanded(item)
}

// 选中移动端当前已加载的全部历史记录。
function selectAllMobileHistory() {
  updateHistorySelection(mobileDataList.value, true)
}

// 取消移动端历史记录的全部选择（连同未加载页的残留选中一并清空）。
function deselectAllMobileHistory() {
  selected.value = []
}

// 按标题分组后的选中数量统计，键为标题，值为对应分组的选中数
const selectedCountsGroupedByTitle = computed(() => {
  return selected.value.reduce(
    (acc, item) => {
      const title = item.title || ''
      acc[title] = (acc[title] || 0) + 1
      return acc
    },
    {} as Record<string, number>,
  )
})

// 控制分组内所有子项的选中状态
const toggleGroupSelection = (checked: boolean | null, items: readonly any[]) => {
  const values = items.map(item => item.value)
  updateHistorySelection(values, checked)
}

// 初始加载数据
onMounted(() => {
  void loadStorages()
  if (isDesktop.value) {
    void refreshDataFromRouteQuery()
  } else {
    resetMobileHistory()
  }
})

onActivated(() => {
  historyViewActive = true
  if (!hasActivatedOnce.value) {
    hasActivatedOnce.value = true
    return
  }

  if (isDesktop.value && !loading.value) {
    void refreshDataFromRouteQuery({ silent: true })
  } else if (isMobile.value && !mobileLoading.value) {
    resetMobileHistory()
  }
})

onDeactivated(() => {
  historyViewActive = false
  debouncedReloadPage.cancel()
  debouncedReloadSearchPage.cancel()
  debouncedReloadMobileSearchPage.cancel()
})

onUnmounted(() => {
  historyViewActive = false
  debouncedReloadPage.cancel()
  debouncedReloadSearchPage.cancel()
  debouncedReloadMobileSearchPage.cancel()
  closeProgressDialog()
})
</script>

<template>
  <VCard
    v-if="isDesktop"
    ref="desktopHistoryCardRef"
    class="transfer-history-card"
    :class="{ 'transfer-history-card--compact': isCompactDesktop }"
  >
    <!-- 干净标准的 54px 顶部工具栏 -->
    <div class="transfer-history-toolbar">
      <div class="transfer-history-toolbar__left">
        <VCombobox
          key="search_navbar"
          :model-value="search"
          @update:model-value="setSearchValue"
          :items="searchHintList"
          @compositionstart="isComposing = true"
          @compositionend="isComposing = false"
          class="transfer-history-search"
          density="compact"
          :placeholder="t('transferHistory.searchPlaceholder')"
          :aria-label="t('transferHistory.searchPlaceholder')"
          prepend-inner-icon="mdi-magnify"
          variant="outlined"
          single-line
          hide-details
          clearable
        />
      </div>

      <div class="transfer-history-toolbar__actions">
        <template v-if="effectiveSelectedItems.length > 0">
          <span class="history-selected-badge">{{
            t('transferHistory.selectedSimple', { count: effectiveSelectedItems.length })
          }}</span>
          <VBtn
            size="small"
            color="secondary"
            variant="text"
            rounded="lg"
            class="history-clear-selection-btn"
            :aria-label="t('transferHistory.actions.deselectAll')"
            @click="selected = []"
          >
            {{ t('transferHistory.actions.deselectAll') }}
          </VBtn>
        </template>

        <template v-if="isRefreshed">
          <VBtn
            v-if="effectiveSelectedItems.length > 0"
            size="small"
            color="secondary"
            variant="tonal"
            rounded="lg"
            prepend-icon="mdi-redo-variant"
            @click="retransferBatch"
          >
            {{ t('transferHistory.actions.batchRedo') }}
          </VBtn>
          <VBtn
            v-if="effectiveSelectedItems.length > 0"
            size="small"
            color="error"
            variant="tonal"
            rounded="lg"
            prepend-icon="mdi-trash-can-outline"
            @click="removeHistoryBatch"
          >
            {{ t('transferHistory.actions.batchDelete') }}
          </VBtn>
          <VBtn
            size="small"
            color="secondary"
            variant="tonal"
            rounded="lg"
            prepend-icon="mdi-timer-sand-paused"
            @click="openTransferQueueDialog"
          >
            {{ t('dialog.transferQueue.title') }}
          </VBtn>
        </template>

        <VBtn
          size="small"
          :color="group ? 'primary' : 'secondary'"
          :variant="group ? 'tonal' : 'text'"
          rounded="lg"
          :prepend-icon="group ? 'mdi-format-list-bulleted' : 'mdi-format-list-group'"
          :aria-label="group ? t('transferHistory.switchToListView') : t('transferHistory.switchToGroupView')"
          @click="group = !group"
        >
          {{ group ? t('transferHistory.listView') : t('transferHistory.groupView') }}
        </VBtn>

        <VBtn
          icon
          size="small"
          color="secondary"
          variant="text"
          rounded="lg"
          class="history-toolbar-more-btn"
          :loading="clearing"
          :aria-label="t('common.moreActions')"
          :title="t('common.moreActions')"
        >
          <VIcon icon="mdi-dots-horizontal" size="18" />
          <VMenu activator="parent" close-on-content-click>
            <VList density="compact">
              <VListItem
                class="history-toolbar-clear-item"
                base-color="error"
                :disabled="!hasHistoryRecords || clearing"
                @click="clearAllHistory"
              >
                <template #prepend>
                  <VIcon icon="mdi-delete-sweep-outline" size="17" />
                </template>
                <VListItemTitle>{{ t('transferHistory.actions.clearAll') }}</VListItemTitle>
              </VListItem>
            </VList>
          </VMenu>
        </VBtn>
      </div>
    </div>

    <VDataTableVirtual
      v-model="selected"
      class="transfer-history-table transfer-history-table--compact"
      :class="{ 'transfer-history-table--empty': isDesktopTableEmpty }"
      :groupBy="group ? groupBy : undefined"
      :headers="activeHeaders"
      :items="dataList"
      :loading="loading"
      :hide-default-header="isDesktopTableEmpty"
      :hide-no-data="!isRefreshed"
      density="compact"
      return-object
      fixed-header
      show-select
      :loading-text="t('transferHistory.loading')"
      hover
      :style="{ height: `${desktopTableHeight}px` }"
    >
      <template #body.prepend="{ groupedItems }">
        <DesktopDisplayOrderProbe :grouped-items="groupedItems" />
      </template>
      <template v-if="group" #header.data-table-group>
        <span>{{ t('transferHistory.titleColumn') }}</span>
      </template>
      <template v-if="group" v-slot:group-header="{ item, columns, toggleGroup, isGroupOpen }">
        <tr class="history-group-row">
          <td :colspan="columns.length">
            <div class="history-group-header">
              <VBtn
                :icon="isGroupOpen(item) ? '$expand' : '$next'"
                size="x-small"
                color="default"
                variant="text"
                @click="toggleGroup(item)"
              />
              <VCheckbox
                density="compact"
                hide-details
                :model-value="selectedCountsGroupedByTitle[item.value] == item.items.length"
                :indeterminate="
                  (selectedCountsGroupedByTitle[item.value] || 0) > 0 &&
                  selectedCountsGroupedByTitle[item.value] < item.items.length
                "
                @update:modelValue="checked => toggleGroupSelection(checked, item.items)"
              />
              <span
                class="history-group-title font-weight-medium text-high-emphasis"
                :title="String(item.value || '')"
                >{{ item.value }}</span
              >
              <span class="history-group-count">{{ item.items.length }}</span>
            </div>
          </td>
        </tr>
      </template>
      <template #item.data-table-select="{ item }">
        <VCheckbox
          :model-value="isHistorySelected(item)"
          :aria-label="t('transferHistory.selectRecord', { title: item.title })"
          density="compact"
          hide-details
          @click="historyRangeSelection.onCheckboxClick"
          @update:model-value="checked => historyRangeSelection.selectFromCheckbox(item, !!checked)"
          @input="historyRangeSelection.onCheckboxInput(item, $event)"
        />
      </template>
      <template #item.title="{ item }">
        <div class="history-title-cell" :class="{ 'history-title-cell--grouped': group }">
          <span class="history-title-icon">
            <VIcon :icon="getIcon(item.type || '')" size="16" />
          </span>
          <div class="history-title-copy">
            <span class="history-title-primary text-high-emphasis" :title="getDesktopPrimaryTitle(item)">
              {{ getDesktopPrimaryTitle(item) }}
            </span>
            <div v-if="getDesktopTitleEpisode(item) || item?.category" class="history-title-meta">
              <span v-if="getDesktopTitleEpisode(item)" class="history-title-episode">
                {{ getDesktopTitleEpisode(item) }}
              </span>
              <span v-if="getDesktopTitleEpisode(item) && item?.category" class="history-title-dot">·</span>
              <span v-if="item?.category" class="history-title-category" :title="item.category">
                {{ item.category }}
              </span>
            </div>
          </div>
        </div>
      </template>
      <template #item.src="{ item }">
        <div class="history-paths">
          <div class="history-paths__row">
            <span class="history-storage-badge">{{ getHistoryStorageName(item?.src_storage) }}</span>
            <span class="history-paths__src" :title="item?.src">
              <span class="history-paths__dir">{{ splitHistoryPath(item?.src).dir }}</span
              ><span class="history-paths__file">{{ splitHistoryPath(item?.src).file }}</span>
            </span>
          </div>
          <div v-if="item?.dest" class="history-paths__row history-paths__row--dest">
            <VIcon icon="mdi-subdirectory-arrow-right" size="14" class="history-paths__arrow" />
            <span class="history-storage-badge">{{ getHistoryStorageName(item?.dest_storage) }}</span>
            <span class="history-paths__dest" :title="item?.dest">
              <span class="history-paths__dir">{{ splitHistoryPath(item?.dest).dir }}</span
              ><span class="history-paths__file history-paths__file--dest">{{
                splitHistoryPath(item?.dest).file
              }}</span>
            </span>
          </div>
          <div v-if="shouldShowCloudPath(item)" class="history-paths__row history-paths__row--cloud">
            <VIcon
              icon="mdi-subdirectory-arrow-right"
              size="14"
              class="history-paths__arrow history-paths__arrow--cloud"
            />
            <span class="history-storage-badge history-storage-badge--cloud">
              <VIcon icon="mdi-cloud-outline" size="12" class="history-storage-badge__icon" />
              {{ t('transferHistory.cloudPathLabel') }}
            </span>
            <VTooltip :text="item.cloud_path || ''" max-width="520">
              <template #activator="{ props }">
                <span v-bind="bindOverflowTooltipActivator(props)" class="history-paths__cloud">
                  <span class="history-paths__dir">{{ splitHistoryPath(item.cloud_path).dir }}</span
                  ><span class="history-paths__file history-paths__file--cloud">{{
                    splitHistoryPath(item.cloud_path).file
                  }}</span>
                </span>
              </template>
            </VTooltip>
            <button
              type="button"
              class="history-path-copy-btn history-path-copy-btn--cloud"
              :title="t('transferHistory.copyPath')"
              :aria-label="t('transferHistory.copyPath')"
              @click.stop="copyHistoryPath(item.cloud_path)"
            >
              <VIcon icon="mdi-content-copy" size="13" />
            </button>
          </div>
          <div v-if="item?.strm_path" class="history-paths__row history-paths__row--strm">
            <VIcon
              icon="mdi-subdirectory-arrow-right"
              size="14"
              class="history-paths__arrow history-paths__arrow--strm"
            />
            <span class="history-storage-badge history-storage-badge--strm">
              <VIcon icon="mdi-view-grid-outline" size="12" class="history-storage-badge__icon" />
              {{ t('transferHistory.strmPathLabel') }}
            </span>
            <VTooltip :text="item.strm_path" max-width="520">
              <template #activator="{ props }">
                <span v-bind="bindOverflowTooltipActivator(props)" class="history-paths__strm">
                  <span class="history-paths__dir">{{ splitHistoryPath(item.strm_path).dir }}</span
                  ><span class="history-paths__file history-paths__file--strm">{{
                    splitHistoryPath(item.strm_path).file
                  }}</span>
                </span>
              </template>
            </VTooltip>
            <button
              type="button"
              class="history-path-copy-btn history-path-copy-btn--strm"
              :title="t('transferHistory.copyPath')"
              :aria-label="t('transferHistory.copyPath')"
              @click.stop="copyHistoryPath(item.strm_path)"
            >
              <VIcon icon="mdi-content-copy" size="13" />
            </button>
          </div>
        </div>
      </template>
      <template #item.size="{ item }">
        <div class="history-compact-meta">
          <div class="history-compact-meta__top">
            <VChip v-if="item?.status" variant="tonal" color="success" size="x-small" label class="history-pill">
              {{ t('transferHistory.status.success') }}
            </VChip>
            <VTooltip v-else :disabled="!item?.errmsg" :text="item?.errmsg" max-width="360">
              <template #activator="{ props }">
                <VChip
                  v-bind="props"
                  variant="tonal"
                  color="error"
                  size="x-small"
                  label
                  class="history-pill history-pill--clickable"
                >
                  {{ t('transferHistory.status.failed') }}
                </VChip>
              </template>
            </VTooltip>
            <VChip variant="tonal" color="secondary" size="x-small" label class="history-pill">
              {{ TransferDict[item?.mode ?? ''] || t('common.unknown') }}
            </VChip>
          </div>
          <div class="history-compact-meta__bottom">
            <span class="history-meta-text">{{ formatFileSize(item?.src_fileitem?.size || 0) }}</span>
            <template v-if="item?.date">
              <span class="history-compact-meta__dot">·</span>
              <span class="history-meta-text history-compact-meta__date" :title="item.date">
                {{ getHistoryDateText(item.date) }}
              </span>
            </template>
          </div>
        </div>
      </template>
      <template #item.actions="{ item }">
        <IconBtn class="history-row-menu-btn">
          <VIcon icon="mdi-dots-vertical" size="18" />
          <VMenu activator="parent" close-on-content-click>
            <VList density="compact">
              <VListItem
                v-for="(menu, i) in getDropdownItems(item)"
                :key="i"
                :base-color="menu.props.color"
                :disabled="Boolean(menu.props.disabled)"
                @click="menu.props.click()"
              >
                <template #prepend>
                  <VIcon :icon="menu.props.prependIcon" size="17" />
                </template>
                <VListItemTitle v-text="menu.title" />
              </VListItem>
            </VList>
          </VMenu>
        </IconBtn>
      </template>
      <template #no-data>
        <div class="history-empty-state">
          <VIcon
            :icon="search ? 'mdi-file-search-outline' : 'mdi-history'"
            size="34"
            class="history-empty-state__icon"
          />
          <span class="history-empty-state__title">{{ t('transferHistory.noData') }}</span>
          <VBtn
            v-if="search"
            size="small"
            color="primary"
            variant="tonal"
            rounded="lg"
            prepend-icon="mdi-filter-remove-outline"
            class="history-empty-state__action"
            @click="clearDesktopSearch"
          >
            {{ t('transferHistory.clearSearch') }}
          </VBtn>
        </div>
      </template>
    </VDataTableVirtual>

    <div v-if="showDesktopFooter" class="transfer-history-footer">
      <div class="transfer-history-footer__left">
        <VSelect
          v-model="itemsPerPage"
          :items="pageRange"
          variant="outlined"
          density="compact"
          hide-details
          class="transfer-history-footer__select"
        />
        <span class="transfer-history-pagination__info">
          {{ t('transferHistory.pageInfo', pageTip) }}
        </span>
      </div>
      <VPagination
        v-model="currentPage"
        density="compact"
        size="small"
        show-first-last-page
        :length="totalPage"
        :total-visible="7"
      />
    </div>
  </VCard>

  <section v-else class="transfer-history-mobile-page">
    <div class="transfer-history-mobile-titlebar">
      <VPageContentTitle
        :title="t('navItems.mediaOrganize')"
        class="transfer-history-mobile-title my-0"
        style="margin-block: 0"
      />
      <div class="transfer-history-mobile-actions">
        <VBtn
          v-if="isRefreshed"
          icon="mdi-timer-sand-paused"
          color="primary"
          :aria-label="t('dialog.transferQueue.title')"
          :title="t('dialog.transferQueue.title')"
          variant="text"
          class="settings-icon-button transfer-history-mobile-action-btn"
          @click="openTransferQueueDialog"
        />
        <VBtn
          icon="mdi-delete-sweep-outline"
          color="error"
          :loading="clearing"
          :disabled="!hasHistoryRecords || clearing"
          :aria-label="t('transferHistory.actions.clearAll')"
          :title="t('transferHistory.actions.clearAll')"
          variant="text"
          class="settings-icon-button transfer-history-mobile-action-btn transfer-history-mobile-titlebar__clear"
          @click="clearAllHistory"
        />
        <VBtn
          icon="mdi-checkbox-multiple-marked-outline"
          :color="mobileBatchMode ? 'primary' : undefined"
          :aria-label="
            mobileBatchMode ? t('transferHistory.actions.exitBatchSelect') : t('transferHistory.actions.batchSelect')
          "
          :title="
            mobileBatchMode ? t('transferHistory.actions.exitBatchSelect') : t('transferHistory.actions.batchSelect')
          "
          variant="text"
          class="settings-icon-button transfer-history-mobile-action-btn transfer-history-mobile-titlebar__batch"
          :class="{ 'is-active': mobileBatchMode }"
          @click="toggleMobileBatchMode"
        />
      </div>
    </div>

    <VCombobox
      key="search_mobile"
      :model-value="search"
      @update:model-value="setSearchValue"
      :items="searchHintList"
      @compositionstart="isComposing = true"
      @compositionend="isComposing = false"
      class="transfer-history-mobile-search"
      density="compact"
      :placeholder="t('transferHistory.searchPlaceholder')"
      :aria-label="t('transferHistory.searchPlaceholder')"
      prepend-inner-icon="mdi-magnify"
      variant="outlined"
      single-line
      hide-details
      flat
      rounded="lg"
      clearable
    />

    <div v-if="mobileBatchMode" class="mp-batch-bar transfer-history-mobile-batch-bar">
      <VChip size="small" color="primary" variant="tonal" rounded="lg" class="me-auto">
        {{
          t('transferHistory.selectedCount', {
            count: mobileBatchSelectedCount,
            total: mobileBatchTotalCount,
          })
        }}
      </VChip>
      <VBtn
        size="small"
        variant="tonal"
        rounded="lg"
        :prepend-icon="isAllMobileHistorySelected ? 'mdi-checkbox-blank-outline' : 'mdi-checkbox-multiple-marked'"
        :disabled="mobileBatchTotalCount === 0"
        @click="isAllMobileHistorySelected ? deselectAllMobileHistory() : selectAllMobileHistory()"
      >
        {{
          isAllMobileHistorySelected ? t('transferHistory.actions.deselectAll') : t('transferHistory.actions.selectAll')
        }}
      </VBtn>
      <VBtn
        size="small"
        variant="tonal"
        rounded="lg"
        prepend-icon="mdi-redo-variant"
        :disabled="mobileBatchSelectedCount === 0"
        @click="retransferBatch"
      >
        {{ t('transferHistory.actions.batchRedo') }}
      </VBtn>
      <VBtn
        size="small"
        variant="tonal"
        color="error"
        rounded="lg"
        prepend-icon="mdi-trash-can-outline"
        :disabled="mobileBatchSelectedCount === 0"
        @click="removeHistoryBatch"
      >
        {{ t('transferHistory.actions.batchDelete') }}
      </VBtn>
      <VBtn size="small" variant="text" rounded="lg" prepend-icon="mdi-close" @click="exitMobileBatchMode">
        {{ t('transferHistory.actions.exitBatchMode') }}
      </VBtn>
    </div>

    <VInfiniteScroll
      :key="mobileInfiniteKey"
      mode="intersect"
      side="end"
      :items="mobileDataList"
      :margin="mobileDataList.length > 0 ? 280 : 0"
      class="transfer-history-mobile-scroll"
      @load="loadMobileHistory"
    >
      <template #loading>
        <div class="transfer-history-mobile-state transfer-history-mobile-state--loading">
          <VProgressCircular indeterminate color="primary" size="26" width="3" />
        </div>
      </template>
      <template #empty />
      <template #error="{ props: retryProps }">
        <div class="transfer-history-mobile-state d-flex flex-column ga-2" role="alert">
          <span class="text-body-2 text-medium-emphasis">{{ t('common.serverConnectionFailed') }}</span>
          <VBtn v-bind="retryProps" prepend-icon="mdi-refresh" size="small" variant="tonal">
            {{ t('common.retry') }}
          </VBtn>
        </div>
      </template>

      <ProgressiveCardGrid
        v-if="mobileDataList.length > 0"
        :items="mobileDataList"
        :columns="1"
        :gap="10"
        :estimated-item-height="268"
        :overscan-rows="5"
        :get-item-key="getMobileHistoryItemKey"
      >
        <template #default="{ item }">
          <article
            class="transfer-history-mobile-record"
            :class="{
              'transfer-history-mobile-record--batch': mobileBatchMode,
              'transfer-history-mobile-record--selected': mobileBatchMode && isHistorySelected(item),
              'transfer-history-mobile-record--failed': !item.status,
            }"
            @click="handleMobileRecordClick(item)"
          >
            <header class="transfer-history-mobile-record__header">
              <div class="transfer-history-mobile-record__poster-wrapper">
                <VImg
                  class="transfer-history-mobile-record__poster"
                  :src="getHistoryPosterUrl(item)"
                  :alt="item.title"
                  cover
                >
                  <template #placeholder>
                    <div class="transfer-history-mobile-record__poster-skeleton">
                      <VSkeletonLoader class="h-full" />
                    </div>
                  </template>
                  <template #error>
                    <VImg
                      :src="noImage"
                      cover
                      :alt="item.title"
                      class="transfer-history-mobile-record__poster-fallback"
                    />
                  </template>
                </VImg>
                <VIcon class="transfer-history-mobile-record__poster-type" :icon="getIcon(item.type || '')" size="13" />
              </div>

              <div class="transfer-history-mobile-record__heading">
                <div class="transfer-history-mobile-record__title">
                  {{ getHistoryDisplayTitle(item) }}
                </div>
                <div class="transfer-history-mobile-record__subtitle">
                  {{ getHistorySubtitle(item) || item.type || t('common.unknown') }}
                </div>
              </div>

              <VCheckbox
                v-if="mobileBatchMode"
                class="transfer-history-mobile-record__checkbox"
                :model-value="isHistorySelected(item)"
                density="compact"
                hide-details
                @click.stop
                @update:model-value="checked => toggleHistorySelection(item, checked)"
              />

              <IconBtn v-else class="transfer-history-mobile-record__menu" size="small">
                <VIcon icon="mdi-dots-vertical" size="18" />
                <VMenu activator="parent" close-on-content-click>
                  <VList density="compact">
                    <VListItem
                      v-for="(menu, i) in getDropdownItems(item)"
                      :key="i"
                      :base-color="menu.props.color"
                      :disabled="Boolean(menu.props.disabled)"
                      @click="menu.props.click()"
                    >
                      <template #prepend>
                        <VIcon :icon="menu.props.prependIcon" size="17" />
                      </template>
                      <VListItemTitle v-text="menu.title" />
                    </VListItem>
                  </VList>
                </VMenu>
              </IconBtn>
            </header>

            <div
              role="button"
              tabindex="0"
              class="transfer-history-mobile-record__paths"
              :class="{ 'transfer-history-mobile-record__paths--expanded': isMobilePathExpanded(item) }"
              @click.stop="handleMobilePathClick(item)"
              @keydown.enter.prevent="handleMobilePathClick(item)"
              @keydown.space.prevent="handleMobilePathClick(item)"
            >
              <div class="transfer-history-mobile-record__path-row transfer-history-mobile-record__path-row--src">
                <span class="transfer-history-mobile-record__storage">
                  {{ getHistoryStorageName(item?.src_storage) }}
                </span>
                <p>
                  <template v-if="item?.src">
                    <span class="transfer-history-mobile-record__path-dir">{{ splitHistoryPath(item.src).dir }}</span
                    ><span
                      class="transfer-history-mobile-record__path-file transfer-history-mobile-record__path-file--src"
                      >{{ splitHistoryPath(item.src).file }}</span
                    >
                  </template>
                  <template v-else>{{ t('common.unknown') }}</template>
                </p>
              </div>
              <div v-if="item?.dest" class="transfer-history-mobile-record__path-arrow">
                <VIcon icon="mdi-arrow-down" size="14" />
              </div>
              <div
                v-if="item?.dest"
                class="transfer-history-mobile-record__path-row transfer-history-mobile-record__path-row--dest"
              >
                <span class="transfer-history-mobile-record__storage transfer-history-mobile-record__storage--dest">
                  {{ getHistoryStorageName(item?.dest_storage) }}
                </span>
                <p>
                  <span class="transfer-history-mobile-record__path-dir">{{ splitHistoryPath(item.dest).dir }}</span
                  ><span
                    class="transfer-history-mobile-record__path-file transfer-history-mobile-record__path-file--dest"
                    >{{ splitHistoryPath(item.dest).file }}</span
                  >
                </p>
              </div>
              <template v-if="isMobilePathExpanded(item) && shouldShowCloudPath(item)">
                <div
                  class="transfer-history-mobile-record__path-arrow transfer-history-mobile-record__path-arrow--cloud"
                >
                  <VIcon icon="mdi-arrow-down" size="14" />
                </div>
                <div
                  class="transfer-history-mobile-record__path-row transfer-history-mobile-record__path-row--cloud transfer-history-mobile-record__path-row--copyable"
                >
                  <span class="transfer-history-mobile-record__storage transfer-history-mobile-record__storage--cloud">
                    <VIcon icon="mdi-cloud-outline" size="12" class="transfer-history-mobile-record__storage-icon" />
                    {{ t('transferHistory.cloudPathLabel') }}
                  </span>
                  <p>
                    <span class="transfer-history-mobile-record__path-dir">{{
                      splitHistoryPath(item.cloud_path).dir
                    }}</span
                    ><span
                      class="transfer-history-mobile-record__path-file transfer-history-mobile-record__path-file--cloud"
                      >{{ splitHistoryPath(item.cloud_path).file }}</span
                    >
                  </p>
                  <button
                    type="button"
                    class="transfer-history-mobile-record__copy-btn transfer-history-mobile-record__copy-btn--cloud"
                    :title="t('transferHistory.copyPath')"
                    :aria-label="t('transferHistory.copyPath')"
                    @click.stop="copyHistoryPath(item.cloud_path)"
                  >
                    <VIcon icon="mdi-content-copy" size="14" />
                  </button>
                </div>
              </template>
              <template v-if="isMobilePathExpanded(item) && item?.strm_path">
                <div
                  class="transfer-history-mobile-record__path-arrow transfer-history-mobile-record__path-arrow--strm"
                >
                  <VIcon icon="mdi-arrow-down" size="14" />
                </div>
                <div
                  class="transfer-history-mobile-record__path-row transfer-history-mobile-record__path-row--strm transfer-history-mobile-record__path-row--copyable"
                >
                  <span class="transfer-history-mobile-record__storage transfer-history-mobile-record__storage--strm">
                    <VIcon
                      icon="mdi-view-grid-outline"
                      size="12"
                      class="transfer-history-mobile-record__storage-icon"
                    />
                    {{ t('transferHistory.strmPathLabel') }}
                  </span>
                  <p>
                    <span class="transfer-history-mobile-record__path-dir">{{
                      splitHistoryPath(item.strm_path).dir
                    }}</span
                    ><span
                      class="transfer-history-mobile-record__path-file transfer-history-mobile-record__path-file--strm"
                      >{{ splitHistoryPath(item.strm_path).file }}</span
                    >
                  </p>
                  <button
                    type="button"
                    class="transfer-history-mobile-record__copy-btn transfer-history-mobile-record__copy-btn--strm"
                    :title="t('transferHistory.copyPath')"
                    :aria-label="t('transferHistory.copyPath')"
                    @click.stop="copyHistoryPath(item.strm_path)"
                  >
                    <VIcon icon="mdi-content-copy" size="14" />
                  </button>
                </div>
              </template>
              <div v-if="hasMobileExtraPaths(item)" class="transfer-history-mobile-record__extra-toggle">
                <div class="transfer-history-mobile-record__extra-badges">
                  <span
                    v-if="!isMobilePathExpanded(item) && shouldShowCloudPath(item)"
                    class="transfer-history-mobile-record__storage transfer-history-mobile-record__storage--cloud"
                  >
                    <VIcon icon="mdi-cloud-outline" size="11" class="transfer-history-mobile-record__storage-icon" />
                    {{ t('transferHistory.cloudPathLabel') }}
                  </span>
                  <span
                    v-if="!isMobilePathExpanded(item) && item?.strm_path"
                    class="transfer-history-mobile-record__storage transfer-history-mobile-record__storage--strm"
                  >
                    <VIcon
                      icon="mdi-view-grid-outline"
                      size="11"
                      class="transfer-history-mobile-record__storage-icon"
                    />
                    {{ t('transferHistory.strmPathLabel') }}
                  </span>
                </div>
                <VIcon
                  :icon="isMobilePathExpanded(item) ? 'mdi-chevron-up' : 'mdi-chevron-down'"
                  size="16"
                  class="transfer-history-mobile-record__extra-chevron"
                />
              </div>
            </div>

            <div v-if="!item?.status && item?.errmsg" class="transfer-history-mobile-record__error">
              <VIcon icon="mdi-alert-circle" size="16" />
              <span>{{ item.errmsg }}</span>
            </div>

            <footer class="transfer-history-mobile-record__meta">
              <VChip
                class="transfer-history-mobile-record__status"
                variant="tonal"
                :color="getHistoryStatusColor(item)"
                size="x-small"
                label
              >
                {{ getHistoryStatusText(item) }}
              </VChip>
              <VChip
                class="transfer-history-mobile-record__mode"
                variant="tonal"
                color="secondary"
                size="x-small"
                label
              >
                {{ TransferDict[item?.mode ?? ''] || t('common.unknown') }}
              </VChip>
              <span class="transfer-history-mobile-record__size">{{
                formatFileSize(item?.src_fileitem?.size || 0)
              }}</span>
              <span class="transfer-history-mobile-record__dot">·</span>
              <span v-if="item?.date" class="transfer-history-mobile-record__date">{{
                getHistoryDateText(item.date)
              }}</span>
            </footer>
          </article>
        </template>
      </ProgressiveCardGrid>
    </VInfiniteScroll>

    <div v-if="mobileDataList.length === 0 && isRefreshed && !mobileLoading" class="transfer-history-mobile-empty">
      <VIcon icon="mdi-history" size="32" />
      <span>{{ t('transferHistory.noData') }}</span>
    </div>
  </section>
</template>

<style lang="scss" scoped>
/* stylelint-disable selector-pseudo-class-no-unknown */

/* ===== 桌面端整理记录顶部工具栏 ===== */
.transfer-history-card {
  overflow: hidden;
  border: 1px solid var(--mp-border-card);
  border-radius: 12px !important;
}

.transfer-history-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  padding: 10px 16px;
  border-block-end: 1px solid var(--mp-border-subtle);
  gap: 12px;
  min-block-size: 54px;
}

.transfer-history-toolbar__left {
  display: flex;
  flex: 1 1 240px;
  align-items: center;
  max-inline-size: 320px;
  min-inline-size: 200px;
}

.transfer-history-search {
  inline-size: 100%;
}

.transfer-history-search :deep(.v-field) {
  border-radius: 8px;
  font-size: 13px;
}

.transfer-history-toolbar__actions {
  display: flex;
  flex: 0 1 auto;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

.transfer-history-card--compact .transfer-history-toolbar {
  padding: 8px 14px;
  gap: 10px;
}

.transfer-history-card--compact .transfer-history-toolbar__left {
  flex: 1 1 200px;
  max-inline-size: 280px;
}

.transfer-history-card--compact .transfer-history-toolbar__actions {
  gap: 6px;
}

.history-selected-badge {
  display: inline-flex;
  align-items: center;
  padding: 3px 9px;
  border: none;
  border-radius: 6px;
  background: var(--mp-tile-bg);
  color: rgba(var(--v-theme-on-surface), 0.78);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.4;
}

.history-toolbar-more-btn {
  block-size: 32px !important;
  inline-size: 32px !important;
  min-inline-size: 32px !important;
}

.history-clear-selection-btn {
  font-size: 12px !important;
  min-inline-size: 0 !important;
  padding-inline: 8px !important;
}

/* ===== 桌面端数据表格与路径展示 ===== */
:deep(.v-table th) {
  color: rgba(var(--v-theme-on-surface), 0.62) !important;
  font-size: 12px !important;
  font-weight: 600 !important;
  padding-inline: 8px !important;
  white-space: nowrap;
}

:deep(.v-table__wrapper) {
  overflow-x: auto;
  border-radius: 0;
}

:deep(.v-table tbody td.v-data-table__td),
:deep(.v-table tbody tr.history-group-row > td) {
  padding-block: 8px !important;
  padding-inline: 8px !important;
  white-space: nowrap;
}

/* 空数据与首次加载态：移除多余占位行、边框与滚动条，让提示在整片画布正中央居中 */
.transfer-history-table--empty :deep(.v-table__wrapper) {
  overflow: hidden;
}

.transfer-history-table--empty :deep(.v-table__wrapper > table) {
  block-size: 100%;
}

.transfer-history-table--empty :deep(.v-table__wrapper > table > tbody > tr:not([class])) {
  display: none;
}

.transfer-history-table--empty :deep(.v-table__wrapper > table > tbody > tr.v-data-table-rows-no-data),
.transfer-history-table--empty :deep(.v-table__wrapper > table > tbody > tr.v-data-table-rows-loading) {
  block-size: 100%;
}

.transfer-history-table--empty :deep(.v-table__wrapper > table > tbody > tr.v-data-table-rows-no-data > td),
.transfer-history-table--empty :deep(.v-table__wrapper > table > tbody > tr.v-data-table-rows-loading > td) {
  padding: 0 !important;
  border-block-end: 0 !important;
  block-size: 100%;
  vertical-align: middle;
}

/* 锁定桌面端标题列宽，避免长短标题切换或虚拟滚动时造成列宽抖动与左右不齐 */
:deep(.v-table thead th.history-title-th),
:deep(.v-table tbody td.history-title-td) {
  inline-size: 16.5rem;
  max-inline-size: 16.5rem;
  min-inline-size: 16.5rem;
}

.transfer-history-card--compact :deep(.v-table thead th.history-title-th),
.transfer-history-card--compact :deep(.v-table tbody td.history-title-td) {
  inline-size: 14.5rem;
  max-inline-size: 14.5rem;
  min-inline-size: 14.5rem;
}

.transfer-history-card--compact :deep(.v-table thead th.history-title-th--grouped),
.transfer-history-card--compact :deep(.v-table tbody td.history-title-td--grouped),
:deep(.v-table thead th.history-title-th--grouped),
:deep(.v-table tbody td.history-title-td--grouped) {
  inline-size: 10rem;
  max-inline-size: 10rem;
  min-inline-size: 10rem;
}

:deep(.v-table tbody td.history-path-td) {
  inline-size: 100%;
  max-inline-size: 0;
  white-space: normal !important;
}

.transfer-history-table--compact :deep(tbody td.history-compact-meta-td) {
  inline-size: 160px;
  max-inline-size: 168px;
  min-inline-size: 148px;
}

.history-group-row td {
  background: rgba(var(--v-theme-on-surface), 0.02);
}

.history-group-header {
  display: flex;
  align-items: center;
  gap: 8px;
  min-inline-size: 0;
  padding-block: 4px;
}

.history-group-title {
  overflow: hidden;
  min-inline-size: 0;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.history-group-count {
  flex-shrink: 0;
  padding: 1px 7px;
  border-radius: 999px;
  background: rgba(var(--v-theme-on-surface), 0.06);
  color: rgba(var(--v-theme-on-surface), 0.62);
  font-size: 11.5px;
  font-weight: 500;
}

.history-title-cell {
  display: flex;
  align-items: center;
  gap: 10px;
  inline-size: 100%;
  min-inline-size: 0;
}

.history-title-icon {
  display: inline-flex;
  flex: 0 0 30px;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--mp-border-subtle);
  border-radius: 8px;
  background: var(--mp-item-bg, rgba(var(--v-theme-on-surface), 0.04));
  block-size: 30px;
  color: rgba(var(--v-theme-on-surface), 0.72);
  inline-size: 30px;
}

.history-title-copy {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 2px;
  min-inline-size: 0;
}

.history-title-primary {
  display: block;
  overflow: hidden;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.38;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.history-title-meta {
  display: flex;
  align-items: center;
  gap: 5px;
  line-height: 1.35;
  min-inline-size: 0;
}

.history-title-episode {
  flex-shrink: 0;
  color: rgba(var(--v-theme-on-surface), 0.76);
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  font-weight: 500;
  white-space: nowrap;
}

.history-title-dot {
  flex-shrink: 0;
  color: rgba(var(--v-theme-on-surface), 0.36);
  font-size: 11px;
}

.history-title-category {
  overflow: hidden;
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  font-size: 11.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 窄桌面（<1440px）适度收紧标题图标与间距，保持单行截断与整行垂直居中对齐 */
.transfer-history-card--compact .history-title-cell {
  gap: 8px;
}

.transfer-history-card--compact .history-title-icon {
  flex: 0 0 28px;
  border-radius: 7px;
  block-size: 28px;
  inline-size: 28px;
}

/* 双行结构化路径组件：自然换行完整展示文件名，目录前缀弱化、文件名高对比突出 */
.history-paths {
  display: flex;
  flex-direction: column;
  gap: 4px;
  inline-size: 100%;
  max-inline-size: 100%;
  min-inline-size: 0;
  padding-block: 1px;
}

.history-paths__row {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  min-inline-size: 0;
}

.history-paths__arrow {
  flex-shrink: 0;
  color: rgba(var(--v-theme-on-surface), 0.44);
  margin-block-start: 2px;
}

.history-storage-badge {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  padding: 1px 6px;
  border: none;
  border-radius: 5px;
  background: var(--mp-tile-bg);
  color: rgba(var(--v-theme-on-surface), 0.72);
  font-size: 11px;
  font-weight: 500;
  line-height: 1.4;
  margin-block-start: 1px;
  white-space: nowrap;
}

.history-paths__src,
.history-paths__dest,
.history-paths__cloud,
.history-paths__strm {
  flex: 1 1 auto;
  font-size: 12px;
  line-height: 1.4;
  min-inline-size: 0;
  overflow-wrap: anywhere;
  white-space: normal;
  word-break: break-word;
}

.history-paths__arrow--strm {
  color: rgba(var(--v-theme-secondary), 0.72);
}

.history-paths__arrow--cloud {
  color: rgba(var(--v-theme-info), 0.72);
}

.history-storage-badge__icon {
  margin-inline-end: 3px;
}

.history-storage-badge--strm {
  background: rgba(var(--v-theme-secondary), 0.12);
  color: rgb(var(--v-theme-secondary));
}

.history-storage-badge--cloud {
  background: rgba(var(--v-theme-info), 0.12);
  color: rgb(var(--v-theme-info));
}

.history-paths__dir {
  color: rgba(var(--v-theme-on-surface), 0.48);
}

.history-paths__file {
  color: rgba(var(--v-theme-on-surface), 0.8);
}

.history-paths__file--dest {
  color: rgba(var(--v-theme-on-surface), 0.96);
  font-weight: 500;
}

.history-paths__file--strm {
  color: rgb(var(--v-theme-secondary));
  font-weight: 500;
}

.history-paths__file--cloud {
  color: rgb(var(--v-theme-info));
  font-weight: 500;
}

.history-path-copy-btn {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  border-radius: 5px;
  background: transparent;
  block-size: 20px;
  color: rgba(var(--v-theme-on-surface), 0.48);
  cursor: pointer;
  inline-size: 20px;
  margin-block-start: 1px;
  transition:
    background-color 0.15s ease,
    color 0.15s ease;
}

.history-path-copy-btn--strm:hover {
  background: rgba(var(--v-theme-secondary), 0.12);
  color: rgb(var(--v-theme-secondary));
}

.history-path-copy-btn--cloud:hover {
  background: rgba(var(--v-theme-info), 0.12);
  color: rgb(var(--v-theme-info));
}

/* 转移方式与状态 22px 小胶囊 */
.history-pill {
  border-radius: 6px !important;
  block-size: 22px !important;
  font-size: 11.5px !important;
  font-weight: 500 !important;
  padding-inline: 8px !important;
}

.history-pill--clickable {
  cursor: help;
}

.history-meta-text {
  color: rgba(var(--v-theme-on-surface), 0.66);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

/* 窄桌面紧凑合并详情列：状态+转移方式与大小+紧凑时间双行排版 */
.history-compact-meta {
  display: flex;
  flex-direction: column;
  gap: 5px;
  inline-size: 156px;
  max-inline-size: 164px;
  min-inline-size: 148px;
}

.history-compact-meta__top {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 5px;
}

.history-compact-meta__bottom {
  display: flex;
  align-items: center;
  gap: 4px;
  min-inline-size: 0;
  white-space: nowrap;
}

.history-compact-meta__dot {
  color: rgba(var(--v-theme-on-surface), 0.36);
  font-size: 11px;
}

.history-compact-meta__date {
  overflow: hidden;
  text-overflow: ellipsis;
}

.history-row-menu-btn {
  border-radius: 6px !important;
  block-size: 28px !important;
  color: rgba(var(--v-theme-on-surface), 0.6) !important;
  inline-size: 28px !important;
  min-inline-size: 28px !important;
}

.history-row-menu-btn:hover {
  background: rgba(var(--v-theme-on-surface), 0.06) !important;
  color: rgb(var(--v-theme-on-surface)) !important;
}

.history-empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 48px 16px;
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  font-size: 13.5px;
  gap: 10px;
}

.history-empty-state__icon {
  color: rgba(var(--v-theme-on-surface), 0.34);
}

.history-empty-state__title {
  color: rgba(var(--v-theme-on-surface), 0.72);
  font-size: 13.5px;
  font-weight: 500;
}

.history-empty-state__action {
  margin-block-start: 4px;
}

/* 底部分页栏 */
.transfer-history-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  padding: 8px 16px;
  border-block-start: 1px solid var(--mp-border-subtle);
  gap: 12px;
}

.transfer-history-footer__left {
  display: flex;
  align-items: center;
  gap: 12px;
}

.transfer-history-footer__select {
  inline-size: 96px;
  max-inline-size: 96px;
}

.transfer-history-footer__select :deep(.v-field) {
  border-radius: 7px;
  font-size: 12.5px;
  min-block-size: 30px !important;
}

.transfer-history-footer__select :deep(.v-field__input) {
  min-block-size: 30px !important;
  padding-block: 0 !important;
}

.transfer-history-pagination__info {
  color: rgba(var(--v-theme-on-surface), 0.62);
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.transfer-history-mobile-page {
  --transfer-history-mobile-muted-bg: rgba(var(--v-theme-on-surface), 0.03);
  --transfer-history-mobile-border: var(--mp-border-card);
  --transfer-history-mobile-storage-width: 4.4rem;

  display: flex;
  flex-direction: column;
  gap: 10px;
  min-block-size: 100%;
  padding-block: 4px 16px;
  padding-inline: 2px;
}

.transfer-history-mobile-titlebar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.transfer-history-mobile-title {
  flex: 1;
  min-inline-size: 0;
}

.transfer-history-mobile-actions {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
}

.transfer-history-mobile-action-btn {
  border: 1px solid var(--mp-border-subtle) !important;
  border-radius: 8px !important;
  background: rgba(var(--v-theme-on-surface), 0.03) !important;
  block-size: 34px !important;
  inline-size: 34px !important;
  min-inline-size: 34px !important;
}

.transfer-history-mobile-action-btn.is-active {
  border-color: rgba(var(--v-theme-primary), 0.35) !important;
  background: rgba(var(--v-theme-primary), 0.12) !important;
}

.transfer-history-mobile-titlebar__batch {
  flex: 0 0 auto;
}

.transfer-history-mobile-title :deep(h2) {
  font-size: 18px;
  font-weight: 600;
  line-height: 1.35;
}

.transfer-history-mobile-search {
  min-inline-size: 0;
}

.transfer-history-mobile-search :deep(.v-field) {
  border-radius: 8px;
  background: rgb(var(--v-theme-surface));
  font-size: 13px;
  min-block-size: 38px;
}

.transfer-history-mobile-search :deep(.v-field__input) {
  font-size: 13px;
  min-block-size: 38px;
  padding-block: 0;
}

.transfer-history-mobile-scroll {
  overflow: visible !important;
  min-block-size: 22rem;
}

.transfer-history-mobile-scroll :deep(.v-infinite-scroll__container),
.transfer-history-mobile-scroll :deep(.progressive-card-grid),
.transfer-history-mobile-scroll :deep(.progressive-card-grid__track) {
  overflow: visible !important;
}

.transfer-history-mobile-scroll :deep(.v-infinite-scroll__side) {
  padding-block: 0.75rem;
}

.transfer-history-mobile-state,
.transfer-history-mobile-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
}

.transfer-history-mobile-state {
  min-block-size: 4rem;
}

.transfer-history-mobile-empty {
  flex-direction: column;
  gap: 0.75rem;
  min-block-size: 18rem;
}

.transfer-history-mobile-record {
  overflow: hidden;
  border: 1px solid var(--transfer-history-mobile-border);
  border-radius: 12px;
  background: rgb(var(--v-theme-surface));
}

.transfer-history-mobile-record--batch {
  cursor: pointer;
}

.transfer-history-mobile-record--selected {
  border-color: rgb(var(--v-theme-primary));
  outline: 1px solid rgb(var(--v-theme-primary));
  outline-offset: -1px;
}

.transfer-history-mobile-record__header {
  display: grid;
  align-items: center;
  gap: 10px;
  grid-template-columns: 3rem minmax(0, 1fr) 2rem;
  padding: 11px 12px;
}

.transfer-history-mobile-record__poster-wrapper {
  position: relative;
  overflow: hidden;
  border: 1px solid var(--mp-border-subtle);
  border-radius: 8px;
  background: var(--transfer-history-mobile-muted-bg);
  block-size: 4.35rem;
  inline-size: 3rem;
}

.transfer-history-mobile-record__poster {
  inline-size: 100%;
  block-size: 100%;
  border-radius: 7px;
}

.transfer-history-mobile-record__poster :deep(.v-img__img) {
  transition: opacity 0.2s ease;
}

.transfer-history-mobile-record__poster-skeleton {
  inline-size: 100%;
  block-size: 100%;
}

.transfer-history-mobile-record__poster-skeleton :deep(.v-skeleton-loader) {
  inline-size: 100%;
  block-size: 100%;
}

.transfer-history-mobile-record__poster-fallback {
  inline-size: 100%;
  block-size: 100%;
}

.transfer-history-mobile-record__poster-type {
  position: absolute;
  inset-block-end: 3px;
  inset-inline-start: 3px;
  padding: 2px;
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.62);
  color: rgb(255, 255, 255);
}

.transfer-history-mobile-record__heading {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-inline-size: 0;
}

.transfer-history-mobile-record__title {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  color: rgb(var(--v-theme-on-surface));
  font-size: 14.5px;
  font-weight: 600;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  line-height: 1.35;
  overflow-wrap: anywhere;
  word-break: normal;
}

.transfer-history-mobile-record__subtitle {
  overflow: hidden;
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.transfer-history-mobile-record__menu {
  border-radius: 7px !important;
  block-size: 32px !important;
  color: rgba(var(--v-theme-on-surface), 0.66) !important;
  inline-size: 32px !important;
  min-inline-size: 32px !important;
  place-self: start end;
}

.transfer-history-mobile-record__checkbox {
  place-self: start end;
  margin-block-start: -0.25rem;
  margin-inline-end: -0.25rem;
}

.transfer-history-mobile-record__checkbox :deep(.v-selection-control) {
  min-block-size: 2rem;
}

.transfer-history-mobile-record__paths {
  display: grid;
  border: 0;
  background: var(--transfer-history-mobile-muted-bg);
  border-block-start: 1px solid var(--mp-border-subtle);
  color: inherit;
  cursor: pointer;
  gap: 5px;
  grid-template-columns: 1fr;
  inline-size: 100%;
  padding: 10px 12px;
  text-align: start;
}

.transfer-history-mobile-record__paths:focus-visible {
  outline-offset: -2px;
}

.transfer-history-mobile-record__path-row {
  display: grid;
  align-items: start;
  gap: 8px;
  grid-template-columns: var(--transfer-history-mobile-storage-width) minmax(0, 1fr);
}

.transfer-history-mobile-record__path-row--copyable {
  grid-template-columns: var(--transfer-history-mobile-storage-width) minmax(0, 1fr) 26px;
}

.transfer-history-mobile-record__path-arrow {
  display: flex;
  align-items: center;
  justify-content: center;
  color: rgba(var(--v-theme-on-surface), 0.42);
  inline-size: var(--transfer-history-mobile-storage-width);
  margin-block: -2px;
}

.transfer-history-mobile-record__path-arrow--strm {
  color: rgba(var(--v-theme-secondary), 0.72);
}

.transfer-history-mobile-record__path-arrow--cloud {
  color: rgba(var(--v-theme-info), 0.72);
}

.transfer-history-mobile-record__storage {
  display: inline-flex;
  overflow: hidden;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 6px;
  background: var(--mp-tile-bg);
  color: rgba(var(--v-theme-on-surface), 0.72);
  font-size: 11px;
  font-weight: 500;
  line-height: 1.35;
  margin-block-start: 1px;
  max-inline-size: 100%;
  min-block-size: 22px;
  padding-inline: 6px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.transfer-history-mobile-record__storage-icon {
  flex-shrink: 0;
  margin-inline-end: 3px;
}

.transfer-history-mobile-record__storage--dest {
  background: rgba(var(--v-theme-primary), 0.1);
  color: rgb(var(--v-theme-primary));
}

.transfer-history-mobile-record__storage--strm {
  background: rgba(var(--v-theme-secondary), 0.12);
  color: rgb(var(--v-theme-secondary));
}

.transfer-history-mobile-record__storage--cloud {
  background: rgba(var(--v-theme-info), 0.12);
  color: rgb(var(--v-theme-info));
}

.transfer-history-mobile-record__path-row p {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.4;
  min-inline-size: 0;
  overflow-wrap: anywhere;
  word-break: normal;
}

.transfer-history-mobile-record__path-dir {
  display: block;
  overflow: hidden;
  color: rgba(var(--v-theme-on-surface), 0.48);
  font-size: 11.5px;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.transfer-history-mobile-record__path-file {
  display: block;
  color: rgba(var(--v-theme-on-surface), 0.8);
  font-weight: 500;
  white-space: normal;
}

.transfer-history-mobile-record__path-file--dest {
  color: rgb(var(--v-theme-on-surface));
  font-weight: 600;
}

.transfer-history-mobile-record__path-file--strm {
  color: rgb(var(--v-theme-secondary));
  font-weight: 600;
}

.transfer-history-mobile-record__path-file--cloud {
  color: rgb(var(--v-theme-info));
  font-weight: 600;
}

.transfer-history-mobile-record__copy-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: var(--mp-tile-bg);
  block-size: 24px;
  color: rgba(var(--v-theme-on-surface), 0.62);
  cursor: pointer;
  inline-size: 26px;
  margin-block-start: 1px;
  transition:
    background-color 0.15s ease,
    color 0.15s ease;
}

.transfer-history-mobile-record__copy-btn--strm {
  background: rgba(var(--v-theme-secondary), 0.1);
  color: rgb(var(--v-theme-secondary));
}

.transfer-history-mobile-record__copy-btn--cloud {
  background: rgba(var(--v-theme-info), 0.1);
  color: rgb(var(--v-theme-info));
}

.transfer-history-mobile-record__paths--expanded .transfer-history-mobile-record__path-dir {
  overflow: visible;
  text-overflow: clip;
  white-space: normal;
}

.transfer-history-mobile-record__extra-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-block-start: 1px solid var(--mp-hairline);
  gap: 8px;
  margin-block-start: 3px;
  padding-block-start: 6px;
}

.transfer-history-mobile-record__extra-badges {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.transfer-history-mobile-record__extra-chevron {
  flex-shrink: 0;
  color: rgba(var(--v-theme-on-surface), 0.48);
  margin-inline-start: auto;
}

.transfer-history-mobile-record__error {
  display: flex;
  align-items: flex-start;
  border: 1px solid rgba(var(--v-theme-error), 0.22);
  border-radius: 8px;
  background: rgba(var(--v-theme-error), 0.07);
  color: rgb(var(--v-theme-error));
  font-size: 12px;
  font-weight: 500;
  gap: 6px;
  line-height: 1.45;
  margin: 8px 12px 0;
  overflow-wrap: anywhere;
  padding: 7px 10px;
  word-break: normal;
}

.transfer-history-mobile-record__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  border-block-start: 1px solid var(--mp-border-subtle);
  padding: 8px 12px;
  min-inline-size: 0;
}

.transfer-history-mobile-record__status,
.transfer-history-mobile-record__mode {
  border-radius: 6px !important;
  block-size: 22px !important;
  font-size: 11.5px !important;
  font-weight: 500 !important;
  padding-inline: 7px !important;
}

.transfer-history-mobile-record__meta > span {
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  line-height: 1.35;
  white-space: nowrap;
}

.transfer-history-mobile-record__size {
  margin-inline-start: auto;
}

.transfer-history-mobile-record__dot {
  color: rgba(var(--v-theme-on-surface), 0.36) !important;
}

.transfer-history-mobile-record__date {
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
