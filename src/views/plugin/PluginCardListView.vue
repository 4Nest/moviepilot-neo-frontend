<script lang="ts" setup>
import { useToast } from 'vue-toastification'
import api from '@/api'
import { getPluginRatings as getPluginRatingSnapshot } from '@/api/pluginRating'
import type { ApiResponse, Plugin, PluginRating } from '@/api/types'
import NoDataFound from '@/components/states/NoDataFound.vue'
import { getPluginTabs } from '@/router/i18n-menu'
import { useI18n } from '@/composables/useChineseText'
import PluginMixedSortCard from '@/components/cards/PluginMixedSortCard.vue'
import ProgressiveCardGrid from '@/components/misc/ProgressiveCardGrid.vue'
import { useDynamicHeaderTab } from '@/composables/useDynamicHeaderTab'
import { useTabWindowMotion } from '@/composables/useTabWindowMotion'
import { useKeepAliveRefresh, type KeepAliveRefreshContext } from '@/composables/useKeepAliveRefresh'
import { openSharedDialog } from '@/composables/useSharedDialog'
import { useConfirm } from '@/composables/useConfirm'
import { usePluginSidebarNavStore } from '@/stores'

// 国际化
const { t } = useI18n()
const createConfirm = useConfirm()

const route = useRoute()
const ownerRoutePath = route.path || '/plugins'
const isViewActive = ref(true)
const pluginSidebarNavStore = usePluginSidebarNavStore()

/** 用户保存的插件与文件夹混合顺序。 */
interface PluginOrderItem {
  id: string
  type: 'folder' | 'plugin'
  order: number
}

/** 插件文件夹的成员和展示配置。 */
interface PluginFolderConfig {
  plugins: string[]
  order: number
  background: string
  icon: string
  color: string
  gradient: string
  showIcon: boolean
}

type PluginFolderEntry = PluginFolderConfig | string[]
type PluginFolderMap = Record<string, PluginFolderEntry>
type PluginSortKey = 'count' | 'average_rating' | 'plugin_name' | 'plugin_author' | 'repo_url' | 'add_time'

// 市场卡片、拖拽排序和市场设置只在对应标签/操作中需要，延迟到真正使用时加载。
const Draggable = defineAsyncComponent(() => import('vuedraggable').then(module => module.default))
const PluginAppCard = defineAsyncComponent(() => import('@/components/cards/PluginAppCard.vue'))
const PluginFolderCreateDialog = defineAsyncComponent(() => import('@/components/dialog/PluginFolderCreateDialog.vue'))
const PluginMarketSettingDialog = defineAsyncComponent(
  () => import('@/components/dialog/PluginMarketSettingDialog.vue'),
)
const ProgressDialog = defineAsyncComponent(() => import('@/components/dialog/ProgressDialog.vue'))
const PluginSearchDialog = defineAsyncComponent(() => import('@/components/dialog/PluginSearchDialog.vue'))

// 当前标签
const activeTab = ref('installed')
const sortMode = ref(false)

// 插件过滤条件
const installedFilter = ref<string | null>(null)

// 有新版本过滤条件
const hasUpdateFilter = ref(false)

// 已启用过滤条件
const enabledFilter = ref(false)

// 当前是否存在激活的已安装插件筛选条件
const hasInstalledActiveFilter = computed(() =>
  Boolean((installedFilter.value ?? '') || hasUpdateFilter.value || enabledFilter.value),
)

watch(hasInstalledActiveFilter, active => {
  if (active && sortMode.value) {
    sortMode.value = false
  }
})

// 获取插件标签页
const pluginTabs = computed(() => getPluginTabs(t))
const { windowMotionClasses } = useTabWindowMotion(
  activeTab,
  computed(() => pluginTabs.value.map(item => item.tab)),
)

// 本地插件来源显示名称
const localRepoLabel = computed(() => t('plugin.local'))

// 使用动态标签页
const { registerHeaderTab } = useDynamicHeaderTab()

// 注册动态标签页（在setup顶层立即执行）
registerHeaderTab({
  items: pluginTabs,
  modelValue: activeTab,
  appendButtons: [
    {
      icon: 'mdi-arrow-left',
      variant: 'text',
      color: undefined,
      class: 'settings-icon-button',

      action: () => {
        backToMain()
      },
      show: computed(() => activeTab.value === 'installed' && !!currentFolder.value),
    },
    {
      icon: 'mdi-filter-multiple-outline',
      variant: 'text',
      color: computed(() => (hasInstalledActiveFilter.value ? 'primary' : '')),
      class: 'settings-icon-button',
      dataAttr: 'installed-filter-btn',

      action: () => {
        filterInstalledPluginDialog.value = true
      },
      show: computed(() => activeTab.value === 'installed'),
    },
    {
      icon: 'mdi-sort-variant',
      variant: 'text',
      color: computed(() => (sortMode.value ? 'primary' : '')),
      disabled: hasInstalledActiveFilter,
      class: 'settings-icon-button',

      action: () => {
        if (hasInstalledActiveFilter.value) return
        sortMode.value = !sortMode.value
      },
      show: computed(() => activeTab.value === 'installed'),
    },
    {
      icon: 'mdi-filter-multiple-outline',
      variant: 'text',
      color: computed(() => (filterMarketPluginDialog.value || !isFilterFormEmpty.value ? 'primary' : '')),
      class: 'settings-icon-button',
      dataAttr: 'market-filter-btn',

      action: () => {
        filterMarketPluginDialog.value = !filterMarketPluginDialog.value
      },
      show: computed(() => activeTab.value === 'market'),
    },
    {
      icon: 'mdi-refresh',
      variant: 'text',
      color: undefined,
      class: 'settings-icon-button',
      loading: computed(() => isMarketRefreshing.value),

      action: () => {
        refreshMarket()
      },
      show: computed(() => activeTab.value === 'market'),
    },
    {
      title: t('dialog.pluginMarketSetting.title'),
      label: t('dialog.pluginMarketSetting.title'),
      icon: 'mdi-store-cog',
      variant: 'tonal',
      testId: 'plugin-market-setting-btn',

      action: () => {
        openMarketSettingDialog()
      },
      show: computed(() => isRefreshed.value && showMarketSettingAction.value),
    },
    {
      title: t('plugin.newFolder'),
      label: t('plugin.newFolder'),
      icon: 'mdi-folder-plus',
      variant: 'tonal',
      testId: 'plugin-new-folder-btn',

      action: () => {
        showNewFolderDialog()
      },
      show: computed(() => isRefreshed.value && showNewFolderAction.value),
    },
    {
      title: t('plugin.searchPlugins'),
      label: t('plugin.searchPlugins'),
      icon: 'mdi-magnify',
      color: 'primary',
      variant: 'flat',
      testId: 'plugin-search-btn',

      action: () => {
        openPluginSearchDialog()
      },
      show: computed(() => isRefreshed.value && showSearchAction.value),
    },
  ],
})

// 插件ID参数
const pluginId = ref(route.query.id)

// 当前排序字段
const activeSort = ref<PluginSortKey | null>(null)

// 插件顺序配置
const orderConfig = ref<PluginOrderItem[]>([])

// 排序选项
const sortOptions = computed<{ title: string; value: PluginSortKey }[]>(() => [
  { title: t('plugin.sort.popular'), value: 'count' },
  { title: t('plugin.sort.rating'), value: 'average_rating' },
  { title: t('plugin.sort.name'), value: 'plugin_name' },
  { title: t('plugin.sort.author'), value: 'plugin_author' },
  { title: t('plugin.sort.repository'), value: 'repo_url' },
  { title: t('plugin.sort.latest'), value: 'add_time' },
])

// 已安装插件列表
const dataList = ref<Plugin[]>([])

// 计算已安装插件的名称列表
const installedPluginNames = computed(() => {
  return dataList.value.map(item => item.plugin_name)
})

// 过滤后的已安装插件列表
const filteredDataList = ref<Plugin[]>([])

// 未安装插件列表
const uninstalledList = ref<Plugin[]>([])

// 插件市场插件列表
const marketList = ref<Plugin[]>([])

// 排序后的未安装插件列表
const sortedUninstalledList = ref<Plugin[]>([])

// 显示的未安装插件列表
const displayUninstalledList = ref<Plugin[]>([])

// 插件市场无限滚动重建键：筛选或排序重置列表时重建 VInfiniteScroll，避免卡在 empty 终态
const marketScrollKey = ref(0)

// 是否刷新过
const isRefreshed = ref(false)

// 首次列表失败与真实空数组必须保持为不同状态，便于用户原地重试。
const installedLoadError = ref(false)

// APP市场是否加载完成
const isAppMarketLoaded = ref(false)

const marketLoadError = ref(false)

// 只复用当前页面最近 60 秒的完整市场清单；手动 force 刷新和安装状态变化仍重新查询。
const MARKET_CACHE_TTL = 60 * 1000
let marketFetchedAt = Number.NEGATIVE_INFINITY
let marketInstalledKey = ''

// APP市场窗口
const PluginAppDialog = ref(false)

// 插件安装统计
const PluginStatistics = ref<{ [key: string]: number }>({})

// 插件评分
const PluginRatings = ref<{ [key: string]: PluginRating }>({})

// 插件市场刷新状态
const isMarketRefreshing = ref(false)

// 每类远程快照独立管理 writer 代际，旧请求只能完成自身 Promise，不能覆盖新状态。
let installedWriterGeneration = 0
let marketWriterGeneration = 0
let ratingWriterGeneration = 0
let statisticWriterGeneration = 0

// 搜索关键字
const keyword = ref('')

// 每一个插件的动作标识
const pluginActions: Ref<{ [key: string]: boolean }> = ref({})

// 提示框
const $toast = useToast()

// 进度框文本
const progressText = ref(t('plugin.installingPlugin'))
let folderCreateDialogController: ReturnType<typeof openSharedDialog> | null = null
let progressDialogController: ReturnType<typeof openSharedDialog> | null = null
let searchDialogController: ReturnType<typeof openSharedDialog> | null = null

