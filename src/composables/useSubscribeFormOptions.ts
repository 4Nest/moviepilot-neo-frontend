import { computed, readonly, ref } from 'vue'
import api from '@/api'
import type { DownloaderConf, FilterRuleGroup, Site, TransferDirectoryConf } from '@/api/types'
import { useI18n } from '@/composables/useChineseText'
import { buildDownloadDirectoryOptions, toDownloadPath } from '@/utils/downloadDirectory'
import { normalizeMediaSource } from '@/utils/subscribeIdentity'
import { normalizeSubscribeSiteId, normalizeSubscribeSiteIds } from '@/utils/subscribeNormalize'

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

/** 合并主站点列表与全量站点兜底映射，统一以正整数站点 ID 为键。 */
function mergeSitesMap(primaryList: Site[], fallbackList: Site[] = []): Record<number, Site> {
  const map: Record<number, Site> = {}
  for (const site of fallbackList) {
    const id = normalizeSubscribeSiteId(site?.id)
    if (id !== null) map[id] = site
  }
  for (const site of primaryList) {
    const id = normalizeSubscribeSiteId(site?.id)
    if (id !== null) map[id] = site
  }
  return map
}

/** 构造站点下拉选项：仅暴露启用站点，并对表单已选中的非 RssSites / 停用 / 移除站点追加准确展示项。 */
export function buildSubscribeSiteOptions(
  activeSites: Site[],
  allSitesMap: Record<number, Site>,
  selectedIds: readonly unknown[] | null | undefined,
  formatUnknownSite: (id: number) => string,
): SubscribeSiteOption[] {
  const activeOptions: SubscribeSiteOption[] = []
  const activeIdSet = new Set<number>()
  for (const item of activeSites) {
    const siteId = normalizeSubscribeSiteId(item?.id)
    if (siteId === null || activeIdSet.has(siteId)) continue
    activeIdSet.add(siteId)
    activeOptions.push({
      title: item.name,
      value: siteId,
      inactive: false,
    })
  }

  const seenExtra = new Set<number>()
  const extraOptions: SubscribeSiteOption[] = []

  for (const id of normalizeSubscribeSiteIds(selectedIds)) {
    if (activeIdSet.has(id) || seenExtra.has(id)) continue
    seenExtra.add(id)
    const knownSite = allSitesMap[id]
    if (knownSite) {
      // 全量站点表命中的启用站点（仅未勾选在全局 RssSites 中）展示站点原名，不误标为已停用/已移除
      const isInactive = !knownSite.is_active
      extraOptions.push({
        title: isInactive ? `${knownSite.name}（已停用）` : knownSite.name,
        value: id,
        inactive: isInactive,
      })
    } else {
      extraOptions.push({
        title: formatUnknownSite(id),
        value: id,
        inactive: true,
      })
    }
  }

  return [...activeOptions, ...extraOptions]
}

