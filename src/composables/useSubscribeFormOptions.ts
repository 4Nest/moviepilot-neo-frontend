import { computed, readonly, ref } from 'vue'
import api from '@/api'
import type { DownloaderConf, FilterRuleGroup, Site, TransferDirectoryConf } from '@/api/types'
import { useI18n } from '@/composables/useChineseText'
import { buildDownloadDirectoryOptions, toDownloadPath } from '@/utils/downloadDirectory'
import { normalizeMediaSource } from '@/utils/subscribeIdentity'

/** 订阅站点下拉选项（兼容已停用/已移除站点的标灰展示）。 */
export interface SubscribeSiteOption {
  title: string
  value: number
  inactive?: boolean
}

/** 媒体剧集组摘要（ID 统一为字符串以兼容 TMDB 24 位十六进制 ID）。 */
export interface SubscribeEpisodeGroupSummary {
  id: string
  name: string
  group_count: number
  episode_count: number
}

export type SubscribeSiteSource = 'rss' | 'all'
export type SubscribeFormOptionScope = 'sites' | 'filterRuleGroups' | 'downloaders' | 'directories' | 'episodeGroups'

interface SettingValueResponse<T> {
  success?: boolean
  data?: { value?: T }
}

interface CacheEntry<T> {
  data: T
  updatedAt: number
}

export interface UseSubscribeFormOptionsConfig {
  /** 站点查询接口：rss -> site/rss，all -> site/（默认 rss）。 */
  siteSource?: SubscribeSiteSource
  /** 可选模块级缓存 TTL（毫秒）；默认 0 表示按需请求，大于 0 时启用跨调用缓存复用。 */
  cacheTtlMs?: number
}

const sitesCache: Record<SubscribeSiteSource, CacheEntry<Site[]> | null> = {
  all: null,
  rss: null,
}
let filterRuleGroupsCache: CacheEntry<FilterRuleGroup[]> | null = null
let downloadersCache: CacheEntry<DownloaderConf[]> | null = null
let directoriesCache: CacheEntry<TransferDirectoryConf[]> | null = null
const episodeGroupsCache = new Map<string, CacheEntry<SubscribeEpisodeGroupSummary[]>>()

const inFlightRequests = new Map<string, Promise<unknown>>()
const optionsRevision = ref(0)

function isCacheFresh<T>(entry: CacheEntry<T> | null | undefined, ttlMs: number): entry is CacheEntry<T> {
  return Boolean(entry && ttlMs > 0 && Date.now() - entry.updatedAt < ttlMs)
}

function dedupeRequest<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
  const existing = inFlightRequests.get(key) as Promise<T> | undefined
  if (existing) return existing
  const promise = fetcher()
  inFlightRequests.set(key, promise)
  const cleanup = () => {
    if (inFlightRequests.get(key) === promise) {
      inFlightRequests.delete(key)
    }
  }
  promise.then(cleanup, cleanup)
  return promise
}

/** 清空指定域或全部订阅表单选项缓存，并递增值以通知订阅方按需刷新。 */
export function invalidateSubscribeFormOptionsCache(scope?: SubscribeFormOptionScope): void {
  if (!scope || scope === 'sites') {
    sitesCache.rss = null
    sitesCache.all = null
  }
  if (!scope || scope === 'filterRuleGroups') {
    filterRuleGroupsCache = null
  }
  if (!scope || scope === 'downloaders') {
    downloadersCache = null
  }
  if (!scope || scope === 'directories') {
    directoriesCache = null
  }
  if (!scope || scope === 'episodeGroups') {
    episodeGroupsCache.clear()
  }
  optionsRevision.value += 1
}

/** 提供选项缓存失效版本号，供跨组件联动按需刷新。 */
export function useSubscribeFormOptionsRevision() {
  return readonly(optionsRevision)
}

/** 构造站点下拉选项：仅暴露启用站点，并对表单已选中的停用/移除站点追加标灰提示项。 */
export function buildSubscribeSiteOptions(
  activeSites: Site[],
  allSitesMap: Record<number, Site>,
  selectedIds: readonly number[] | null | undefined,
  formatUnknownSite: (id: number) => string,
): SubscribeSiteOption[] {
  const activeOptions: SubscribeSiteOption[] = activeSites.map(item => ({
    title: item.name,
    value: item.id,
    inactive: false,
  }))
  const activeIdSet = new Set(activeOptions.map(item => item.value))
  const seenInactive = new Set<number>()
  const inactiveOptions: SubscribeSiteOption[] = []

  for (const id of selectedIds ?? []) {
    if (activeIdSet.has(id) || seenInactive.has(id)) continue
    seenInactive.add(id)
    const knownSite = allSitesMap[id]
    inactiveOptions.push({
      title: knownSite ? `${knownSite.name}（已停用）` : formatUnknownSite(id),
      value: id,
      inactive: true,
    })
  }

  return [...activeOptions, ...inactiveOptions]
}