// 过滤表单
const filterForm = reactive({
  // 名称
  name: '' as string,
  // 作者
  author: [] as string[],
  // 标签
  label: [] as string[],
  // 插件库
  repo: [] as string[],
})

// 默认背景留空，由文件夹卡片遵循当前主题表面渲染
const defaultGradient = ''
// 默认文件夹图标
const defaultIcon = 'mdi-folder'
// 默认文件夹颜色（遵循当前主题主色）
const defaultColor = 'primary'

// 计算过滤表单是否全部为空
const isFilterFormEmpty = computed(() => {
  return (
    !(filterForm.name ?? '') &&
    filterForm.author.length === 0 &&
    filterForm.label.length === 0 &&
    filterForm.repo.length === 0
  )
})

// 收起插件市场页内筛选条。
function closeMarketFilterMenu() {
  filterMarketPluginDialog.value = false
}

// 切换插件市场排序项。
function selectMarketSort(value: PluginSortKey) {
  activeSort.value = value
}

// 切换插件市场多维筛选中的单个选项。
function toggleMarketFilterOption(field: 'author' | 'label' | 'repo', value: string) {
  const list = filterForm[field]
  const index = list.indexOf(value)
  if (index >= 0) {
    list.splice(index, 1)
  } else {
    list.push(value)
  }
}

// 重置插件市场筛选条件。
function resetMarketFilters() {
  filterForm.name = ''
  filterForm.author = []
  filterForm.label = []
  filterForm.repo = []
}

// 提交插件市场关键字过滤（保留筛选条展开便于连续组合筛选）。
function submitMarketNameFilter(event: KeyboardEvent) {
  if (event.isComposing) return
}

// 已安装插件过滤窗口
const filterInstalledPluginDialog = ref(false)

// 插件市场过滤窗口
const filterMarketPluginDialog = ref(false)

// 关闭已安装插件过滤菜单。
function closeInstalledFilterMenu() {
  filterInstalledPluginDialog.value = false
}

// 切换已启用插件过滤条件并关闭过滤菜单。
function toggleEnabledInstalledFilter() {
  enabledFilter.value = !enabledFilter.value
  closeInstalledFilterMenu()
}

// 切换有新版本插件过滤条件并关闭过滤菜单。
function toggleHasUpdateInstalledFilter() {
  hasUpdateFilter.value = !hasUpdateFilter.value
  closeInstalledFilterMenu()
}

// 提交已安装插件关键字过滤并关闭过滤菜单。
function submitInstalledNameFilter(event: KeyboardEvent) {
  if (event.isComposing) return
  closeInstalledFilterMenu()
}

// 作者过滤项
const authorFilterOptions = ref<string[]>([])
// 标签过滤项
const labelFilterOptions = ref<string[]>([])
// 插件库过滤项
const repoFilterOptions = ref<string[]>([])

// 插件文件夹配置
const pluginFolders = ref<PluginFolderMap>({})

// 文件夹排序
const folderOrder = ref<string[]>([])

// 当前查看的文件夹
const currentFolder = ref('')

// 新建文件夹对话框
// 新文件夹名称
const newFolderName = ref('')

const pluginByIdMap = computed(() => new Map(dataList.value.map(plugin => [plugin.id, plugin])))
const orderValueMap = computed(() => {
  const map = new Map<string, number>()

  orderConfig.value.forEach((item, index) => {
    map.set(`${item.type || 'plugin'}:${item.id}`, item.order ?? index)
  })

  return map
})

const folderedPluginIds = computed(() => {
  const pluginIds = new Set<string>()

  Object.values(pluginFolders.value).forEach(folderData => {
    const plugins = Array.isArray(folderData) ? folderData : folderData.plugins || []
    plugins.forEach((pluginId: string) => pluginIds.add(pluginId))
  })

  return pluginIds
})

const canDragSort = computed(() => sortMode.value && activeTab.value === 'installed' && !hasInstalledActiveFilter.value)
const shouldVirtualizeInstalledMainList = computed(() => !canDragSort.value && !currentFolder.value)
const shouldVirtualizeInstalledFolderList = computed(() => !canDragSort.value && !!currentFolder.value)
const installedScrollToIndex = computed(() => {
  if (canDragSort.value || currentFolder.value || !pluginId.value) {
    return undefined
  }

  const targetIndex = mixedSortList.value.findIndex(item => item.type === 'plugin' && item.id === pluginId.value)

  return targetIndex >= 0 ? targetIndex : undefined
})

// 组合判断已安装插件是否命中全部激活筛选条件（标准逻辑 AND）
function matchesInstalledPluginFilter(plugin: Plugin): boolean {
  if (hasUpdateFilter.value && !plugin.has_update) return false
  if (enabledFilter.value && !plugin.state) return false
  const filterKeyword = normalizeMarketText(installedFilter.value ?? '').toLowerCase()
  if (filterKeyword) {
    if (!normalizeMarketText(plugin.plugin_name).toLowerCase().includes(filterKeyword)) return false
  }
  return true
}

// 获取文件夹内筛选后的插件
const getFilteredFolderPlugins = (folderName: string) => {
  const folderData = pluginFolders.value[folderName]
  const folderPluginIds = Array.isArray(folderData) ? folderData : folderData?.plugins || []

  // 获取文件夹内的插件并应用筛选条件
  const folderPlugins: Plugin[] = []
  folderPluginIds.forEach((pluginId: string) => {
    const plugin = pluginByIdMap.value.get(pluginId)
    if (plugin) {
      folderPlugins.push(plugin)
    }
  })

  // 应用筛选条件
  return folderPlugins.filter(matchesInstalledPluginFilter)
}

// 显示的插件列表（考虑文件夹筛选）
const displayedPlugins = computed(() => {
  if (!currentFolder.value) {
    // 主列表：显示未归类的插件
    return filteredDataList.value.filter(plugin => !folderedPluginIds.value.has(plugin.id))
  } else {
    // 文件夹内：返回筛选后的插件
    return getFilteredFolderPlugins(currentFolder.value)
  }
})

// 混合排序项目类型
interface MixedSortItem {
  type: 'folder' | 'plugin'
  id: string
  data: Plugin | { name: string; pluginCount: number; config: Partial<PluginFolderConfig> }
  order: number
}

// 混合排序列表（包含文件夹和插件）
const mixedSortList = ref<MixedSortItem[]>([])

// 可拖拽的插件列表（文件夹内用）
const draggableFolderPlugins = ref<Plugin[]>([])

// 是否正在拖拽排序中
const isDraggingSortMode = ref(false)

// 显示的文件夹列表（按排序显示）
const displayedFolders = computed(() => {
  if (currentFolder.value) return [] // 在文件夹内不显示其他文件夹

  const folderNames = Object.keys(pluginFolders.value)

  // 按排序显示文件夹
  const sortedFolderNames = [...folderOrder.value].filter(name => folderNames.includes(name))
  // 添加不在排序中的新文件夹
  const unsortedFolders = folderNames.filter(name => !folderOrder.value.includes(name))
  sortedFolderNames.push(...unsortedFolders)

  return sortedFolderNames
    .map(folderName => {
      const folderData = pluginFolders.value[folderName]
      const config = Array.isArray(folderData) ? {} : folderData

      // 获取筛选后的插件数量
      const filteredPlugins = getFilteredFolderPlugins(folderName)

      return {
        name: folderName,
        pluginCount: filteredPlugins.length,
        config: config,
      }
    })
    .filter(folder => {
      // 当有筛选条件时，只显示包含筛选后插件的文件夹
      if (hasInstalledActiveFilter.value) {
        return folder.pluginCount > 0
      }
      return true
    })
})

// 更新混合排序列表
function updateMixedSortList() {
  if (isDraggingSortMode.value) return // 拖拽排序时跳过更新

  if (!currentFolder.value) {
    // 主列表：创建混合列表
    const items: MixedSortItem[] = []

    // 始终使用全局排序配置来创建混合列表
    const allItems: MixedSortItem[] = []

    // 添加文件夹项目
    displayedFolders.value.forEach(folder => {
      allItems.push({
        type: 'folder',
        id: folder.name,
        data: folder,
        order: orderValueMap.value.get(`folder:${folder.name}`) ?? 999,
      })
    })

    // 添加插件项目
    displayedPlugins.value.forEach(plugin => {
      allItems.push({
        type: 'plugin',
        id: plugin.id || '',
        data: plugin,
        order: orderValueMap.value.get(`plugin:${plugin.id}`) ?? 999,
      })
    })

    // 按order排序
    allItems.sort((a, b) => a.order - b.order)

    // 转换为MixedSortItem格式
    allItems.forEach((item, index) => {
      items.push({
        type: item.type,
        id: item.id,
        data: item.data,
        order: index,
      })
    })

    // 按order排序
    items.sort((a, b) => a.order - b.order)
    mixedSortList.value = items
  } else {
    // 文件夹内：只更新插件列表
    draggableFolderPlugins.value = [...displayedPlugins.value]
  }
}

// 监听相关数据变化，更新混合排序列表
watch(
  [displayedPlugins, displayedFolders, orderConfig, folderOrder, installedFilter, hasUpdateFilter, enabledFilter],
  () => {
    // 只有在非拖拽状态下才更新
    if (!isDraggingSortMode.value) {
      updateMixedSortList()
    }
  },
  {
    immediate: true,
    deep: true,
  },
)

// 监听文件夹切换，更新列表
watch(currentFolder, () => {
  // 只有在非拖拽状态下才更新
  if (!isDraggingSortMode.value) {
    updateMixedSortList()
  }
})

// 加载插件顺序
async function loadPluginOrderConfig() {
  try {
    const response = await api.get('/user/config/PluginOrder')
    if (response && response.data && response.data.value) {
      const serverData = response.data.value as Array<string | Partial<PluginOrderItem>>
      // 兼容服务端的旧格式和新格式
      if (serverData.length > 0 && typeof serverData[0] === 'object' && serverData[0] && 'type' in serverData[0]) {
        orderConfig.value = serverData.map((item, index) => {
          const orderItem = item as Partial<PluginOrderItem>
          return {
            id: orderItem.id || '',
            type: orderItem.type === 'folder' ? 'folder' : 'plugin',
            order: orderItem.order ?? index,
          }
        })
      } else {
        // 旧格式，转换为新格式
        orderConfig.value = serverData.map((item, index) => ({
          id: typeof item === 'string' ? item : item.id || '',
          type: 'plugin',
          order: index,
        }))
      }
    }
  } catch (error) {
    console.error('Failed to load plugin order config:', error)
    orderConfig.value = []
  }
}

