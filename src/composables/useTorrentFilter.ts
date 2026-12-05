import type { Context } from '@/api/types'
import { useChineseText } from '@/composables/useChineseText'

// 卡片视图的分组数据类型
interface SearchTorrent extends Context {
  more?: Array<Context>
}

interface GroupedItem {
  data: SearchTorrent
  originalIndex: number
}

// 筛选状态类型
export interface FilterState {
  filterForm: Record<string, string[]>
  filterOptions: Record<string, string[]>
  sortField: string
  sortType: 'asc' | 'desc'
}

// useTorrentFilter composable
export function useTorrentFilter() {
  const { t } = useChineseText()

  // 过滤表单
  const filterForm: Record<string, string[]> = reactive({
    site: [] as string[],
    season: [] as string[],
    releaseGroup: [] as string[],
    videoCode: [] as string[],
    freeState: [] as string[],
    edition: [] as string[],
    resolution: [] as string[],
    subtitle: [] as string[],
  })

  // 统一存储过滤选项
  const filterOptions: Record<string, string[]> = reactive({
    site: [] as string[],
    season: [] as string[],
    freeState: [] as string[],
    edition: [] as string[],
    resolution: [] as string[],
    videoCode: [] as string[],
    releaseGroup: [] as string[],
    subtitle: [] as string[],
  })

  // 排序字段
  const sortField = ref('default')
  // 排序方向
  const sortType = ref<'asc' | 'desc'>('desc')

  // 过滤项映射
  const filterTitles: Record<string, string> = {
    site: t('torrent.filterSite'),
    season: t('torrent.filterSeason'),
    freeState: t('torrent.filterFreeState'),
    videoCode: t('torrent.filterVideoCode'),
    edition: t('torrent.filterEdition'),
    resolution: t('torrent.filterResolution'),
    releaseGroup: t('torrent.filterReleaseGroup'),
    subtitle: t('torrent.filterSubtitle'),
  }

  // 排序中文名
  const sortTitles: Record<string, string> = {
    default: t('torrent.sortDefault'),
    site: t('torrent.sortSite'),
    size: t('torrent.sortSize'),
    seeder: t('torrent.sortSeeder'),
    publishTime: t('torrent.sortPublishTime'),
  }

  // 筛选后数据的原始索引列表
  const filteredIndices = ref<number[]>([])

  // 筛选后的总数量
  const totalFilteredCount = ref(0)

  // 缓存最近一次筛选结果，切换排序字段/方向时跳过全量选项计算与过滤
  let cachedFilteredRows: GroupedItem[] = []
  let cachedFilteredGroups: GroupedItem[][] = []

  function toSafeNumber(value: unknown): number {
    const num = Number(value)
    return Number.isFinite(num) ? num : 0
  }

  function toSafeTimestamp(value: unknown): number {
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0
    if (typeof value !== 'string') return 0
    const trimmed = value.trim()
    if (!trimmed) return 0
    const parsed = Date.parse(trimmed)
    if (Number.isFinite(parsed)) return parsed
    const normalized = Date.parse(trimmed.replace(' ', 'T'))
    return Number.isFinite(normalized) ? normalized : 0
  }

  function compareTorrents(a: Context, b: Context): number {
    const sortOrder = sortType.value === 'asc' ? 1 : -1
    const infoA = a.torrent_info
    const infoB = b.torrent_info
    let result = 0
    switch (sortField.value) {
      case 'site':
        result = (infoA?.site_name || '').localeCompare(infoB?.site_name || '')
        break
      case 'size':
        result = toSafeNumber(infoA?.size) - toSafeNumber(infoB?.size)
        break
      case 'seeder':
        result = toSafeNumber(infoA?.seeders) - toSafeNumber(infoB?.seeders)
        break
      case 'publishTime':
        result = toSafeTimestamp(infoA?.pubdate) - toSafeTimestamp(infoB?.pubdate)
        break
      case 'default':
      default:
        result = toSafeNumber(infoA?.pri_order) - toSafeNumber(infoB?.pri_order)
        break
    }
    return result * sortOrder
  }

  function buildGroupedCard(group: GroupedItem[]): { card: SearchTorrent; indices: number[] } {
    const sortedGroup = group.length > 1 ? [...group].sort((a, b) => compareTorrents(a.data, b.data)) : group
    const primary = sortedGroup[0]
    const rest = sortedGroup.slice(1).map(item => item.data)
    const card: SearchTorrent = rest.length > 0 ? { ...primary.data, more: rest } : { ...primary.data }
    return {
      card,
      indices: sortedGroup.map(item => item.originalIndex),
    }
  }

  // 各筛选维度从资源中取值的方式
  const dimensionValues: Record<string, (data: Context) => string | string[] | undefined> = {
    site: data => data.torrent_info?.site_name,
    season: data => data.meta_info?.season_episode,
    releaseGroup: data => data.meta_info?.resource_team,
    videoCode: data => data.meta_info?.video_encode,
    freeState: data => data.torrent_info?.volume_factor,
    edition: data => data.meta_info?.edition,
    resolution: data => data.meta_info?.resource_pix,
    // 与资源卡片一致，只使用站点明确标记的字幕标签，不从标题推断。
    subtitle: data => data.torrent_info?.labels?.filter(label => label === '中字' || label === '特效'),
  }

  /** 将单值元数据和多值字幕标签统一为候选值。 */
  function getDimensionValues(key: string, data: Context): string[] {
    const value = dimensionValues[key](data)
    return Array.isArray(value) ? value : value ? [value] : []
  }

  // 判断资源是否满足除 excludeKey 之外所有维度的已选条件
  function matchesFilters(data: Context, excludeKey?: string): boolean {
    for (const key in dimensionValues) {
      if (key === excludeKey) continue
      if (!match(filterForm[key], getDimensionValues(key, data))) return false
    }
    return true
  }

  // 初始化过滤选项：每个维度只收敛于其他维度已选条件，自身维度不限制自身；已选值始终保留
  function initOptions(items: Context[]) {
    for (const key in dimensionValues) {
      const options = new Set<string>()
      for (const data of items) {
        if (!matchesFilters(data, key)) continue
        for (const value of getDimensionValues(key, data)) options.add(value)
      }
      for (const selected of filterForm[key]) {
        options.add(selected)
      }
      filterOptions[key] = [...options]
    }
    sortSeasonOptions()
  }

  // 直接对季集选项进行排序的函数
  function sortSeasonOptions() {
    if (filterOptions.season.length <= 1) {
      return
    }

    const parsedOptions = filterOptions.season.map((option, index) => {
      const match = option.match(/^S(\d+)(?:-S(\d+))?\s*(?:E(\d+)(?:-E(\d+))?)?$/)

      if (!match) {
        return {
          original: option,
          seasonNum: 0,
          episodeNum: 0,
          maxEpisodeNum: 0,
          isWholeSeason: false,
          index,
        }
      }

      const seasonNum = parseInt(match[1], 10)
      const episodeNum = match[3] ? parseInt(match[3], 10) : 0
      const maxEpisodeNum = match[4] ? parseInt(match[4], 10) : episodeNum
      const isWholeSeason = !match[3]

      return {
        original: option,
        seasonNum,
        episodeNum,
        maxEpisodeNum,
        isWholeSeason,
        index,
      }
    })

    const wholeSeasons = parsedOptions.filter(item => item.isWholeSeason)
    const episodes = parsedOptions.filter(item => !item.isWholeSeason)

    wholeSeasons.sort((a, b) => {
      if (a.seasonNum !== b.seasonNum) {
        return b.seasonNum - a.seasonNum
      }
      return a.index - b.index
    })

    episodes.sort((a, b) => {
      if (a.seasonNum !== b.seasonNum) {
        return b.seasonNum - a.seasonNum
      }
      const aMaxEp = a.maxEpisodeNum || a.episodeNum
      const bMaxEp = b.maxEpisodeNum || b.episodeNum
      if (aMaxEp !== bMaxEp) {
        return bMaxEp - aMaxEp
      }
      if (a.episodeNum !== b.episodeNum) {
        return b.episodeNum - a.episodeNum
      }
      return a.index - b.index
    })

    const sortedOptions = [...wholeSeasons, ...episodes].map(item => item.original)
    filterOptions.season = sortedOptions
  }

  // 匹配过滤函数
  const match = (filter: Array<string>, values: string[]) =>
    filter.length === 0 || values.some(value => filter.includes(value))

  // 筛选列表视图数据（不分组）
  function filterRowData(items: Context[] | undefined): Context[] {
    // 重置状态
    filteredIndices.value = []
    cachedFilteredRows = []

    // 清空并重新初始化过滤选项
    for (const key in filterOptions) {
      filterOptions[key] = []
    }

    if (!items?.length) {
      totalFilteredCount.value = 0
      return []
    }

    // 级联收敛过滤选项
    initOptions(items)

    // 筛选数据
    const matchedRows: GroupedItem[] = []

    items.forEach((data, index) => {
      if (matchesFilters(data)) {
        matchedRows.push({ data, originalIndex: index })
      }
    })

    cachedFilteredRows = matchedRows
    totalFilteredCount.value = matchedRows.length

    // 排序并同步原始索引
    const sortedRows = [...matchedRows].sort((a, b) => compareTorrents(a.data, b.data))
    filteredIndices.value = sortedRows.map(item => item.originalIndex)

    return sortedRows.map(item => item.data)
  }

  // 筛选卡片视图数据（分组）
  function filterCardData(items: Context[] | undefined): SearchTorrent[] {
    // 重置状态
    filteredIndices.value = []
    cachedFilteredGroups = []

    // 清空并重新初始化过滤选项
    for (const key in filterOptions) {
      filterOptions[key] = []
    }

    if (!items?.length) {
      totalFilteredCount.value = 0
      return []
    }

    // 级联收敛过滤选项
    initOptions(items)

    // 数据分组
    const groupMap = new Map<string, GroupedItem[]>()

    items.forEach((item, index) => {
      const { torrent_info, meta_info } = item
      // group data
      const key = `${meta_info?.name}_${meta_info?.resource_pix}_${meta_info?.edition}_${meta_info?.resource_team}_${meta_info?.season_episode}_${torrent_info?.size}`
      const groupedItem = { data: item, originalIndex: index }
      const group = groupMap.get(key)
      if (group) {
        group.push(groupedItem)
      } else {
        groupMap.set(key, [groupedItem])
      }
    })

    // 筛选数据
    const matchedGroups: GroupedItem[][] = []
    let matchCount = 0

    groupMap.forEach(value => {
      if (value.length > 0) {
        const matchData = value.filter(item => matchesFilters(item.data))
        if (matchData.length > 0) {
          matchCount += matchData.length
          matchedGroups.push(matchData)
        }
      }
    })

    cachedFilteredGroups = matchedGroups
    totalFilteredCount.value = matchCount

    return resortCardData()
  }

  // 纯排序列表数据（不修改原数组引用）
  function sortData(data: Context[]): Context[] {
    return [...data].sort(compareTorrents)
  }

  // 纯排序卡片数据：按当前排序规则重选每组主卡并对分组排序
  function sortCardData(data: SearchTorrent[]): SearchTorrent[] {
    const regrouped = data.map(card => {
      const { more, ...base } = card
      const members: Context[] = Array.isArray(more) && more.length > 0 ? [base as Context, ...more] : [base as Context]
      const sortedMembers = members.length > 1 ? [...members].sort(compareTorrents) : members
      const [primary, ...rest] = sortedMembers
      return (rest.length > 0 ? { ...primary, more: rest } : { ...primary }) as SearchTorrent
    })

    return regrouped.sort(compareTorrents)
  }

  // 仅变更排序条件时重排已筛选列表（跳过选项重建和全量过滤）
  function resortRowData(fallbackData?: Context[]): Context[] {
    if (cachedFilteredRows.length > 0) {
      const sortedRows = [...cachedFilteredRows].sort((a, b) => compareTorrents(a.data, b.data))
      filteredIndices.value = sortedRows.map(item => item.originalIndex)
      return sortedRows.map(item => item.data)
    }
    return fallbackData?.length ? sortData(fallbackData) : []
  }

  // 仅变更排序条件时重选组内主卡并重排分组（跳过选项重建和全量过滤）
  function resortCardData(fallbackData?: SearchTorrent[]): SearchTorrent[] {
    if (cachedFilteredGroups.length > 0) {
      const builtGroups = cachedFilteredGroups.map(group => buildGroupedCard(group))
      builtGroups.sort((a, b) => compareTorrents(a.card, b.card))
      filteredIndices.value = builtGroups.flatMap(entry => entry.indices)
      return builtGroups.map(entry => entry.card)
    }
    return fallbackData?.length ? sortCardData(fallbackData) : []
  }

  // 计算已选择的过滤条件数量
  const getFilterCount = computed(() => {
    let count = 0
    for (const key in filterForm) {
      count += filterForm[key].length
    }
    return count
  })

  // 计算已选择的过滤条件
  const getSelectedFilters = computed(() => {
    const filters: Record<string, string[]> = {}
    for (const key in filterForm) {
      if (filterForm[key].length > 0) {
        filters[key] = [...filterForm[key]]
      }
    }
    return filters
  })

  // 移除单个过滤条件
  function removeFilter(key: string, value: string) {
    const index = filterForm[key].indexOf(value)
    if (index !== -1) {
      filterForm[key].splice(index, 1)
    }
  }

  // 清除所有过滤条件
  function clearAllFilters() {
    for (const key in filterForm) {
      filterForm[key] = []
    }
  }

  // 清除某个过滤项
  function clearFilter(key: string) {
    filterForm[key] = []
  }

  // 全选某个过滤项
  function selectAll(key: string) {
    filterForm[key] = [...filterOptions[key]]
  }

  // 给定过滤类型返回不同图标
  function getFilterIcon(key: string) {
    const icons: Record<string, string> = {
      site: 'mdi-server-network',
      season: 'mdi-television-classic',
      freeState: 'mdi-gift-outline',
      resolution: 'mdi-monitor-screenshot',
      videoCode: 'mdi-video-vintage',
      edition: 'mdi-quality-high',
      releaseGroup: 'mdi-account-group-outline',
      subtitle: 'mdi-subtitles-outline',
    }
    return icons[key] || 'mdi-filter-variant'
  }

  // 处理排序图标点击
  const handleSortIconClick = () => {
    sortType.value = sortType.value === 'asc' ? 'desc' : 'asc'
  }

  // 获取筛选后的原始索引列表
  function getFilteredIndices() {
    return filteredIndices.value
  }

  // 检查是否有活动的筛选条件
  function hasActiveFilters() {
    for (const key in filterForm) {
      if (filterForm[key] && filterForm[key].length > 0) {
        return true
      }
    }
    return false
  }

  // 获取当前筛选条件
  function getFilterForm() {
    const filters: Record<string, string[]> = {}
    for (const key in filterForm) {
      filters[key] = [...filterForm[key]]
    }
    return filters
  }

  // 设置筛选条件
  function setFilterForm(filters: Record<string, string[]>) {
    for (const key in filterForm) {
      filterForm[key] = filters[key] ? [...filters[key]] : []
    }
  }

  // 获取完整的筛选状态
  function getFilterState(): FilterState {
    return {
      filterForm: getFilterForm(),
      filterOptions: { ...filterOptions },
      sortField: sortField.value,
      sortType: sortType.value,
    }
  }

  // 设置完整的筛选状态
  function setFilterState(state: FilterState) {
    setFilterForm(state.filterForm)
    sortField.value = state.sortField
    sortType.value = state.sortType
  }

  return {
    // 状态
    filterForm,
    filterOptions,
    sortField,
    sortType,
    filteredIndices,
    totalFilteredCount,
    // 标题映射
    filterTitles,
    sortTitles,
    // 计算属性
    getFilterCount,
    getSelectedFilters,
    // 筛选方法
    filterRowData,
    filterCardData,
    sortData,
    sortCardData,
    resortRowData,
    resortCardData,
    // 操作方法
    removeFilter,
    clearAllFilters,
    clearFilter,
    selectAll,
    getFilterIcon,
    handleSortIconClick,
    // 状态管理方法
    getFilteredIndices,
    hasActiveFilters,
    getFilterForm,
    setFilterForm,
    getFilterState,
    setFilterState,
    sortSeasonOptions,
  }
}