/** 解析单个站点 ID 的可读展示名称（规范正整数并过滤 null/非法项；已知启用站点原名 / 停用站点标灰 / 未知移除兜底）。 */
export function resolveSubscribeSiteLabel(
  rawId: unknown,
  activeSites: Site[],
  allSitesMap: Record<number, Site>,
  formatUnknownSite: (siteId: number) => string,
): string {
  const id = normalizeSubscribeSiteId(rawId)
  if (id === null) return ''
  const active = activeSites.find(site => normalizeSubscribeSiteId(site?.id) === id)
  if (active) return active.name
  const known = allSitesMap[id]
  if (known) {
    return known.is_active ? known.name : `${known.name}（已停用）`
  }
  return formatUnknownSite(id)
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
  const filterRuleGroupsLoaded = ref(false)
  const downloaders = ref<DownloaderConf[]>([])
  const downloadersLoaded = ref(false)
  const downloadDirectories = ref<TransferDirectoryConf[]>([])
  const episodeGroups = ref<SubscribeEpisodeGroupSummary[]>([])
  let episodeGroupsRequestToken = 0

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

  function applySites(primaryList: Site[], fallbackList: Site[] = []) {
    allSitesMap.value = mergeSitesMap(primaryList, fallbackList)
    activeSites.value = primaryList.filter(site => site.is_active)
    sitesLoaded.value = true
  }

  /** 静默拉取全量站点表用于兜底解析非 RssSites 的已知站点名称，失败不影响主流程。 */
  async function loadAllSitesFallback(force: boolean): Promise<Site[]> {
    if (!force && isCacheFresh(sitesCache.all, cacheTtlMs)) {
      return sitesCache.all.data
    }
    try {
      const result = await dedupeRequest('sites:site/', () => api.get('site/') as Promise<Site[]>)
      const data = Array.isArray(result) ? result : []
      sitesCache.all = { data, updatedAt: Date.now() }
      return data
    } catch {
      return sitesCache.all?.data ?? []
    }
  }

  /** 拉取站点列表并拆分启用站点与全量站点映射（source=rss 时额外兜底拉取全量站点表解析名称）。 */
  async function loadSites(options: { source?: SubscribeSiteSource; force?: boolean } = {}): Promise<Site[]> {
    const source = options.source ?? defaultSiteSource
    const force = options.force ?? false
    if (!force && isCacheFresh(sitesCache[source], cacheTtlMs)) {
      const fallbackList = source === 'rss' ? await loadAllSitesFallback(false) : []
      applySites(sitesCache[source].data, fallbackList)
      return activeSites.value
    }

    const endpoint = source === 'all' ? 'site/' : 'site/rss'
    try {
      const [result, fallbackList] = await Promise.all([
        dedupeRequest(`sites:${endpoint}`, () => api.get(endpoint) as Promise<Site[]>),
        source === 'rss' ? loadAllSitesFallback(force) : Promise.resolve<Site[]>([]),
      ])
      const data = Array.isArray(result) ? result : []
      sitesCache[source] = { data, updatedAt: Date.now() }
      applySites(data, fallbackList)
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
      filterRuleGroupsLoaded.value = true
      return filterRuleGroups.value
    }

    try {
      const result = (await dedupeRequest('setting:UserFilterRuleGroups', () =>
        api.get('system/setting/UserFilterRuleGroups'),
      )) as SettingValueResponse<FilterRuleGroup[]>
      const list = Array.isArray(result?.data?.value) ? result.data.value : []
      filterRuleGroupsCache = { data: list, updatedAt: Date.now() }
      filterRuleGroups.value = list
      filterRuleGroupsLoaded.value = true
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
      downloadersLoaded.value = true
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
      downloadersLoaded.value = true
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

  /** 清空当前剧集组列表并作废仍在飞行中的剧集组请求，防止切换订阅时旧响应回写。 */
  function clearEpisodeGroups(): void {
    episodeGroupsRequestToken += 1
    episodeGroups.value = []
  }

  /** 拉取指定 TMDB ID 的剧集组列表；明确为非 TMDB 主来源时自动跳过，内置竞态保护。 */
  async function loadEpisodeGroups(
    tmdbId?: number | string | null,
    options: { mediaSource?: string | null; force?: boolean } = {},
  ): Promise<SubscribeEpisodeGroupSummary[]> {
    const requestToken = ++episodeGroupsRequestToken
    const normalizedSource = normalizeMediaSource(options.mediaSource)
    if (normalizedSource && normalizedSource !== 'themoviedb') {
      episodeGroups.value = []
      return episodeGroups.value
    }
    if (!tmdbId) {
      console.warn('tmdbid is not set or is empty')
      episodeGroups.value = []
      return episodeGroups.value
    }

    const cacheKey = String(tmdbId)
    const force = options.force ?? false
    const cached = episodeGroupsCache.get(cacheKey)
    if (!force && isCacheFresh(cached, cacheTtlMs)) {
      if (requestToken === episodeGroupsRequestToken) {
        episodeGroups.value = cached.data
      }
      return episodeGroups.value
    }

    try {
      const result = await dedupeRequest(
        `media:groups:${cacheKey}`,
        () => api.get(`media/groups/${cacheKey}`) as Promise<SubscribeEpisodeGroupSummary[]>,
      )
      const list = Array.isArray(result) ? result : []
      episodeGroupsCache.set(cacheKey, { data: list, updatedAt: Date.now() })
      if (requestToken !== episodeGroupsRequestToken) {
        return episodeGroups.value
      }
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

  /** 结合当前已选站点 ID 生成含非 RssSites / 停用 / 移除站点提示的下拉选项。 */
  function getSiteSelectOptions(
    selectedIds: readonly unknown[] | null | undefined,
    formatUnknownSite: (id: number) => string,
  ): SubscribeSiteOption[] {
    return buildSubscribeSiteOptions(activeSites.value, allSitesMap.value, selectedIds, formatUnknownSite)
  }

  /** 获取单个站点 ID 的可读名称（含非 RssSites / 停用 / 移除回退文案）。 */
  function getSiteLabel(id: unknown, formatUnknownSite: (siteId: number) => string): string {
    return resolveSubscribeSiteLabel(id, activeSites.value, allSitesMap.value, formatUnknownSite)
  }

  return {
    activeSites,
    allSitesMap,
    sitesLoaded,
    filterRuleGroups,
    filterRuleGroupsLoaded,
    filterRuleGroupOptions,
    downloaders,
    downloadersLoaded,
    downloaderOptions,
    downloadDirectories,
    targetDirectoryOptions,
    episodeGroups,
    clearEpisodeGroups,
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