/** 保存插件混合顺序，业务失败与 HTTP 失败使用同一回滚路径。 */
async function savePluginOrderConfig(items: PluginOrderItem[]) {
  const result = await api.post<ApiResponse<unknown>, ApiResponse<unknown>>('/user/config/PluginOrder', items)
  if (!result?.success) {
    throw new Error(result?.message || t('plugin.operationFailed'))
  }
}

function clonePluginFolders(source: PluginFolderMap = pluginFolders.value): PluginFolderMap {
  return Object.fromEntries(
    Object.entries(source).map(([name, folder]) => [
      name,
      Array.isArray(folder) ? [...folder] : { ...folder, plugins: [...folder.plugins] },
    ]),
  )
}

interface FolderStateSnapshot {
  currentFolder: string
  folderOrder: string[]
  folders: PluginFolderMap
}

/** 捕获一次文件夹写操作开始前的完整本地快照。 */
function captureFolderState(): FolderStateSnapshot {
  return {
    currentFolder: currentFolder.value,
    folderOrder: [...folderOrder.value],
    folders: clonePluginFolders(),
  }
}

function restoreFolderState(snapshot: FolderStateSnapshot) {
  pluginFolders.value = clonePluginFolders(snapshot.folders)
  folderOrder.value = [...snapshot.folderOrder]
  currentFolder.value = snapshot.currentFolder
}

/** 双写发生部分提交时，按服务端已持久化的两个事实源重建排序状态。 */
async function reloadPersistedOrderingState() {
  await loadPluginOrderConfig()
  await loadPluginFolders()
  sortPluginOrder()
}

// 按order的顺序对插件进行排序
function sortPluginOrder() {
  if (!orderConfig.value) {
    return
  }
  if (dataList.value.length === 0) {
    return
  }
  dataList.value.sort((a, b) => {
    const aIndex = orderValueMap.value.get(`plugin:${a.id}`) ?? Number.MAX_SAFE_INTEGER
    const bIndex = orderValueMap.value.get(`plugin:${b.id}`) ?? Number.MAX_SAFE_INTEGER

    return aIndex - bIndex
  })
}

// 保存混合排序
async function saveMixedSortOrder() {
  if (hasInstalledActiveFilter.value) {
    isDraggingSortMode.value = false
    updateMixedSortList()
    return
  }
  const folderSnapshot = captureFolderState()
  const previousOrder = orderConfig.value.map(item => ({ ...item }))
  const previousFilteredData = [...filteredDataList.value]
  let orderPersisted = false

  try {
    // 分离文件夹和插件，并记录它们的全局排序位置
    const newFolderOrder: string[] = []
    const newPluginOrder: Plugin[] = []
    const globalOrder: { type: 'folder' | 'plugin'; id: string; order: number }[] = []

    mixedSortList.value.forEach((item, index) => {
      globalOrder.push({
        type: item.type,
        id: item.id,
        order: index,
      })

      if (item.type === 'folder') {
        newFolderOrder.push(item.id)
      } else if (item.type === 'plugin') {
        newPluginOrder.push(item.data as Plugin)
      }
    })

    // 更新文件夹排序并设置order属性
    folderOrder.value = newFolderOrder
    newFolderOrder.forEach((folderName, index) => {
      if (pluginFolders.value[folderName]) {
        // 找到该文件夹在全局排序中的位置
        const globalOrderItem = globalOrder.find(item => item.type === 'folder' && item.id === folderName)
        const folderData = pluginFolders.value[folderName]
        if (!Array.isArray(folderData)) {
          folderData.order = globalOrderItem ? globalOrderItem.order : index
        }
      }
    })

    // 添加文件夹中的插件到插件列表末尾
    Object.values(pluginFolders.value).forEach(folderData => {
      const plugins = Array.isArray(folderData) ? folderData : folderData.plugins || []
      plugins.forEach((id: string) => {
        const folderPlugin = pluginByIdMap.value.get(id)
        if (folderPlugin && !newPluginOrder.find(p => p.id === id)) {
          newPluginOrder.push(folderPlugin)
        }
      })
    })

    // 更新插件列表
    filteredDataList.value = newPluginOrder

    // 保存插件排序配置（包含全局排序信息）
    const orderObj = globalOrder.map(item => ({
      id: item.id,
      type: item.type,
      order: item.order,
    }))
    orderConfig.value = orderObj

    // 保存到服务端
    await savePluginOrderConfig(orderObj)
    orderPersisted = true

    // 保存文件夹排序
    await savePluginFolders()
  } catch (error) {
    console.error(error)
    if (orderPersisted) {
      await reloadPersistedOrderingState()
    } else {
      restoreFolderState(folderSnapshot)
      orderConfig.value = previousOrder
      filteredDataList.value = previousFilteredData
    }
    $toast.error(t('plugin.operationFailed'))
  } finally {
    // 清除拖拽标志
    isDraggingSortMode.value = false

    // 在清除拖拽标志后更新混合排序列表显示
    updateMixedSortList()
  }
}

// 保存文件夹内插件顺序
async function saveFolderPluginOrder() {
  if (!currentFolder.value || hasInstalledActiveFilter.value) {
    isDraggingSortMode.value = false
    updateMixedSortList()
    return
  }

  const folderSnapshot = captureFolderState()
  const previousOrder = orderConfig.value.map(item => ({ ...item }))
  let orderPersisted = false

  try {
    // 更新文件夹内插件顺序
    const folderData = pluginFolders.value[currentFolder.value]
    if (folderData) {
      const newPluginIds = draggableFolderPlugins.value.map(plugin => plugin.id)

      if (Array.isArray(folderData)) {
        // 旧格式，直接替换数组
        pluginFolders.value[currentFolder.value] = newPluginIds
      } else {
        // 新格式，更新plugins字段
        folderData.plugins = newPluginIds
      }

      // 更新全局排序配置中文件夹内插件的顺序
      const folderOrderItem = orderConfig.value.find(item => item.type === 'folder' && item.id === currentFolder.value)
      const folderGlobalOrder = folderOrderItem?.order ?? 999

      // 为文件夹内的插件分配连续的order值
      newPluginIds.forEach((pluginId, index) => {
        const existingItem = orderConfig.value.find(item => item.type === 'plugin' && item.id === pluginId)
        if (existingItem) {
          existingItem.order = folderGlobalOrder + 0.1 + index * 0.01 // 使用小数确保在文件夹后面
        } else {
          orderConfig.value.push({
            id: pluginId,
            type: 'plugin',
            order: folderGlobalOrder + 0.1 + index * 0.01,
          })
        }
      })

      // 保存全局排序配置
      await savePluginOrderConfig(orderConfig.value)
      orderPersisted = true

      // 保存到后端
      await savePluginFolders()
    }
  } catch (error) {
    console.error(error)
    if (orderPersisted) {
      await reloadPersistedOrderingState()
    } else {
      restoreFolderState(folderSnapshot)
      orderConfig.value = previousOrder
    }
    $toast.error(t('plugin.operationFailed'))
  } finally {
    // 清除拖拽标志
    isDraggingSortMode.value = false
    updateMixedSortList()
  }
}

/** 将插件市场运行时字段转换为可安全比较的文本。 */
function normalizeMarketText(value: unknown) {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return ''
}

/** 将插件市场逗号分隔字段转换为去重前的文本数组。 */
function splitMarketValues(value: unknown) {
  if (Array.isArray(value)) {
    return value
      .map(normalizeMarketText)
      .map(item => item.trim())
      .filter(Boolean)
  }

  return normalizeMarketText(value)
    .split(',')
    .map(item => item.trim())
    .filter(Boolean)
}

/** 判断插件是否来源于本地插件仓库。 */
function isLocalRepoSource(item: Plugin | string | undefined) {
  if (!item) return false

  const repoUrl = typeof item === 'string' ? item : normalizeMarketText(item.repo_url)

  return Boolean((typeof item !== 'string' && item.is_local) || repoUrl.startsWith('local://'))
}