/** 解析单个站点 ID 的可读展示名称（启用站点原名 / 已知停用站点标灰文案 / 未知移除站点兜底文案）。 */
export function resolveSubscribeSiteLabel(
  id: number,
  activeSites: Site[],
  allSitesMap: Record<number, Site>,
  formatUnknownSite: (siteId: number) => string,
): string {
  const active = activeSites.find(site => site.id === id)
  if (active) return active.name
  const known = allSitesMap[id]
  return known ? `${known.name}（已停用）` : formatUnknownSite(id)
}

/** 统一拉取、缓存与按需刷新订阅表单选项源（站点、规则组、下载器、目录、剧集组）。 */
export function useSubscribeFormOptions(config: UseSubscribeFormOptionsConfig = {}) {
  const { t } = useI18n()
  const defaultSiteSource: SubscribeSiteSource = config.siteSource ?? 'rss'
  const cacheTtlMs = config.cacheTtlMs ?? 0

  const activeSites = ref<Site[]>([])
  const allSitesMap = ref<Record<number, Site>>({})
  const sitesLoaded = ref(false)
  const filterRuleGroups = ref<FilterRuleGroup[]>([])
  const downloaders = ref<DownloaderConf[]>([])
  const downloadDirectories = ref<TransferDirectoryConf[]>([])
  const episodeGroups = ref<SubscribeEpisodeGroupSummary[]>([])

  const filterRuleGroupOptions = computed(() =>
    filterRuleGroups.value.map(item => ({
      title: item.name,
      value: item.name,
    })),
  )

  const downloaderOptions = computed(() => [
    { title: t('common.default'), value: '' },
    ...downloaders.value.map(item => ({
      title: item.name,
      value: item.name,
    })),
  ])

  const targetDirectoryOptions = computed(() =>
    buildDownloadDirectoryOptions(downloadDirectories.value, toDownloadPath),
  )

  function applySites(list: Site[]) {
    allSitesMap.value = Object.fromEntries(list.map(site => [site.id, site]))
    activeSites.value = list.filter(site => site.is_active)
    sitesLoaded.value = true
  }

  /** 拉取站点列表并拆分启用站点与全量站点映射（支持按需强制刷新）。 */
  async function loadSites(options: { source?: SubscribeSiteSource; force?: boolean } = {}): Promise<Site[]> {
    const source = options.source ?? defaultSiteSource
    const force = options.force ?? false
    if (!force && isCacheFresh(sitesCache[source], cacheTtlMs)) {
      applySites(sitesCache[source].data)
      return activeSites.value
    }

    const endpoint = source === 'all' ? 'site/' : 'site/rss'
    try {
      const result = await dedupeRequest(`sites:${endpoint}`, () => api.get(endpoint) as Promise<Site[]>)
      const data = Array.isArray(result) ? result : []
      sitesCache[source] = { data, updatedAt: Date.now() }
      applySites(data)
      return activeSites.value
    } catch (error) {
      console.error(error)
      return activeSites.value
    }
  }

  /** 拉取用户自定义优先级规则组列表。 */
  async function loadFilterRuleGroups(options: { force?: boolean } = {}): Promise<FilterRuleGroup[]> {
    const force = options.force ?? false
    if (!force && isCacheFresh(filterRuleGroupsCache, cacheTtlMs)) {
      filterRuleGroups.value = filterRuleGroupsCache.data
      return filterRuleGroups.value
    }

    try {
      const result = (await dedupeRequest('setting:UserFilterRuleGroups', () =>
        api.get('system/setting/UserFilterRuleGroups'),
      )) as SettingValueResponse<FilterRuleGroup[]>
      const list = Array.isArray(result?.data?.value) ? result.data.value : []
      filterRuleGroupsCache = { data: list, updatedAt: Date.now() }
      filterRuleGroups.value = list
      return list
    } catch (error) {
      console.error(error)
      return filterRuleGroups.value
    }
  }

  /** 拉取下载器配置列表。 */
  async function loadDownloaders(options: { force?: boolean } = {}): Promise<DownloaderConf[]> {
    const force = options.force ?? false
    if (!force && isCacheFresh(downloadersCache, cacheTtlMs)) {
      downloaders.value = downloadersCache.data
      return downloaders.value
    }

    try {
      const result = await dedupeRequest(
        'download:clients',
        () => api.get('download/clients') as Promise<DownloaderConf[]>,
      )
      const list = Array.isArray(result) ? result : []
      downloadersCache = { data: list, updatedAt: Date.now() }
      downloaders.value = list
      return list
    } catch (error) {
      console.error('加载下载器设置失败:', error)
      return downloaders.value
    }
  }

  /** 拉取公开目录配置列表。 */
  async function loadDownloadDirectories(options: { force?: boolean } = {}): Promise<TransferDirectoryConf[]> {
    const force = options.force ?? false
    if (!force && isCacheFresh(directoriesCache, cacheTtlMs)) {
      downloadDirectories.value = directoriesCache.data
      return downloadDirectories.value
    }

    try {
      const result = (await dedupeRequest('setting:Directories', () =>
        api.get('system/setting/public/Directories'),
      )) as SettingValueResponse<TransferDirectoryConf[]>
      const list = result?.success === false ? [] : Array.isArray(result?.data?.value) ? result.data.value : []
      directoriesCache = { data: list, updatedAt: Date.now() }
      downloadDirectories.value = list
      return list
    } catch (error) {
      console.error(error)
      return downloadDirectories.value
    }
  }

  /** 拉取指定 TMDB ID 的剧集组列表；明确为非 TMDB 主来源时自动跳过。 */
  async function loadEpisodeGroups(
    tmdbId?: number | string | null,
    options: { mediaSource?: string | null; force?: boolean } = {},
  ): Promise<SubscribeEpisodeGroupSummary[]> {
    const normalizedSource = normalizeMediaSource(options.mediaSource)
    if (normalizedSource && normalizedSource !== 'themoviedb') {
      return episodeGroups.value
    }
    if (!tmdbId) {
      console.warn('tmdbid is not set or is empty')
      return episodeGroups.value
    }

    const cacheKey = String(tmdbId)
    const force = options.force ?? false
    const cached = episodeGroupsCache.get(cacheKey)
    if (!force && isCacheFresh(cached, cacheTtlMs)) {
      episodeGroups.value = cached.data
      return episodeGroups.value
    }

    try {
      const result = await dedupeRequest(
        `media:groups:${cacheKey}`,
        () => api.get(`media/groups/${cacheKey}`) as Promise<SubscribeEpisodeGroupSummary[]>,
      )
      const list = Array.isArray(result) ? result : []
      episodeGroupsCache.set(cacheKey, { data: list, updatedAt: Date.now() })
      episodeGroups.value = list
      return list
    } catch (error) {
      console.error(error)
      return episodeGroups.value
    }
  }

  /** 并行拉取全套订阅表单基础选项（站点、规则组、下载器、目录）。 */
  async function loadFormOptions(options: { force?: boolean; siteSource?: SubscribeSiteSource } = {}): Promise<void> {
    await Promise.all([
      loadSites({ source: options.siteSource, force: options.force }),
      loadFilterRuleGroups({ force: options.force }),
      loadDownloaders({ force: options.force }),
      loadDownloadDirectories({ force: options.force }),
    ])
  }

  /** 结合当前已选站点 ID 生成含停用/移除站点标灰提示的下拉选项。 */
  function getSiteSelectOptions(
    selectedIds: readonly number[] | null | undefined,
    formatUnknownSite: (id: number) => string,
  ): SubscribeSiteOption[] {
    return buildSubscribeSiteOptions(activeSites.value, allSitesMap.value, selectedIds, formatUnknownSite)
  }

  /** 获取单个站点 ID 的可读名称（含停用/移除回退文案）。 */
  function getSiteLabel(id: number, formatUnknownSite: (siteId: number) => string): string {
    return resolveSubscribeSiteLabel(id, activeSites.value, allSitesMap.value, formatUnknownSite)
  }

  return {
    activeSites,
    allSitesMap,
    sitesLoaded,
    filterRuleGroups,
    filterRuleGroupOptions,
    downloaders,
    downloaderOptions,
    downloadDirectories,
    targetDirectoryOptions,
    episodeGroups,
    loadSites,
    loadFilterRuleGroups,
    loadDownloaders,
    loadDownloadDirectories,
    loadEpisodeGroups,
    loadFormOptions,
    getSiteSelectOptions,
    getSiteLabel,
  }
}