/** 解码本地插件仓库路径，避免异常路径中断市场列表加载。 */
function decodeLocalRepoPath(value: string) {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

// 初始化过滤选项
function initOptions(item: Plugin) {
  const optionValue = (options: Array<string>, value: unknown, preferred = false) => {
    const text = normalizeMarketText(value).trim()
    if (!text || options.includes(text)) return
    if (preferred) options.unshift(text)
    else options.push(text)
  }
  const optionMutipleValue = (options: Array<string>, value: unknown) => {
    splitMarketValues(value).forEach(v => !options.includes(v) && options.push(v))
  }
  optionValue(authorFilterOptions.value, item.plugin_author)
  optionMutipleValue(labelFilterOptions.value, item.plugin_label)
  optionValue(repoFilterOptions.value, handleRepoUrl(item), isLocalRepoSource(item))
}

// 关闭插件市场窗口
function pluginDialogClose() {
  PluginAppDialog.value = false
}

// 打开插件安装进度弹窗。
function openPluginProgressDialog(text: string) {
  progressDialogController?.close()
  progressDialogController = openSharedDialog(ProgressDialog, { text }, {}, { closeOn: false })
}

// 关闭插件安装进度弹窗。
function closePluginProgressDialog() {
  progressDialogController?.close()
  progressDialogController = null
}

/** 原地替换已安装列表中的指定插件并清除其更新标记，保留当前浏览与过滤上下文。 */
async function replaceUpdatedPluginInPlace(item: Plugin) {
  const targetId = item.id
  if (!targetId) return

  uninstalledList.value = uninstalledList.value.map(plugin =>
    plugin.id === targetId ? { ...plugin, has_update: false } : plugin,
  )
  marketList.value = uninstalledList.value.filter(plugin => !(plugin.has_update && plugin.installed))

  let latestInstalled: Plugin | undefined
  try {
    const installedPlugins: Plugin[] = await api.get('plugin/', {
      params: { state: 'installed' },
    })
    latestInstalled = installedPlugins.find(plugin => plugin.id === targetId)
  } catch (error) {
    console.error(error)
  }

  const targetIndex = dataList.value.findIndex(plugin => plugin.id === targetId)
  if (targetIndex < 0) return

  const currentPlugin = dataList.value[targetIndex]
  const replacedPlugin: Plugin = {
    ...currentPlugin,
    ...item,
    ...(latestInstalled || {}),
    installed: true,
    has_update: false,
  }
  mergeRatingsIntoPlugins([replacedPlugin])

  const nextDataList = [...dataList.value]
  nextDataList[targetIndex] = replacedPlugin
  dataList.value = nextDataList
  marketInstalledKey = getMarketInstalledKey()
}

// 安装或更新插件
async function installPlugin(item: Plugin) {
  if (item?.system_version_compatible === false) {
    $toast.error(item.system_version_message || t('plugin.incompatibleSystemVersion'))
    return
  }

  const isUpdate = Boolean(item?.installed) || dataList.value.some(plugin => plugin.id === item?.id)
  const failureMessageKey = isUpdate ? 'plugin.updateFailed' : 'plugin.installFailed'

  try {
    // 显示等待提示框
    progressText.value = isUpdate
      ? t('plugin.updating', { name: item?.plugin_name })
      : t('plugin.installing', { name: item?.plugin_name, version: item?.plugin_version })
    openPluginProgressDialog(progressText.value)

    const result = await api.get<ApiResponse<unknown>, ApiResponse<unknown>>(`plugin/install/${item?.id}`, {
      // 安装事务跨页面继续完成，切换路由不中断进行中的请求。
      cancelOnNavigation: false,
      params: {
        repo_url: item?.repo_url,
        force: isUpdate || item?.has_update,
      },
    })

    if (result.success) {
      if (isUpdate) {
        $toast.success(t('plugin.updateSuccess', { name: item?.plugin_name }))
        await replaceUpdatedPluginInPlace(item)
      } else {
        $toast.success(t('plugin.installSuccess', { name: item?.plugin_name }))
        // 仅首次安装清空过滤条件以确保新装插件可见
        hasUpdateFilter.value = false
        enabledFilter.value = false
        installedFilter.value = null
        await refreshData()
      }
      await pluginSidebarNavStore.ensureSidebarNav(true)
    } else {
      $toast.error(t(failureMessageKey, { name: item?.plugin_name, message: result.message }))
    }
  } catch (error) {
    console.error(error)
    $toast.error(t(failureMessageKey, { name: item?.plugin_name, message: '' }))
  } finally {
    closePluginProgressDialog()
  }
}

// 打开插件搜索结果
async function openPlugin(item: Plugin) {
  closeSearchDialog()
  // 如果是已安装插件则打开插件详情
  if (item.installed === true) {
    // 标记插件动作
    pluginActions.value[item.id || '0'] = true
    return
  }

  if (item?.system_version_compatible === false) {
    $toast.error(item.system_version_message || t('plugin.incompatibleSystemVersion'))
    return
  }

  const isConfirmed = await createConfirm({
    title: t('common.confirm'),
    content: t('common.confirmAction', {
      action: `${t('plugin.installToLocal')} ${item.plugin_name || item.id || ''}`.trim(),
    }),
  })
  if (!isConfirmed) return

  // 如果是未安装插件则安装
  await installPlugin(item)
}

// 关闭插件搜索窗口
function closeSearchDialog() {
  searchDialogController?.close()
  searchDialogController = null
}

// 过滤插件
const filterPlugins = computed(() => {
  const all_list = [...dataList.value, ...uninstalledList.value]
  const normalizedKeyword = normalizeMarketText(keyword.value).toLowerCase()
  return all_list.filter((item: Plugin) => {
    // 需要忽略大小写
    return (
      !normalizedKeyword ||
      normalizeMarketText(item.plugin_name).toLowerCase().includes(normalizedKeyword) ||
      normalizeMarketText(item.plugin_desc).toLowerCase().includes(normalizedKeyword)
    )
  })
})

// 获取插件列表数据
async function fetchInstalledPlugins(context: KeepAliveRefreshContext = {}) {
  const generation = ++installedWriterGeneration
  if (!context.silent || !isRefreshed.value) {
    installedLoadError.value = false
  }

  try {
    const installedPlugins: Plugin[] = await api.get('plugin/', {
      params: {
        state: 'installed',
      },
    })
    if (generation !== installedWriterGeneration) return

    mergeRatingsIntoPlugins(installedPlugins)
    dataList.value = installedPlugins
    mergeMarketMetadataIntoInstalled()
    // 排序
    sortPluginOrder()
    isRefreshed.value = true
    installedLoadError.value = false
  } catch (error) {
    console.error(error)
    if (generation === installedWriterGeneration && !isRefreshed.value) {
      installedLoadError.value = true
    }
  }
}

/** 将市场更新元数据投影到当前已安装快照。 */
function mergeMarketMetadataIntoInstalled() {
  const marketById = new Map(
    uninstalledList.value.filter(plugin => plugin.has_update).map(plugin => [plugin.id, plugin]),
  )
  dataList.value.forEach(plugin => {
    const marketPlugin = marketById.get(plugin.id)
    plugin.has_update = Boolean(marketPlugin)
    if (!marketPlugin) return

    plugin.repo_url = marketPlugin.repo_url
    plugin.history = marketPlugin.history
    plugin.system_version = marketPlugin.system_version
    plugin.system_version_compatible = marketPlugin.system_version_compatible
    plugin.system_version_message = marketPlugin.system_version_message
  })
}

/** 为市场清单的复用记录当前安装身份与版本，避免安装、卸载或更新后沿用旧清单。 */
function getMarketInstalledKey(): string {
  return JSON.stringify(dataList.value.map(plugin => [plugin.id, plugin.plugin_version, plugin.repo_url]).sort())
}

// 获取未安装插件列表数据
async function fetchUninstalledPlugins(force: boolean = false, context: KeepAliveRefreshContext = {}) {
  const generation = ++marketWriterGeneration
  const installedKey = getMarketInstalledKey()
  if (
    !force &&
    !isMarketRefreshing.value &&
    context.silent &&
    (context.source === 'activated' || context.source === 'tab') &&
    isAppMarketLoaded.value &&
    installedKey === marketInstalledKey &&
    Date.now() - marketFetchedAt < MARKET_CACHE_TTL
  )
    return uninstalledList.value

  // 一旦需要新清单，失败前的旧清单不再算作新鲜结果，便于下一次激活重试。
  marketFetchedAt = Number.NEGATIVE_INFINITY
  if (!context.silent || !isAppMarketLoaded.value) {
    marketLoadError.value = false
  }

  try {
    const marketResponse: Plugin[] = await api.get('plugin/', {
      params: {
        state: 'market',
        force: force,
      },
    })
    if (generation !== marketWriterGeneration) return

    mergeRatingsIntoPlugins(marketResponse)
    uninstalledList.value = marketResponse
    mergeMarketMetadataIntoInstalled()
    // 更新插件市场列表
    // 排除已安装且有更新的，上面的问题在于"本地存在未安装的旧版本插件且云端有更新时"不会在插件市场展示
    marketList.value = uninstalledList.value.filter(item => !(item.has_update && item.installed))
    // 初始化过滤选项
    authorFilterOptions.value = []
    labelFilterOptions.value = []
    repoFilterOptions.value = []
    marketList.value.forEach(initOptions)
    // 设置APP市场加载完成
    isAppMarketLoaded.value = true
    marketLoadError.value = false
    marketFetchedAt = Date.now()
    marketInstalledKey = installedKey
  } catch (error) {
    console.error(error)
    if (generation === marketWriterGeneration && !isAppMarketLoaded.value) {
      marketLoadError.value = true
    }
  }
}

// 加载插件统计数据
async function getPluginStatistics() {
  const generation = ++statisticWriterGeneration
  try {
    const statistics = await api.get<Record<string, number>, Record<string, number>>('plugin/statistic')
    if (generation === statisticWriterGeneration) {
      PluginStatistics.value = statistics
    }
  } catch (error) {
    console.error(error)
  }
}

/** 加载完整评分快照，并仅合并到当前已安装和市场插件对象。 */
async function getPluginRatings() {
  const generation = ++ratingWriterGeneration
  const pluginIds = Array.from(
    new Set([...dataList.value, ...marketList.value].map(plugin => plugin.id).filter(Boolean)),
  )
  if (pluginIds.length === 0) {
    if (generation === ratingWriterGeneration) {
      PluginRatings.value = {}
    }
    return
  }

  try {
    const ratings = await getPluginRatingSnapshot(pluginIds)

    const currentPluginIds = Array.from(
      new Set([...dataList.value, ...marketList.value].map(plugin => plugin.id).filter(Boolean)),
    )
    if (generation !== ratingWriterGeneration || currentPluginIds.join('\0') !== pluginIds.join('\0')) return

    PluginRatings.value = ratings

    mergeRatingsIntoPlugins([...dataList.value, ...uninstalledList.value, ...marketList.value], ratings, true)
  } catch (error) {
    console.error(error)
  }
}

/** 下载量与评分属于同一份市场指标快照，始终在同一刷新时机加载。 */
async function getPluginMarketMetrics() {
  await Promise.all([getPluginStatistics(), getPluginRatings()])
}

/** 新列表写入前复用最近一次评分快照，避免静默刷新期间评分闪烁。 */
function mergeRatingsIntoPlugins(
  plugins: Plugin[],
  ratings: Record<string, PluginRating> = PluginRatings.value,
  overwrite = false,
) {
  for (const plugin of plugins) {
    const pluginRating = ratings[plugin.id]
    if (!pluginRating) continue
    if (overwrite || plugin.average_rating === undefined) plugin.average_rating = pluginRating.average_rating
    if (overwrite || plugin.rating_count === undefined) plugin.rating_count = pluginRating.rating_count
    if (overwrite || plugin.user_rating === undefined) plugin.user_rating = pluginRating.user_rating
  }
}

/** 评分提交接口已返回新值，只回写当前插件，避免重新加载全部市场指标。 */
function applyPluginRating(pluginRating: PluginRating) {
  const pluginId = pluginRating.plugin_id
  if (!pluginId) return

  PluginRatings.value = {
    ...PluginRatings.value,
    [pluginId]: pluginRating,
  }

  mergeRatingsIntoPlugins(
    [...dataList.value, ...uninstalledList.value, ...marketList.value],
    {
      [pluginId]: pluginRating,
    },
    true,
  )
}

/**
 * 依次刷新已安装列表、市场列表、统计与文件夹。
 * @param onInstalledReady 已安装列表就绪后立即执行的回调；深链打开目标插件只依赖已安装数据，不必等待远程市场请求。
 */
async function refreshData(context: KeepAliveRefreshContext = {}, onInstalledReady?: () => Promise<void>) {
  await fetchInstalledPlugins(context)
  await onInstalledReady?.()
  await fetchUninstalledPlugins(false, context)
  await getPluginMarketMetrics()
  // 重新加载文件夹配置，确保分身插件能正确显示在文件夹中
  await loadPluginFolders()
}

// 卸载插件后立即从本地已安装列表与混合视图中剔除并触发弹性补位，随后后台静默对齐数据
function handleRemoveInstalledPlugin(removedPluginId?: string) {
  if (removedPluginId) {
    ++installedWriterGeneration
    dataList.value = dataList.value.filter(plugin => plugin.id !== removedPluginId)
    filteredDataList.value = filteredDataList.value.filter(plugin => plugin.id !== removedPluginId)
    mixedSortList.value = mixedSortList.value.filter(item => !(item.type === 'plugin' && item.id === removedPluginId))
    draggableFolderPlugins.value = draggableFolderPlugins.value.filter(plugin => plugin.id !== removedPluginId)
  }
  void refreshData({ silent: true })
}

/** 解析插件市场 add_time 字段为可比较的时间戳数值，非法或缺失值垫底。 */
function parsePluginAddTime(value: unknown): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : Number.NEGATIVE_INFINITY
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return Number.NEGATIVE_INFINITY
    const numeric = Number(trimmed)
    if (Number.isFinite(numeric)) return numeric
    const timestamp = Date.parse(trimmed)
    return Number.isFinite(timestamp) ? timestamp : Number.NEGATIVE_INFINITY
  }
  return Number.NEGATIVE_INFINITY
}

// 对uninstalledList进行排序到sortedUninstalledList
watch([marketList, filterForm, activeSort, PluginStatistics, PluginRatings], () => {
  // 匹配过滤函数
  const match = (filter: Array<string>, value: unknown) => {
    const text = normalizeMarketText(value).trim()

    return filter.length === 0 || (!!text && filter.includes(text))
  }
  const matchMultiple = (filter: Array<string>, value: unknown) =>
    filter.length === 0 || splitMarketValues(value).some(v => filter.includes(v))
  const filterText = (filter: string | null | undefined, value: unknown) => {
    const keywordText = normalizeMarketText(filter ?? '').toLowerCase()
    const text = normalizeMarketText(value).toLowerCase()

    return !keywordText || (!!text && text.includes(keywordText))
  }

  sortedUninstalledList.value = []

  // 过滤
  marketList.value.forEach(value => {
    if (value) {
      if (
        filterText(
          filterForm.name ?? '',
          `${normalizeMarketText(value.plugin_name)} ${normalizeMarketText(value.plugin_desc)}`,
        ) &&
        match(filterForm.author, value.plugin_author) &&
        matchMultiple(filterForm.label, value.plugin_label) &&
        match(filterForm.repo, handleRepoUrl(value))
      ) {
        sortedUninstalledList.value.push(value)
      }
    }
  })

  // 排序
  const sortKey = activeSort.value || 'count'
  if (sortKey === 'count') {
    sortedUninstalledList.value = sortedUninstalledList.value.sort((a, b) => {
      return (PluginStatistics.value[b.id || '0'] ?? 0) - (PluginStatistics.value[a.id || '0'] ?? 0)
    })
  } else if (sortKey === 'average_rating') {
    sortedUninstalledList.value = sortedUninstalledList.value.sort((a, b) => {
      const aRating = PluginRatings.value[a.id]?.average_rating ?? a.average_rating ?? 0
      const bRating = PluginRatings.value[b.id]?.average_rating ?? b.average_rating ?? 0
      return bRating - aRating
    })
  } else if (sortKey === 'add_time') {
    // 最新排序按 add_time 降序，最新上架的插件排在最前
    sortedUninstalledList.value = sortedUninstalledList.value.sort((a, b) => {
      return parsePluginAddTime(b.add_time) - parsePluginAddTime(a.add_time)
    })
  } else {
    sortedUninstalledList.value = sortedUninstalledList.value.sort((a, b) => {
      const aValue = normalizeMarketText(a[sortKey])
      const bValue = normalizeMarketText(b[sortKey])
      if (aValue === bValue) return 0
      return aValue > bValue ? 1 : -1
    })
  }

  // 显示前20个，并递增 key 重置无限滚动状态，防止筛选重置后 VInfiniteScroll 停留在 empty 终态
  displayUninstalledList.value = sortedUninstalledList.value.splice(0, 20)
  marketScrollKey.value += 1
})

// 新安装了插件
async function pluginInstalled() {
  pluginDialogClose()
  await refreshData()
  await pluginSidebarNavStore.ensureSidebarNav(true)
}

// 插件市场设置完成
function marketSettingDone() {
  // 重新加载数据
  refreshData()
}

// 手动刷新插件市场
async function refreshMarket() {
  if (isMarketRefreshing.value) return

  isMarketRefreshing.value = true
  try {
    await fetchUninstalledPlugins(true, { silent: false, source: 'manual' })
    await getPluginMarketMetrics()
  } catch (error) {
    console.error(error)
  } finally {
    isMarketRefreshing.value = false
  }
}

async function refreshActiveTabData(context: KeepAliveRefreshContext = {}) {
  if (sortMode.value || isDraggingSortMode.value) return

  if (activeTab.value === 'market') {
    await fetchUninstalledPlugins(false, context)
    await getPluginMarketMetrics()
    return
  }

  await fetchInstalledPlugins(context)
  await fetchUninstalledPlugins(false, context)
  await getPluginMarketMetrics()
  // 文件夹配置可能在其它入口被插件操作改变，重新进入时同步一次。
  await loadPluginFolders()
}

function parseLocalRepoPath(repoUrl: string | undefined) {
  const text = normalizeMarketText(repoUrl)
  if (!text.startsWith('local://')) return ''

  try {
    return new URL(text).searchParams.get('path') || ''
  } catch {
    return decodeLocalRepoPath(text.match(/[?&]path=([^&]+)/)?.[1] || '')
  }
}

// 处理掉github地址的前缀
function handleRepoUrl(item: Plugin | string | undefined) {
  const url = typeof item === 'string' ? item : normalizeMarketText(item?.repo_url)
  if (!url) return ''
  if (isLocalRepoSource(item)) return parseLocalRepoPath(url) || localRepoLabel.value
  return url.replace('https://github.com/', '').replace('https://raw.githubusercontent.com/', '')
}

// 监测dataList变化或installedFilter、hasUpdateFilter变化时更新filteredDataList
watch([dataList, installedFilter, hasUpdateFilter, enabledFilter], () => {
  filteredDataList.value = dataList.value.filter(matchesInstalledPluginFilter)
})

// 插件市场加载更多数据
function loadMarketMore({ done }: { done: (status: 'ok' | 'empty' | 'loading' | 'error') => void }) {
  // 从 dataList 中获取最前面的 20 个元素
  const itemsToMove = sortedUninstalledList.value.splice(0, 20)
  if (itemsToMove.length === 0) {
    done('empty')
    return
  }

  displayUninstalledList.value.push(...itemsToMove)
  done('ok')
}

// 按路由查询参数打开目标插件（支持首次挂载与 KeepAlive 二次携带 ?id=xxx 跳转）
async function openTargetPluginByQuery(rawId: unknown, switchToInstalled = false) {
  const nextId = Array.isArray(rawId) ? rawId[0] : rawId
  pluginId.value = nextId ? String(nextId) : null

  if (!pluginId.value) {
    dataList.value.forEach(item => {
      if (item.page_open) item.page_open = false
    })
    return
  }

  if (!isRefreshed.value) return
  if (switchToInstalled && activeTab.value === 'market') {
    activeTab.value = 'installed'
  }
  if (activeTab.value === 'market') return

  const plugin = dataList.value.find(item => item.id === pluginId.value)
  if (!plugin) return

  const containingFolder = Object.entries(pluginFolders.value).find(([, folderData]) => {
    const ids = Array.isArray(folderData) ? folderData : folderData?.plugins || []
    return ids.includes(plugin.id)
  })?.[0]

  currentFolder.value = containingFolder || ''

  if (plugin.page_open) {
    plugin.page_open = false
    await nextTick()
  }
  plugin.page_open = true
}

// 组件挂载后
onMounted(async () => {
  await loadPluginOrderConfig()
  await loadPluginFolders() // 加载文件夹配置
  // 带目标插件进入时，已安装列表就绪即打开，市场列表与统计随后补齐。
  await refreshData({}, async () => {
    await openTargetPluginByQuery(route.query.id, false)
  })
})

watch(
  () => route.query.id,
  nextId => {
    if (!isViewActive.value || route.path !== ownerRoutePath) return
    void openTargetPluginByQuery(nextId, true)
  },
)

onActivated(() => {
  isViewActive.value = true
  if (route.path === ownerRoutePath) {
    void openTargetPluginByQuery(route.query.id, true)
  }
})

onDeactivated(() => {
  isViewActive.value = false
  filterInstalledPluginDialog.value = false
})

const { refresh: refreshKeepAliveData } = useKeepAliveRefresh(refreshActiveTabData)

watch(activeTab, (newTab, oldTab) => {
  if (!oldTab || newTab === oldTab) return

  refreshKeepAliveData({ silent: true, source: 'tab' })
})

onUnmounted(() => {
  closePluginProgressDialog()
  folderCreateDialogController?.close()
  searchDialogController?.close()
})

function openPluginSearchDialog() {
  searchDialogController = openSharedDialog(
    PluginSearchDialog,
    {
      keyword: keyword.value,
      plugins: filterPlugins.value,
    },
    {
      'open-plugin': openPlugin,
      'update:keyword': (value: string) => {
        keyword.value = value
        searchDialogController?.updateProps({ keyword: value, plugins: filterPlugins.value })
      },
    },
    { closeOn: ['close'] },
  )
}

function openMarketSettingDialog() {
  openSharedDialog(
    PluginMarketSettingDialog,
    {},
    {
      save: marketSettingDone,
    },
    { closeOn: ['close', 'save'] },
  )
}

const showSearchAction = computed(() => activeTab.value === 'installed' || activeTab.value === 'market')

const showNewFolderAction = computed(() => activeTab.value === 'installed' && !currentFolder.value)
const showMarketSettingAction = computed(() => activeTab.value === 'market')

// 获取插件文件夹配置
async function loadPluginFolders() {
  try {
    const foldersData = await api.get<
      Record<string, string[] | Partial<PluginFolderConfig>>,
      Record<string, string[] | Partial<PluginFolderConfig>>
    >('plugin/folders')

    // 处理旧格式兼容性（array）和新格式（object with config）
    const processedFolders: Record<string, PluginFolderConfig> = {}
    const order: string[] = []

    Object.keys(foldersData).forEach(folderName => {
      const folderData = foldersData[folderName]

      if (Array.isArray(folderData)) {
        // 旧格式：直接是插件数组
        processedFolders[folderName] = {
          plugins: folderData,
          order: order.length,
          icon: defaultIcon,
          color: defaultColor,
          gradient: defaultGradient,
          background: '',
          showIcon: true,
        }
      } else if (folderData && typeof folderData === 'object') {
        // 新格式：包含配置的对象
        processedFolders[folderName] = {
          plugins: folderData.plugins || [],
          order: folderData.order ?? order.length,
          icon: folderData.icon || defaultIcon,
          color: folderData.color || defaultColor,
          gradient: folderData.gradient || defaultGradient,
          background: folderData.background || '',
          showIcon: folderData.showIcon !== undefined ? folderData.showIcon : true,
        }
      }

      order.push(folderName)
    })

    pluginFolders.value = processedFolders

    // 设置文件夹排序 - 使用全局排序配置
    const folderNames = Object.keys(processedFolders)
    folderOrder.value = folderNames.sort((a, b) => {
      const aOrder = orderValueMap.value.get(`folder:${a}`) ?? processedFolders[a].order ?? 999
      const bOrder = orderValueMap.value.get(`folder:${b}`) ?? processedFolders[b].order ?? 999

      return aOrder - bOrder
    })
  } catch (error) {
    console.error(error)
    pluginFolders.value = {}
    folderOrder.value = []
  }
}

// 保存插件文件夹配置
async function savePluginFolders() {
  const foldersToSave: Record<string, PluginFolderConfig> = {}
  Object.keys(pluginFolders.value).forEach(folderName => {
    const folderData = pluginFolders.value[folderName]
    const orderIndex = folderOrder.value.indexOf(folderName)
    const normalizedFolder = Array.isArray(folderData)
      ? {
          plugins: [...folderData],
          order: orderIndex,
          icon: defaultIcon,
          color: defaultColor,
          gradient: defaultGradient,
          background: '',
          showIcon: true,
        }
      : folderData

    foldersToSave[folderName] = {
      ...normalizedFolder,
      order: orderIndex >= 0 ? orderIndex : 999,
    }
  })

  const result = await api.post<ApiResponse<unknown>, ApiResponse<unknown>>('plugin/folders', foldersToSave)
  if (!result?.success) {
    throw new Error(result?.message || t('plugin.operationFailed'))
  }
}

// 文件夹写操作互斥锁，防止并发创建/重命名/删除导致快照回滚错乱
const folderMutating = ref(false)

// 创建新文件夹
async function createNewFolder() {
  if (folderMutating.value) return
  const folderName = (newFolderName.value ?? '').trim()
  if (!folderName) {
    $toast.error(t('plugin.folderNameEmpty'))
    return
  }

  if (pluginFolders.value[folderName]) {
    $toast.error(t('plugin.folderExists'))
    return
  }

  folderMutating.value = true
  const snapshot = captureFolderState()

  try {
    // 直接在本地添加文件夹
    pluginFolders.value[folderName] = {
      plugins: [],
      order: folderOrder.value.length,
      icon: defaultIcon,
      color: defaultColor,
      gradient: defaultGradient,
      background: '',
      showIcon: true,
    }

    // 添加到排序列表
    folderOrder.value.push(folderName)

    // 保存到后端
    await savePluginFolders()

    folderCreateDialogController?.close()
    folderCreateDialogController = null
    newFolderName.value = ''
    $toast.success(t('plugin.folderCreateSuccess'))
  } catch (error) {
    console.error(error)
    restoreFolderState(snapshot)
    $toast.error(t('plugin.operationFailed'))
  } finally {
    folderMutating.value = false
  }
}

// 打开文件夹
function openFolder(folderName: string) {
  currentFolder.value = folderName
}

// 返回主列表
function backToMain() {
  currentFolder.value = ''
}

// 重命名文件夹
async function renameFolder(oldName: string, newName: string) {
  if (folderMutating.value) return
  const trimmedNewName = (newName ?? '').trim()
  if (!trimmedNewName) {
    $toast.error(t('plugin.folderNameEmpty'))
    return
  }
  if (trimmedNewName === oldName) return
  if (pluginFolders.value[trimmedNewName]) {
    $toast.error(t('plugin.folderExists'))
    return
  }

  folderMutating.value = true
  const snapshot = captureFolderState()
  try {
    // 更新本地状态
    const folderData = pluginFolders.value[oldName] || { plugins: [] }
    pluginFolders.value[trimmedNewName] = folderData
    delete pluginFolders.value[oldName]

    // 更新排序列表
    const orderIndex = folderOrder.value.indexOf(oldName)
    if (orderIndex >= 0) {
      folderOrder.value[orderIndex] = trimmedNewName
    }

    // 如果正在查看该文件夹，更新当前文件夹名
    if (currentFolder.value === oldName) {
      currentFolder.value = trimmedNewName
    }

    // 保存到后端
    await savePluginFolders()

    $toast.success(t('plugin.folderRenameSuccess'))
  } catch (error) {
    console.error(error)
    restoreFolderState(snapshot)
    $toast.error(t('plugin.folderRenameFailed'))
  } finally {
    folderMutating.value = false
  }
}

// 删除文件夹
async function deleteFolder(folderName: string) {
  if (folderMutating.value || !(folderName in pluginFolders.value)) return
  folderMutating.value = true
  const snapshot = captureFolderState()
  try {
    delete pluginFolders.value[folderName]

    // 从排序列表中移除
    folderOrder.value = folderOrder.value.filter(name => name !== folderName)

    // 如果正在查看该文件夹，返回主列表
    if (currentFolder.value === folderName) {
      currentFolder.value = ''
    }

    // 保存到后端
    await savePluginFolders()

    $toast.success(t('plugin.folderDeleteSuccess'))
  } catch (error) {
    console.error(error)
    restoreFolderState(snapshot)
    $toast.error(t('plugin.folderDeleteFailed'))
  } finally {
    folderMutating.value = false
  }
}

// 显示新建文件夹对话框
function showNewFolderDialog() {
  newFolderName.value = ''
  folderCreateDialogController = openSharedDialog(
    PluginFolderCreateDialog,
    { name: newFolderName.value },
    {
      create: createNewFolder,
      'update:name': (value: string) => {
        newFolderName.value = value
        folderCreateDialogController?.updateProps({ name: value })
      },
    },
    { closeOn: ['close'] },
  )
}

// 移出文件夹
async function removeFromFolder(pluginId: string) {
  if (!currentFolder.value) return

  const snapshot = captureFolderState()
  try {
    // 从当前文件夹中移除插件
    const folderData = pluginFolders.value[currentFolder.value]
    const plugins = Array.isArray(folderData) ? folderData : folderData?.plugins || []
    const index = plugins.indexOf(pluginId)
    if (index > -1) {
      plugins.splice(index, 1)
      if (!Array.isArray(folderData)) {
        folderData.plugins = plugins
      }

      // 保存配置
      await savePluginFolders()

      $toast.success(t('plugin.removeFromFolderSuccess'))
    }
  } catch (error) {
    console.error(error)
    restoreFolderState(snapshot)
    $toast.error(t('plugin.operationFailed'))
  }
}

// 更新文件夹配置
async function updateFolderConfig(folderName: string, config: Partial<PluginFolderConfig>) {
  const snapshot = captureFolderState()
  try {
    // 更新本地配置
    if (pluginFolders.value[folderName]) {
      pluginFolders.value[folderName] = {
        ...pluginFolders.value[folderName],
        ...config,
      }

      // 保存到后端
      await savePluginFolders()
      $toast.success(t('folder.folderSettingsSaved'))
    }
  } catch (error) {
    console.error(error)
    restoreFolderState(snapshot)
    $toast.error(t('plugin.saveFolderConfigFailed'))
  }
}

// 当前拖拽的插件ID
const currentDraggedPluginId = ref('')

// 处理拖拽到文件夹的事件
async function handleDropToFolder(event: DragEvent, folderName: string) {
  event.preventDefault()
  event.stopPropagation()
  const target = event.currentTarget as HTMLElement
  target.classList.remove('drag-over')

  // 使用跟踪的插件ID
  const pluginId = currentDraggedPluginId.value

  if (!pluginId) {
    return
  }

  const snapshot = captureFolderState()
  try {
    // 检查是否是文件夹名（忽略文件夹拖入文件夹的情况）
    if (Object.keys(pluginFolders.value).includes(pluginId)) {
      return
    }

    // 验证插件ID
    const plugin = pluginByIdMap.value.get(pluginId)

    if (!plugin) {
      return
    }

    // 获取目标文件夹数据
    const targetFolderData = pluginFolders.value[folderName] || { plugins: [] }
    const targetPlugins = Array.isArray(targetFolderData) ? targetFolderData : targetFolderData.plugins || []

    // 检查插件是否已在此文件夹中
    if (targetPlugins.includes(pluginId)) {
      $toast.warning('插件已在此文件夹中')
      return
    }

    // 从其他文件夹中移除该插件
    Object.keys(pluginFolders.value).forEach(fname => {
      if (fname !== folderName) {
        const folderData = pluginFolders.value[fname]
        const plugins = Array.isArray(folderData) ? folderData : folderData.plugins || []
        const index = plugins.indexOf(pluginId)
        if (index > -1) {
          plugins.splice(index, 1)
          if (!Array.isArray(folderData)) {
            folderData.plugins = plugins
          }
        }
      }
    })

    // 从主列表中移除（如果存在）
    const mainIndex = mixedSortList.value.findIndex(item => item.type === 'plugin' && item.id === pluginId)
    if (mainIndex > -1) {
      mixedSortList.value.splice(mainIndex, 1)
    }

    // 添加到目标文件夹
    if (!pluginFolders.value[folderName]) {
      pluginFolders.value[folderName] = {
        plugins: [],
        order: folderOrder.value.length,
        icon: defaultIcon,
        color: defaultColor,
        gradient: defaultGradient,
        background: '',
        showIcon: true,
      }
    }

    const targetFolder = pluginFolders.value[folderName]
    if (Array.isArray(targetFolder)) {
      targetFolder.push(pluginId)
    } else {
      targetFolder.plugins = targetFolder.plugins || []
      targetFolder.plugins.push(pluginId)
    }

    // 保存配置
    await savePluginFolders()

    // 更新混合排序列表
    updateMixedSortList()

    $toast.success(`插件已移动到文件夹 "${folderName}"`)
  } catch (error) {
    console.error(error)
    restoreFolderState(snapshot)
    isDraggingSortMode.value = false
    currentDraggedPluginId.value = ''
    updateMixedSortList()
    $toast.error('操作失败')
  }
}

// 记录拖拽起点对应的插件 ID
function onDragStartPlugin(evt: { oldIndex?: number; item?: HTMLElement }) {
  // 设置拖拽模式标志
  isDraggingSortMode.value = true

  // 从oldIndex获取插件ID
  const oldIndex = evt.oldIndex
  if (oldIndex !== undefined) {
    if (currentFolder.value) {
      const plugin = draggableFolderPlugins.value[oldIndex]
      if (plugin && plugin.id) {
        currentDraggedPluginId.value = plugin.id
        return
      }
    } else {
      const item = mixedSortList.value[oldIndex]
      if (item && item.id) {
        currentDraggedPluginId.value = item.id
        return
      }
    }
  }

  // 从拖拽元素获取
  const item = evt.item
  if (item && item.dataset && item.dataset.pluginId) {
    currentDraggedPluginId.value = item.dataset.pluginId
    return
  }

  // 查找data-plugin-id属性
  const pluginCard = item?.querySelector('[data-plugin-id]')
  if (pluginCard) {
    currentDraggedPluginId.value = pluginCard.getAttribute('data-plugin-id') || ''
    return
  }

  // 直接从元素属性获取
  if (item && item.getAttribute && item.getAttribute('data-plugin-id')) {
    currentDraggedPluginId.value = item.getAttribute('data-plugin-id') || ''
  }
}
</script>

<template>
  <div>
    <!-- 已安装插件过滤下拉菜单 -->
    <Teleport to="body" v-if="filterInstalledPluginDialog">
      <VMenu
        v-model="filterInstalledPluginDialog"
        :close-on-content-click="false"
        :activator="'[data-menu-activator=installed-filter-btn]'"
        location="bottom end"
      >
        <VCard class="plugin-filter-menu-card" min-width="220">
          <!-- 名称搜索 -->
          <div class="pa-3">
            <VCombobox
              :model-value="installedFilter"
              :items="installedPluginNames"
              :placeholder="t('plugin.name')"
              prepend-inner-icon="mdi-magnify"
              density="compact"
              variant="solo-filled"
              flat
              hide-details
              clearable
              class="mp-search-field"
              @update:model-value="val => (installedFilter = val ?? '')"
              @keyup.enter="submitInstalledNameFilter"
            />
          </div>
          <VDivider class="mt-2" />
          <!-- 快捷筛选 -->
          <VList density="compact" class="px-2 py-1">
            <VListSubheader>{{ t('common.filter') }}</VListSubheader>
            <VListItem :active="enabledFilter" @click="toggleEnabledInstalledFilter" density="compact">
              <template #prepend>
                <VIcon icon="mdi-play-circle" color="success" size="small" />
              </template>
              <VListItemTitle>{{ t('plugin.running') }}</VListItemTitle>
              <template #append>
                <VIcon v-if="enabledFilter" icon="mdi-check" color="primary" size="small" />
              </template>
            </VListItem>
            <VListItem :active="hasUpdateFilter" @click="toggleHasUpdateInstalledFilter" density="compact">
              <template #prepend>
                <VIcon icon="mdi-arrow-up-circle" color="info" size="small" />
              </template>
              <VListItemTitle>{{ t('plugin.hasNewVersion') }}</VListItemTitle>
              <template #append>
                <VIcon v-if="hasUpdateFilter" icon="mdi-check" color="primary" size="small" />
              </template>
            </VListItem>
          </VList>
        </VCard>
      </VMenu>
    </Teleport>

    <VWindow v-model="activeTab" class="disable-tab-transition" :class="windowMotionClasses" :touch="false">
      <!-- 我的插件 -->
      <VWindowItem value="installed" :transition="false" :reverse-transition="false">
        <div>
          <LoadingBanner v-if="!isRefreshed && !installedLoadError" class="mt-12" />
          <NoDataFound
            v-if="installedLoadError && !isRefreshed"
            error-code="500"
            :error-title="t('common.serverConnectionFailed')"
            :error-description="t('common.troubleshooting')"
          >
            <template #button>
              <VBtn color="primary" variant="tonal" rounded="lg" size="small" @click="refreshData()">
                {{ t('common.retry') }}
              </VBtn>
            </template>
          </NoDataFound>
          <div
            v-if="sortMode"
            class="mp-well plugin-sort-bar d-flex flex-wrap align-center justify-space-between gap-2 mb-3"
            role="status"
          >
            <span class="d-inline-flex align-center gap-2 text-body-2 text-medium-emphasis">
              <VIcon icon="mdi-drag-variant" size="16" color="primary" />
              <span>{{ t('common.sortModeHint') }}</span>
            </span>
            <VBtn
              size="small"
              rounded="lg"
              variant="tonal"
              color="primary"
              prepend-icon="mdi-check"
              @click="sortMode = false"
            >
              {{ t('common.exit') }}
            </VBtn>
          </div>

          <!-- 文件夹和插件网格 -->
          <div v-if="(mixedSortList.length > 0 || displayedPlugins.length > 0) && isRefreshed">
            <!-- 混合排序列表（文件夹和插件） -->
            <template v-if="!currentFolder">
              <!-- 主列表：使用draggable进行混合排序 -->
              <Draggable
                v-if="canDragSort"
                v-model="mixedSortList"
                @end="saveMixedSortOrder"
                @start="onDragStartPlugin"
                item-key="id"
                tag="div"
                class="grid gap-4 grid-plugin-card"
                group="mixed"
              >
                <template #item="{ element }">
                  <PluginMixedSortCard
                    :item="element"
                    :plugin-statistics="PluginStatistics"
                    :plugin-actions="pluginActions"
                    :sortable="true"
                    @open-folder="openFolder"
                    @delete-folder="deleteFolder"
                    @rename-folder="(oldName, newName) => renameFolder(oldName, newName)"
                    @update-folder-config="(folderName, config) => updateFolderConfig(folderName, config)"
                    @refresh-data="refreshData"
                    @remove="handleRemoveInstalledPlugin"
                    @rating="applyPluginRating"
                    @action-done="
                      pluginId => {
                        pluginActions[pluginId] = false
                      }
                    "
                    @drop-to-folder="(event, folderName) => handleDropToFolder(event, folderName)"
                  />
                </template>
              </Draggable>
              <ProgressiveCardGrid
                v-else-if="shouldVirtualizeInstalledMainList"
                :items="mixedSortList"
                :get-item-key="item => `${item.type}:${item.id}`"
                :min-item-width="256"
                :estimated-item-height="180"
                :scroll-to-index="installedScrollToIndex"
              >
                <template #default="{ item }">
                  <PluginMixedSortCard
                    :item="item"
                    :plugin-statistics="PluginStatistics"
                    :plugin-actions="pluginActions"
                    :sortable="false"
                    @open-folder="openFolder"
                    @delete-folder="deleteFolder"
                    @rename-folder="(oldName, newName) => renameFolder(oldName, newName)"
                    @update-folder-config="(folderName, config) => updateFolderConfig(folderName, config)"
                    @refresh-data="refreshData"
                    @remove="handleRemoveInstalledPlugin"
                    @rating="applyPluginRating"
                    @action-done="
                      pluginId => {
                        pluginActions[pluginId] = false
                      }
                    "
                    @drop-to-folder="(event, folderName) => handleDropToFolder(event, folderName)"
                  />
                </template>
              </ProgressiveCardGrid>
            </template>

            <template v-else>
              <!-- 文件夹内：使用draggable排序 + 移出按钮 -->
              <Draggable
                v-if="canDragSort"
                v-model="draggableFolderPlugins"
                @end="saveFolderPluginOrder"
                @start="onDragStartPlugin"
                item-key="id"
                tag="div"
                class="grid gap-4 grid-plugin-card"
                group="plugins"
              >
                <template #item="{ element }">
                  <PluginMixedSortCard
                    :item="{ type: 'plugin', id: element.id, data: element, order: 0 }"
                    :plugin-statistics="PluginStatistics"
                    :plugin-actions="pluginActions"
                    :sortable="true"
                    :show-remove-button="true"
                    @refresh-data="refreshData"
                    @remove="handleRemoveInstalledPlugin"
                    @rating="applyPluginRating"
                    @action-done="
                      pluginId => {
                        pluginActions[pluginId] = false
                      }
                    "
                    @remove-from-folder="removeFromFolder"
                  />
                </template>
              </Draggable>
              <ProgressiveCardGrid
                v-else-if="shouldVirtualizeInstalledFolderList"
                :items="draggableFolderPlugins"
                :get-item-key="item => item.id"
                :min-item-width="256"
                :estimated-item-height="180"
              >
                <template #default="{ item }">
                  <PluginMixedSortCard
                    :item="{ type: 'plugin', id: item.id, data: item, order: 0 }"
                    :plugin-statistics="PluginStatistics"
                    :plugin-actions="pluginActions"
                    :sortable="false"
                    :show-remove-button="true"
                    @refresh-data="refreshData"
                    @remove="handleRemoveInstalledPlugin"
                    @rating="applyPluginRating"
                    @action-done="
                      pluginId => {
                        pluginActions[pluginId] = false
                      }
                    "
                    @remove-from-folder="removeFromFolder"
                  />
                </template>
              </ProgressiveCardGrid>
            </template>
          </div>

          <NoDataFound
            v-if="displayedFolders.length === 0 && displayedPlugins.length === 0 && isRefreshed"
            error-code="404"
            :error-title="t('common.noData')"
            :error-description="
              hasInstalledActiveFilter ? t('plugin.noMatchingContent') : t('plugin.pleaseInstallFromMarket')
            "
          />
        </div>
      </VWindowItem>
      <!-- 插件市场 -->
      <VWindowItem value="market" :transition="false" :reverse-transition="false">
        <div>
          <!-- 页内可折叠无框筛选条：取代菜单内套娃多选下拉框 -->
          <section
            v-if="filterMarketPluginDialog"
            class="mp-well market-filter-bar mb-3"
            :aria-label="t('common.filter')"
          >
            <div class="market-filter-bar__top">
              <VTextField
                :model-value="filterForm.name ?? ''"
                :placeholder="t('plugin.name')"
                :aria-label="t('plugin.name')"
                prepend-inner-icon="mdi-magnify"
                density="compact"
                variant="solo-filled"
                flat
                hide-details
                clearable
                class="mp-search-field market-filter-bar__search"
                @update:model-value="val => (filterForm.name = val ?? '')"
                @keyup.enter="submitMarketNameFilter"
              />

              <div class="market-filter-bar__sort" role="group" :aria-label="t('plugin.sortTitle')">
                <span class="market-filter-bar__label">{{ t('plugin.sortTitle') }}</span>
                <div class="mp-pill-strip">
                  <button
                    v-for="option in sortOptions"
                    :key="option.value"
                    type="button"
                    class="mp-toggle-pill"
                    :class="{ 'is-active': (activeSort || 'count') === option.value }"
                    :aria-pressed="(activeSort || 'count') === option.value"
                    @click="selectMarketSort(option.value)"
                  >
                    {{ option.title }}
                  </button>
                </div>
              </div>

              <div class="market-filter-bar__actions">
                <VBtn
                  v-if="!isFilterFormEmpty"
                  size="small"
                  variant="text"
                  color="secondary"
                  rounded="lg"
                  prepend-icon="mdi-restore"
                  @click="resetMarketFilters"
                >
                  {{ t('common.reset') }}
                </VBtn>
                <IconBtn
                  size="small"
                  :aria-label="t('common.close')"
                  :title="t('common.close')"
                  @click="closeMarketFilterMenu"
                >
                  <VIcon icon="mdi-chevron-up" size="18" />
                </IconBtn>
              </div>
            </div>

            <div
              v-if="labelFilterOptions.length > 0 || repoFilterOptions.length > 0 || authorFilterOptions.length > 0"
              class="market-filter-bar__facets"
            >
              <div v-if="labelFilterOptions.length > 0" class="market-filter-bar__row">
                <span class="market-filter-bar__label">{{ t('plugin.label') }}</span>
                <div class="mp-pill-strip market-filter-bar__pills" role="group" :aria-label="t('plugin.label')">
                  <button
                    v-for="item in labelFilterOptions"
                    :key="item"
                    type="button"
                    class="mp-toggle-pill"
                    :class="{ 'is-active': filterForm.label.includes(item) }"
                    :aria-pressed="filterForm.label.includes(item)"
                    @click="toggleMarketFilterOption('label', item)"
                  >
                    {{ item }}
                  </button>
                </div>
              </div>

              <div v-if="repoFilterOptions.length > 0" class="market-filter-bar__row">
                <span class="market-filter-bar__label">{{ t('plugin.repository') }}</span>
                <div class="mp-pill-strip market-filter-bar__pills" role="group" :aria-label="t('plugin.repository')">
                  <button
                    v-for="item in repoFilterOptions"
                    :key="item"
                    type="button"
                    class="mp-toggle-pill"
                    :class="{ 'is-active': filterForm.repo.includes(item) }"
                    :aria-pressed="filterForm.repo.includes(item)"
                    @click="toggleMarketFilterOption('repo', item)"
                  >
                    {{ item }}
                  </button>
                </div>
              </div>

              <div v-if="authorFilterOptions.length > 0" class="market-filter-bar__row">
                <span class="market-filter-bar__label">{{ t('plugin.author') }}</span>
                <div class="mp-pill-strip market-filter-bar__pills" role="group" :aria-label="t('plugin.author')">
                  <button
                    v-for="item in authorFilterOptions"
                    :key="item"
                    type="button"
                    class="mp-toggle-pill"
                    :class="{ 'is-active': filterForm.author.includes(item) }"
                    :aria-pressed="filterForm.author.includes(item)"
                    @click="toggleMarketFilterOption('author', item)"
                  >
                    {{ item }}
                  </button>
                </div>
              </div>
            </div>
          </section>

          <LoadingBanner
            v-if="
              (!isAppMarketLoaded && !marketLoadError) || (isMarketRefreshing && displayUninstalledList.length === 0)
            "
            class="mt-12"
          />
          <NoDataFound
            v-if="marketLoadError && !isAppMarketLoaded"
            error-code="500"
            :error-title="t('common.serverConnectionFailed')"
            :error-description="t('common.troubleshooting')"
          >
            <template #button>
              <VBtn color="primary" variant="tonal" size="small" rounded="lg" @click="refreshMarket()">
                {{ t('common.retry') }}
              </VBtn>
            </template>
          </NoDataFound>
          <!-- 资源列表 -->
          <VInfiniteScroll
            v-if="isAppMarketLoaded && !(isMarketRefreshing && displayUninstalledList.length === 0)"
            :key="marketScrollKey"
            mode="intersect"
            side="end"
            :items="displayUninstalledList"
            @load="loadMarketMore"
            class="overflow-visible"
          >
            <template #loading />
            <template #empty />
            <ProgressiveCardGrid
              v-if="displayUninstalledList.length > 0"
              :items="displayUninstalledList"
              :get-item-key="item => `${item.id}_v${item.plugin_version}`"
              :min-item-width="256"
              :estimated-item-height="260"
            >
              <template #default="{ item }">
                <PluginAppCard :plugin="item" :count="PluginStatistics[item.id || '0']" @install="pluginInstalled" />
              </template>
            </ProgressiveCardGrid>
          </VInfiniteScroll>
          <NoDataFound
            v-if="displayUninstalledList.length === 0 && isAppMarketLoaded"
            error-code="404"
            :error-title="t('common.noData')"
            :error-description="t('plugin.allPluginsInstalled')"
          />
        </div>
      </VWindowItem>
    </VWindow>
  </div>
</template>

<style scoped lang="scss">
/* stylelint-disable selector-pseudo-class-no-unknown */

.plugin-sort-bar {
  padding: 8px 12px;
}

.plugin-filter-menu-card {
  border: 1px solid var(--mp-border-card);
  border-radius: 10px !important;
  background-color: rgb(var(--v-theme-surface)) !important;
  max-inline-size: min(320px, calc(100vw - 24px));
}

.plugin-filter-menu-card :deep(.v-field) {
  border-radius: 8px;
  font-size: 13px;
}

.market-filter-bar {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
}

.market-filter-bar__top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
}

.market-filter-bar__search {
  flex: 1 1 180px;
  max-inline-size: 260px;
  min-inline-size: 160px;
}

.market-filter-bar__sort {
  display: flex;
  flex: 1 1 auto;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  min-inline-size: 0;
}

.market-filter-bar__actions {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 4px;
  margin-inline-start: auto;
}

.market-filter-bar__facets {
  display: flex;
  flex-direction: column;
  gap: 8px;
  border-block-start: 1px solid var(--mp-hairline);
  padding-block-start: 10px;
}

.market-filter-bar__row {
  display: grid;
  align-items: start;
  gap: 8px;
  grid-template-columns: 44px minmax(0, 1fr);
}

.market-filter-bar__label {
  flex-shrink: 0;
  color: rgba(var(--v-theme-on-surface), 0.56);
  font-size: 12px;
  font-weight: 500;
  line-height: 26px;
  white-space: nowrap;
}

.market-filter-bar__pills {
  max-block-size: 64px;
  overflow-y: auto;
  scrollbar-width: thin;
}

@media (width <= 600px) {
  .market-filter-bar {
    padding: 10px 12px;
  }

  .market-filter-bar__search {
    max-inline-size: none;
  }

  .market-filter-bar__row {
    gap: 4px;
    grid-template-columns: 1fr;
  }

  .market-filter-bar__label {
    line-height: 1.3;
  }

  .grid-plugin-card {
    gap: 10px !important;
  }

  :deep(.progressive-card-grid__track) {
    gap: 10px !important;
  }
}
</style>
