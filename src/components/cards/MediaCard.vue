<script lang="ts">
import type { MediaInfo } from '@/api/types'
import { ref } from 'vue'

const activeTouchMediaCardId = ref<number | null>(null)
let mediaCardIdSeed = 0

// 模块级媒体补充详情缓存、在途请求合并与视口高并发静默预热队列
const mediaCardDetailCache = new Map<string, Partial<MediaInfo>>()
const mediaCardDetailInflight = new Map<string, Promise<Partial<MediaInfo> | null>>()
const DETAIL_PREFETCH_CONCURRENCY = 8
let activeDetailPrefetchCount = 0
const detailPrefetchQueue: Array<() => Promise<void>> = []

function pumpDetailPrefetchQueue() {
  while (activeDetailPrefetchCount < DETAIL_PREFETCH_CONCURRENCY && detailPrefetchQueue.length > 0) {
    const nextTask = detailPrefetchQueue.shift()!
    activeDetailPrefetchCount += 1
    void nextTask().finally(() => {
      activeDetailPrefetchCount -= 1
      pumpDetailPrefetchQueue()
    })
  }
}

export function clearMediaCardDetailCache() {
  mediaCardDetailCache.clear()
  mediaCardDetailInflight.clear()
  detailPrefetchQueue.length = 0
}
</script>

<script lang="ts" setup>
import { useFallbackImage } from '@/composables/useFallbackImage'
import { getDisplayImageUrl, getLogoUrl } from '@/utils/imageUtils'
import api, { isRequestCanceledError } from '@/api'
import { formatRating } from '@/@core/utils/formatters'
import type { Site } from '@/api/types'
import router from '@/router'
import { useGlobalSettingsStore, useUserStore } from '@/stores'
import { mediaTypeDict } from '@/api/constants'
import { openSharedDialog } from '@/composables/useSharedDialog'
import {
  fetchMediaSubscribedSeasons,
  useMediaSubscribe,
  type SeasonSubscribeModes,
  type SubscribedSeasonModesByGroup,
  type SubscribedSeasonsByGroup,
} from '@/composables/useMediaSubscribe'
import { resolveMediaSubscribeIdentity, resolveMediaSubscribeKey } from '@/utils/subscribeIdentity'
import {
  getCachedMediaExistsStatus,
  getCachedMediaSubscribeStatus,
  setCachedMediaExistsStatus,
} from '@/utils/mediaStatusCache'

const SearchSiteDialog = defineAsyncComponent(() => import('@/components/dialog/SearchSiteDialog.vue'))

const TMDB_GENRE_ID_MAP: Record<number, string> = {
  12: '冒险',
  14: '奇幻',
  16: '动画',
  18: '剧情',
  27: '恐怖',
  28: '动作',
  35: '喜剧',
  36: '历史',
  37: '西部',
  53: '惊悚',
  80: '犯罪',
  99: '纪录片',
  878: '科幻',
  9648: '悬疑',
  10402: '音乐',
  10749: '爱情',
  10751: '家庭',
  10752: '战争',
  10759: '动作冒险',
  10762: '儿童',
  10763: '新闻',
  10764: '真人秀',
  10765: '科幻奇幻',
  10766: '肥皂剧',
  10767: '脱口秀',
  10768: '战争政治',
  10770: '电视电影',
}

interface MediaCardMedia extends MediaInfo {
  total_episode?: number
  episode_count?: number
  genre_ids?: number[]
}

// 输入参数
const props = defineProps({
  media: Object as PropType<MediaCardMedia>,
  width: String,
  height: String,
})

// 全局设置
const globalSettingsStore = useGlobalSettingsStore()
const globalSettings = globalSettingsStore.globalSettings
const userStore = useUserStore()

// 主题自适应缺图占位资源（亮色 / 暗色独立设计）
const { fallbackImage, isDarkTheme } = useFallbackImage()

// 图片加载状态
const isImageLoaded = ref(false)

// 图片加载失败
const imageLoadError = ref(false)

// 是否存在有效的远端海报地址（排除空字符串与纯空白）
const normalizedPosterPath = computed(() => props.media?.poster_path?.trim() || '')

// 是否正展示无海报/破图占位形态
const isFallbackPoster = computed(() => imageLoadError.value || !normalizedPosterPath.value)

// 图片请求代际隔离复用卡片的迟到事件。
const imageRequestRevision = ref(0)

// 当前订阅状态
const isSubscribed = ref(false)

// 本地存在状态
const isExists = ref(false)

// 视口懒加载与状态查询落定标记（用于 keep-alive 切页取消请求后在 onActivated 中恢复查询，并串行化快速往返）
let hasEnteredViewport = false
let subscribeStatusSettled = false
let subscribeStatusCanceled = false
let existsStatusSettled = false
let existsStatusCanceled = false
let statusRevision = 0
let pendingStatusCheck: Promise<unknown> | undefined
let isCardActive = false

// 当前媒体已订阅的季号
const subscribedSeasons = ref<number[]>([])

// 当前媒体已订阅季的订阅模式
const subscribedSeasonModes = ref<SeasonSubscribeModes>({})

// 按剧集组隔离的已订阅季与订阅模式
const subscribedSeasonsByGroup = ref<SubscribedSeasonsByGroup>({})
const subscribedSeasonModesByGroup = ref<SubscribedSeasonModesByGroup>({})

const subscribedSeasonsLoaded = ref(false)

const subscribedSeasonsLoading = ref(false)

// 悬停/展开懒加载补齐的元数据副本（初始化即同步读取模块级缓存，避免重复闪烁与延迟顶动）
const initialMediaId = resolveMediaSubscribeKey(props.media)
const lazyDetail = shallowRef<Partial<MediaInfo> | null>(
  initialMediaId ? (mediaCardDetailCache.get(initialMediaId) ?? null) : null,
)
let hoverDetailTimer: ReturnType<typeof setTimeout> | null = null
let viewportPrefetchTimer: ReturnType<typeof setTimeout> | null = null
let queuedPrefetchTask: (() => Promise<void>) | null = null

// 来源角标字典
const sourceIconDict: Record<string, string> = {
  themoviedb: getLogoUrl('tmdb'),
  douban: getLogoUrl('douban'),
  bangumi: getLogoUrl('bangumi'),
}

const hasSourceBadge = computed(() =>
  Boolean(props.media?.source && (props.media.source === 'anilist' || sourceIconDict[props.media.source])),
)

// 绑定MediaCard元素
const mediaCardRef = ref<HTMLElement | null>(null)

// 创建Intersection Observer实例
const observer = ref<IntersectionObserver | null>(null)

// 所有站点
const allSites = ref<Site[]>([])

// 选中的站点
const selectedSites = ref<number[]>([])

// 搜索菜单显示状态
const searchMenuShow = ref(false)

const mediaCardId = ++mediaCardIdSeed

// 粗指针设备使用点击展开详情，避免 iOS 返回后沿用 VHover 的触摸态。
const isTouchLikePointer = ref(
  typeof window !== 'undefined' && Boolean(window.matchMedia?.('(hover: none), (pointer: coarse)').matches),
)

function isSlashSeparatedSubtitle(text?: string) {
  if (!text || !text.includes(' / ')) return false
  const slashIndex = text.indexOf(' / ')
  return Boolean(text.slice(0, slashIndex).trim() && text.slice(slashIndex + 3).trim())
}

function isYearLikeSegment(segment: string) {
  return /^(?:19|20)\d{2}(?:[-./(（].*)?$/.test(segment.trim())
}

// 解析豆瓣 card_subtitle 等斜杠副标题（剥离首段年份，提取地区/类型标签与末尾主演）
const parsedSubtitle = computed(() => {
  const raw = props.media?.overview?.trim()
  if (!raw || !isSlashSeparatedSubtitle(raw)) {
    return { actors: [] as string[], tags: [] as string[] }
  }
  const segments = raw
    .split(' / ')
    .map(item => item.trim())
    .filter(item => Boolean(item) && !isYearLikeSegment(item))

  const tags = segments
    .slice(0, 2)
    .flatMap(seg => seg.split(/\s+/))
    .filter(Boolean)
  const actors = segments.length >= 3 ? segments[segments.length - 1].split(/\s+/).filter(Boolean) : []

  return { actors, tags }
})

const META_EDGE_CHARS = new Set(['[', ']', '(', ')', '（', '）', '"', "'", '“', '”', '‘', '’'])

function sanitizeMetaToken(value: string) {
  let start = 0
  let end = value.length
  while (start < end && (value[start] <= ' ' || META_EDGE_CHARS.has(value[start]))) start += 1
  while (end > start && (value[end - 1] <= ' ' || META_EDGE_CHARS.has(value[end - 1]))) end -= 1
  return value.slice(start, end)
}

// 第 1 行：分类与风格标签（不含年份，最多取前 5 个以“ · ”连接，单行超长省略）
const cardTagsText = computed(() => {
  const tags: string[] = []
  const pushTag = (raw?: unknown) => {
    const label = sanitizeMetaToken(
      typeof raw === 'string'
        ? raw
        : raw && typeof raw === 'object' && 'name' in raw
          ? String((raw as { name?: unknown }).name ?? '')
          : '',
    )
    if (label && !isYearLikeSegment(label) && !tags.includes(label)) {
      tags.push(label)
    }
  }

  pushTag(props.media?.category || lazyDetail.value?.category)
  const rawGenres = props.media?.genres?.length ? props.media.genres : lazyDetail.value?.genres
  if (Array.isArray(rawGenres) && rawGenres.length > 0) {
    rawGenres.forEach(pushTag)
  } else if (Array.isArray(props.media?.genre_ids)) {
    props.media.genre_ids.forEach(id => pushTag(TMDB_GENRE_ID_MAP[id]))
  }
  parsedSubtitle.value.tags.forEach(pushTag)

  return tags.slice(0, 5).join(' · ')
})

// 第 2 行：演员名单（不含年份与外层括号，最多取前 5 位以“ / ”连接，单行超长省略）
const cardActorsText = computed(() => {
  const names: string[] = []
  const pushActor = (actor: unknown) => {
    const name = sanitizeMetaToken(
      typeof actor === 'string'
        ? actor
        : actor && typeof actor === 'object'
          ? String((actor as { name?: unknown; title?: unknown }).name ?? (actor as { title?: unknown }).title ?? '')
          : '',
    )
    if (name && !names.includes(name)) {
      names.push(name)
    }
  }

  const rawActors = props.media?.actors?.length ? props.media.actors : lazyDetail.value?.actors
  if (Array.isArray(rawActors) && rawActors.length > 0) {
    rawActors.forEach(pushActor)
  } else {
    parsedSubtitle.value.actors.forEach(pushActor)
  }

  return names.slice(0, 5).join(' / ')
})

function clearHoverDetailTimer() {
  if (hoverDetailTimer !== null) {
    clearTimeout(hoverDetailTimer)
    hoverDetailTimer = null
  }
}

function clearViewportPrefetch() {
  if (viewportPrefetchTimer !== null) {
    clearTimeout(viewportPrefetchTimer)
    viewportPrefetchTimer = null
  }
  if (queuedPrefetchTask) {
    const idx = detailPrefetchQueue.indexOf(queuedPrefetchTask)
    if (idx !== -1) detailPrefetchQueue.splice(idx, 1)
    queuedPrefetchTask = null
  }
}

async function fetchLazyMediaDetail() {
  if (props.media?.collection_id || cardActorsText.value) return
  const mediaId = getMediaId()
  if (!mediaId) return

  const cached = mediaCardDetailCache.get(mediaId)
  if (cached) {
    lazyDetail.value = cached
    return
  }

  let requestPromise = mediaCardDetailInflight.get(mediaId)
  if (!requestPromise) {
    requestPromise = api
      .get<MediaInfo, MediaInfo>(`media/${mediaId}`, {
        params: {
          include_images: false,
          type_name: props.media?.type,
          title: props.media?.title,
          year: props.media?.year,
        },
      })
      .then(detail => {
        if (!detail || typeof detail !== 'object') return null
        const summary: Partial<MediaInfo> = {
          actors: detail.actors,
          category: detail.category,
          genres: detail.genres,
        }
        mediaCardDetailCache.set(mediaId, summary)
        return summary
      })
      .catch(() => null)
      .finally(() => {
        mediaCardDetailInflight.delete(mediaId)
      })
    mediaCardDetailInflight.set(mediaId, requestPromise)
  }

  const resolved = await requestPromise
  if (resolved && getMediaId() === mediaId) {
    lazyDetail.value = resolved
  }
}

function scheduleViewportDetailPrefetch() {
  clearViewportPrefetch()
  if (props.media?.collection_id || cardActorsText.value) return
  const mediaId = getMediaId()
  if (!mediaId) return
  const cached = mediaCardDetailCache.get(mediaId)
  if (cached) {
    lazyDetail.value = cached
    return
  }

  viewportPrefetchTimer = setTimeout(() => {
    viewportPrefetchTimer = null
    const task = async () => {
      queuedPrefetchTask = null
      await fetchLazyMediaDetail()
    }
    queuedPrefetchTask = task
    detailPrefetchQueue.push(task)
    pumpDetailPrefetchQueue()
  }, 40)
}

function handleCardMouseEnter() {
  void querySubscribedSeasons()
  clearHoverDetailTimer()
  if (props.media?.collection_id || cardActorsText.value) {
    return
  }

  const mediaId = getMediaId()
  if (!mediaId) return
  const cached = mediaCardDetailCache.get(mediaId)
  if (cached) {
    lazyDetail.value = cached
    return
  }

  // 该媒体已有在途预热请求时直接复用结果，避免额外等待悬停防抖计时器
  if (mediaCardDetailInflight.has(mediaId)) {
    void fetchLazyMediaDetail()
    return
  }

  hoverDetailTimer = setTimeout(() => {
    hoverDetailTimer = null
    // 悬停优先直查，取消队尾低优先预热任务
    clearViewportPrefetch()
    void fetchLazyMediaDetail()
  }, 80)
}

let searchSiteDialogController: ReturnType<typeof openSharedDialog> | null = null

function closeSearchSiteDialog() {
  searchSiteDialogController?.close()
  searchSiteDialogController = null
}

// 打开站点选择弹窗，并把选择结果交回当前媒体卡片继续搜索。
function openSearchSiteDialog() {
  searchSiteDialogController?.close()
  searchSiteDialogController = openSharedDialog(
    SearchSiteDialog,
    {
      sites: allSites.value,
      selected: selectedSites.value,
      mediaType: props.media?.type,
    },
    {
      close: () => {
        searchSiteDialogController = null
      },
      search: (sites: number[], ruleGroups?: string) => {
        searchSiteDialogController = null
        searchSites(sites, ruleGroups)
      },
    },
    { closeOn: ['close', 'search'] },
  )
}

// 查询所有站点
async function querySites() {
  try {
    const data: Site[] = await api.get('site/')

    // 过滤站点，只有启用的站点才显示
    allSites.value = data.filter(item => item.is_active)
  } catch (error) {
    console.log(error)
  }
}

// 查询用户选中的站点
async function querySelectedSites() {
  try {
    const result: { [key: string]: any } = await api.get('system/setting/public/IndexerSites')
    selectedSites.value = result.data?.value ?? []
  } catch (error) {
    console.log(error)
  }
}

// 获得mediaid
function getMediaId() {
  return resolveMediaSubscribeKey(props.media)
}

function getSubscribeStatusKey(season: number | null = props.media?.season ?? null) {
  return `${getMediaId()}::${season ?? 'all'}`
}

function getExistsStatusKey() {
  const identity = resolveMediaSubscribeIdentity(props.media)
  return [
    props.media?.tmdb_id ?? '',
    props.media?.title ?? '',
    props.media?.year ?? '',
    props.media?.season ?? '',
    props.media?.type ?? '',
    props.media?.source ?? '',
    props.media?.mediaid_prefix ?? '',
    props.media?.media_id ?? '',
    identity?.source ?? '',
    identity?.mediaId ?? '',
  ].join('::')
}

// 类型微圆点语义类名
function getTypeDotClass(type?: string) {
  if (type === '电影') return 'media-card__type-dot--movie'
  if (type === '电视剧') return 'media-card__type-dot--tv'
  return 'media-card__type-dot--other'
}

// 格式化海报卡片评分（十分制统一保留一位小数，如 8 -> 8.0）
function formatCardScore(rating?: number) {
  if (!rating) return ''
  if (rating <= 10) return Number(rating).toFixed(1)
  return formatRating(rating)
}

// 查询当前媒体是否已订阅
async function handleCheckSubscribe() {
  const revision = statusRevision
  const requestKey = getSubscribeStatusKey(props.media?.season ?? null)
  subscribeStatusCanceled = false
  try {
    const subscribed = await getCachedMediaSubscribeStatus(requestKey, () =>
      checkSubscribe(props.media?.season ?? null),
    )
    if (revision !== statusRevision || getSubscribeStatusKey(props.media?.season ?? null) !== requestKey) return
    isSubscribed.value = subscribed
    subscribeStatusSettled = true
  } catch (error) {
    if (revision !== statusRevision) return
    if (isRequestCanceledError(error)) {
      subscribeStatusCanceled = true
      return
    }
    console.error(error)
  }
}

let subscribedSeasonsRequestId = 0

async function querySubscribedSeasons() {
  if (
    props.media?.type !== '电视剧' ||
    !isSubscribed.value ||
    subscribedSeasonsLoaded.value ||
    subscribedSeasonsLoading.value
  ) {
    return
  }

  const requestId = ++subscribedSeasonsRequestId
  const targetMediaId = getMediaId()
  subscribedSeasonsLoading.value = true
  try {
    const snapshot = await fetchMediaSubscribedSeasons(props.media)
    if (requestId !== subscribedSeasonsRequestId || getMediaId() !== targetMediaId) return
    subscribedSeasonsByGroup.value = snapshot.seasonsByGroup
    subscribedSeasonModesByGroup.value = snapshot.modesByGroup
    subscribedSeasons.value = snapshot.allSeasons
    subscribedSeasonModes.value = snapshot.flatModes
    subscribedSeasonsLoaded.value = true
  } catch (error) {
    console.error(error)
  } finally {
    if (requestId === subscribedSeasonsRequestId) {
      subscribedSeasonsLoading.value = false
    }
  }
}

// 查询当前媒体是否已入库
async function handleCheckExists() {
  const revision = statusRevision
  const requestKey = getExistsStatusKey()
  const identity = resolveMediaSubscribeIdentity(props.media)
  existsStatusCanceled = false
  try {
    const exists = await getCachedMediaExistsStatus(requestKey, async () => {
      const result: { [key: string]: any } = await api.get('mediaserver/exists', {
        params: {
          tmdbid: props.media?.tmdb_id,
          title: props.media?.title,
          year: props.media?.year,
          season: props.media?.season,
          mtype: props.media?.type,
          media_source: identity?.source,
          media_id: identity?.mediaId,
        },
      })

      return Boolean(result.success)
    })

    if (revision !== statusRevision || getExistsStatusKey() !== requestKey) return
    isExists.value = exists
    setCachedMediaExistsStatus(requestKey, exists)
    existsStatusSettled = true
  } catch (error) {
    if (revision !== statusRevision) return
    if (isRequestCanceledError(error)) {
      existsStatusCanceled = true
      return
    }
    console.error(error)
  }
}

// 调用API检查是否已订阅，电视剧需要指定季
async function checkSubscribe(season: number | null) {
  return subscribeActions.checkSubscribe(season)
}

// 爱心订阅按钮响应
async function handleSubscribe() {
  await querySubscribedSeasons()
  subscribeActions.handleSubscribe()
}

// 打开详情页
function goMediaDetail(isHovering = false) {
  if (isHovering) {
    resetMediaCardDetailState()

    if (props.media?.collection_id) {
      // 跳转到合集列表
      router.push({
        path: `/browse/tmdb/collection/${props.media?.collection_id}`,
        query: {
          title: props.media?.title,
        },
      })
    } else {
      // 跳转到媒体详情页
      router.push({
        path: '/media',
        query: {
          mediaid: getMediaId(),
          title: props.media?.title,
          year: props.media?.year,
          type: props.media?.type,
        },
      })
    }
  }
}

// 当前卡片是否进入可操作详情态，桌面使用 hover，触摸端使用显式点击态。
function isMediaCardActive(isHovering: boolean | null | undefined) {
  return activeTouchMediaCardId.value === mediaCardId || (!isTouchLikePointer.value && Boolean(isHovering))
}

// 当前卡片详情层是否显示，保留图片错误和站点选择时的强制显示。
function isMediaCardDetailVisible(isHovering: boolean | null | undefined) {
  return isMediaCardActive(isHovering) || imageLoadError.value || searchMenuShow.value
}

// 清理移动端详情层展开态，避免路由返回后继续显示上一次的详情层。
function resetMediaCardDetailState() {
  clearHoverDetailTimer()
  if (activeTouchMediaCardId.value === mediaCardId) {
    activeTouchMediaCardId.value = null
  }
}

// 处理媒体卡片点击：触摸端第一次点击展开，展开后再次点击进入详情。
function handleMediaCardClick(isHovering: boolean | null | undefined) {
  if (isTouchLikePointer.value && !isMediaCardDetailVisible(isHovering)) {
    activeTouchMediaCardId.value = mediaCardId
    void querySubscribedSeasons()
    void fetchLazyMediaDetail()
    return
  }

  goMediaDetail(isMediaCardActive(isHovering) || isMediaCardDetailVisible(isHovering))
}

function handleDocumentPointerDown(event: PointerEvent) {
  if (!isTouchLikePointer.value || activeTouchMediaCardId.value !== mediaCardId) return
  if (!(event.target instanceof Node)) return
  if (mediaCardRef.value?.contains(event.target)) return

  resetMediaCardDetailState()
}

// 点击搜索
async function clickSearch() {
  if (allSites.value?.length == 0) {
    await querySites()
    await querySelectedSites()
  }
  if (allSites.value?.length > 0) {
    openSearchSiteDialog()
  } else {
    handleSearch()
  }
}

// 本次搜索选中的过滤规则参数（undefined 表示沿用系统默认规则）
const selectedRuleGroups = ref<string | undefined>(undefined)

// 开始搜索
function handleSearch() {
  router.push({
    path: '/resource',
    query: {
      keyword: getMediaId(),
      type: props.media?.type,
      area: 'title',
      title: props.media?.title,
      year: props.media?.year,
      season: props.media?.season,
      sites: selectedSites.value.join(','),
      ...(selectedRuleGroups.value ? { rule_groups: selectedRuleGroups.value } : {}),
    },
  })
}

// 搜索多站点
function searchSites(sites: number[], ruleGroups?: string) {
  selectedSites.value = sites
  selectedRuleGroups.value = ruleGroups
  handleSearch()
}

// 统一串行化状态补查，确保快速切页返回时等待旧被取消请求退出共享缓存后再按需补查。
async function runPendingStatusChecks(forceSubscribe = false, forceExists = false) {
  const revision = statusRevision
  if (pendingStatusCheck) {
    await pendingStatusCheck
  }
  if (!isCardActive || revision !== statusRevision || props.media?.collection_id) return
  const needSubscribe = forceSubscribe || subscribeStatusCanceled || !subscribeStatusSettled
  const needExists = forceExists || existsStatusCanceled || !existsStatusSettled
  if (!needSubscribe && !needExists) return

  const check = Promise.all([
    needSubscribe ? handleCheckSubscribe() : undefined,
    needExists ? handleCheckExists() : undefined,
  ])
  pendingStatusCheck = check
  await check
  if (pendingStatusCheck === check) {
    pendingStatusCheck = undefined
  }
}

// 懒加载检查
function handleCheckLazy() {
  if (props.media?.collection_id) {
    return
  }
  hasEnteredViewport = true
  void runPendingStatusChecks(true, true)
  scheduleViewportDetailPrefetch()
}

function stopIntersectionObserver() {
  observer.value?.disconnect()
  observer.value = null
}

// 在元素进入视窗时触发懒加载函数
function setupIntersectionObserver() {
  if (!isCardActive || observer.value || !mediaCardRef.value) return
  observer.value = new IntersectionObserver(
    entries => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          // 只要MediaCard进入视窗，就调用懒加载的操作
          handleCheckLazy()
          // 加载后销毁观察者实例
          stopIntersectionObserver()
        }
      })
    },
    { rootMargin: '120px 240px', threshold: 0.1 },
  )
  observer.value.observe(mediaCardRef.value)
}

// 计算图片地址
const getImgUrl: Ref<string> = computed(() => {
  if (isFallbackPoster.value) return fallbackImage.value
  const url = normalizedPosterPath.value.replace('original', 'w500')
  return getDisplayImageUrl(url, globalSettings.GLOBAL_IMAGE_CACHE)
})

// 缺图静态底签辅助元信息（年份 · 类型或标签摘要）
const fallbackCaptionSubtext = computed(() => {
  const parts: string[] = []
  if (props.media?.year) parts.push(String(props.media.year))
  if (cardTagsText.value) parts.push(cardTagsText.value)
  else if (getMediaTypeText(props.media?.type)) parts.push(getMediaTypeText(props.media?.type))
  return parts.join(' · ')
})

/** 为当前图片实例绑定不可跨媒体复用的成功与失败回调。 */
const imageRequest = computed(() => {
  const revision = imageRequestRevision.value
  const src = getImgUrl.value
  const usesFallback = isFallbackPoster.value

  return {
    handleError: () => {
      if (revision !== imageRequestRevision.value || usesFallback) return

      isImageLoaded.value = false
      imageLoadError.value = true
      imageRequestRevision.value += 1
    },
    handleLoad: () => {
      if (revision !== imageRequestRevision.value) return

      isImageLoaded.value = true
    },
    key: revision,
    src,
  }
})

// 获取媒体类型文本
function getMediaTypeText(type: string | undefined) {
  if (!type) return ''
  return mediaTypeDict[type]
}

const subscribeActions = useMediaSubscribe({
  media: () => props.media,
  isSubscribed,
  isExists: () => isExists.value,
  subscribedSeasons,
  subscribedSeasonModes,
  subscribedSeasonsByGroup,
  subscribedSeasonModesByGroup,
  primarySeason: () => props.media?.season ?? null,
  getSubscribeStatusKey,
})

watch(isSubscribed, subscribed => {
  subscribedSeasonsLoaded.value = false
  if (!subscribed) {
    subscribedSeasons.value = []
    subscribedSeasonModes.value = {}
    subscribedSeasonsByGroup.value = {}
    subscribedSeasonModesByGroup.value = {}
  }
})

watch(
  [() => props.media, () => props.media?.poster_path],
  ([media], [previousMedia]) => {
    imageRequestRevision.value += 1
    isImageLoaded.value = false
    imageLoadError.value = false
    // 海报补全只重置图片代际；详情和订阅状态绑定媒体对象身份。
    if (media === previousMedia) return

    resetMediaCardDetailState()
    clearViewportPrefetch()
    subscribedSeasonsRequestId += 1
    statusRevision += 1
    pendingStatusCheck = undefined
    isSubscribed.value = false
    isExists.value = false
    hasEnteredViewport = false
    subscribeStatusSettled = false
    subscribeStatusCanceled = false
    existsStatusSettled = false
    existsStatusCanceled = false
    const nextMediaId = resolveMediaSubscribeKey(media)
    lazyDetail.value = nextMediaId ? (mediaCardDetailCache.get(nextMediaId) ?? null) : null
    subscribedSeasons.value = []
    subscribedSeasonModes.value = {}
    subscribedSeasonsByGroup.value = {}
    subscribedSeasonModesByGroup.value = {}
    subscribedSeasonsLoaded.value = false
    subscribedSeasonsLoading.value = false
    stopIntersectionObserver()
    if (mediaCardRef.value) {
      setupIntersectionObserver()
    }
  },
  { flush: 'sync' },
)

onMounted(() => {
  isCardActive = true
  setupIntersectionObserver()
  if (isTouchLikePointer.value) {
    document.addEventListener('pointerdown', handleDocumentPointerDown)
  }
})

onActivated(() => {
  isCardActive = true
  resetMediaCardDetailState()
  if (props.media?.collection_id) return
  if (hasEnteredViewport) {
    void runPendingStatusChecks()
    scheduleViewportDetailPrefetch()
  } else {
    setupIntersectionObserver()
  }
})
onDeactivated(() => {
  isCardActive = false
  resetMediaCardDetailState()
  clearViewportPrefetch()
  closeSearchSiteDialog()
  stopIntersectionObserver()
})

onBeforeUnmount(() => {
  isCardActive = false
  statusRevision += 1
  pendingStatusCheck = undefined
  subscribedSeasonsRequestId += 1
  resetMediaCardDetailState()
  clearViewportPrefetch()
  closeSearchSiteDialog()
  document.removeEventListener('pointerdown', handleDocumentPointerDown)
  stopIntersectionObserver()
})
</script>

<template>
  <VHover>
    <template #default="hover">
      <!-- Hover 命中区域保持静止，避免卡片上浮后底边反复触发 mouseleave。 -->
      <div
        ref="mediaCardRef"
        v-bind="hover.props"
        class="media-card-hover-area"
        @mouseenter="handleCardMouseEnter"
        @mouseleave="clearHoverDetailTimer"
      >
        <VCard
          :height="props.height"
          :width="props.width"
          :ripple="false"
          class="app-hover-lift-card outline-none media-card"
          :class="{
            'app-hover-lift-card--hovering': isMediaCardActive(hover.isHovering),
            'media-card--image-loaded': isImageLoaded,
            'media-card--fallback': isFallbackPoster,
            'media-card--fallback-dark': isFallbackPoster && isDarkTheme,
            'media-card--fallback-light': isFallbackPoster && !isDarkTheme,
            'ring-1': isImageLoaded,
          }"
          @click.stop="handleMediaCardClick(hover.isHovering)"
        >
          <VImg
            :key="imageRequest.key"
            aspect-ratio="2/3"
            :src="imageRequest.src"
            class="media-card__poster object-cover aspect-w-2 aspect-h-3"
            cover
            @load="imageRequest.handleLoad"
            @error="imageRequest.handleError"
          >
            <template #placeholder>
              <div class="w-full h-full">
                <VSkeletonLoader class="object-cover aspect-w-2 aspect-h-3" />
              </div>
            </template>
          </VImg>

          <!-- 无海报态静态编目底签：未悬停时也可直接辨识片名，悬停展开详情层后无缝退场 -->
          <div
            v-if="isFallbackPoster && !isMediaCardDetailVisible(hover.isHovering) && props.media?.title"
            class="media-card__fallback-caption"
            :class="{ 'media-card__fallback-caption--with-source': hasSourceBadge }"
          >
            <div class="media-card__fallback-title" :title="props.media.title">
              {{ props.media.title }}
            </div>
            <div v-if="fallbackCaptionSubtext" class="media-card__fallback-sub" :title="fallbackCaptionSubtext">
              {{ fallbackCaptionSubtext }}
            </div>
          </div>

          <!-- 悬停/触摸展开详情层（直接包含 .media-card-title 以保持测试 parentElement 契约） -->
          <VCardText v-show="isMediaCardDetailVisible(hover.isHovering)" class="media-card__overlay">
            <div class="media-card__overlay-meta">
              <span
                v-if="props.media?.year || getMediaTypeText(props.media?.type)"
                class="media-card__overlay-pill media-card__overlay-year"
              >
                <span class="media-card__type-dot" :class="getTypeDotClass(props.media?.type)" />
                <span>{{ props.media?.year || getMediaTypeText(props.media?.type) }}</span>
              </span>
              <span v-else />
              <span v-if="props.media?.vote_average" class="media-card__overlay-pill media-card__overlay-score">
                <VIcon icon="mdi-star" size="11" class="media-card__score-star" />
                <span>{{ formatCardScore(props.media.vote_average) }}</span>
              </span>
            </div>

            <div class="media-card__overlay-spacer" />

            <h1 class="media-card-title" :title="props.media?.title">
              {{ props.media?.title }}
            </h1>

            <!-- 非合集卡固定预留双行元信息槽位，避免异步补齐标签/演员时将上方标题顶起跳动 -->
            <div
              v-if="!props.media?.collection_id || cardTagsText || cardActorsText"
              class="media-card__submeta"
              :class="{ 'media-card__submeta--reserved': !props.media?.collection_id }"
            >
              <p v-if="cardTagsText" class="media-card__meta-line media-card__tags" :title="cardTagsText">
                {{ cardTagsText }}
              </p>
              <p v-if="cardActorsText" class="media-card__meta-line media-card__actors" :title="cardActorsText">
                {{ cardActorsText }}
              </p>
            </div>

            <div v-if="props.media?.collection_id" class="media-card__collection-spacer" @click.stop="" />
            <div v-else class="media-card__actions" :class="{ 'media-card__actions--single': !userStore.superUser }">
              <button
                v-if="userStore.superUser"
                type="button"
                class="media-card__action-btn media-card__action-btn--search"
                aria-label="搜索"
                @click.stop="clickSearch"
              >
                <VIcon icon="mdi-magnify" size="13" />
                <span>搜索</span>
              </button>
              <button
                type="button"
                class="media-card__action-btn media-card__action-btn--subscribe"
                :class="{ 'media-card__action-btn--subscribed text-error': isSubscribed }"
                :aria-label="isSubscribed ? '已订阅' : '订阅'"
                @click.stop="handleSubscribe"
              >
                <VIcon :icon="isSubscribed ? 'mdi-heart' : 'mdi-heart-outline'" size="13" />
                <span>{{ isSubscribed ? '已订阅' : '订阅' }}</span>
              </button>
            </div>
          </VCardText>

          <!-- 常态左上：轻量类型胶囊（进入详情遮罩时自动退场，不再遮挡文字） -->
          <div
            v-show="isImageLoaded && getMediaTypeText(props.media?.type) && !isMediaCardDetailVisible(hover.isHovering)"
            class="media-card__badge media-card__badge--type"
          >
            <span class="media-card__type-dot" :class="getTypeDotClass(props.media?.type)" />
            <span>{{ getMediaTypeText(props.media?.type) }}</span>
          </div>

          <!-- 常态右上：已入库徽章 或 金星评分胶囊 -->
          <ExistIcon v-if="isExists && !isMediaCardDetailVisible(hover.isHovering)" />
          <div
            v-else-if="isImageLoaded && props.media?.vote_average && !isMediaCardDetailVisible(hover.isHovering)"
            class="media-card__badge media-card__badge--score"
          >
            <VIcon icon="mdi-star" size="11" class="media-card__score-star" />
            <span>{{ formatCardScore(props.media?.vote_average) }}</span>
          </div>

          <!-- 常态右下：底座来源角标 -->
          <div
            v-if="!isMediaCardDetailVisible(hover.isHovering) && isImageLoaded && hasSourceBadge && !imageLoadError"
            class="media-card__source-badge"
          >
            <VIcon v-if="props.media?.source === 'anilist'" color="#02a9ff" icon="mdi-alpha-a-circle" size="16" />
            <VImg
              v-else-if="props.media?.source"
              cover
              :src="sourceIconDict[props.media.source]"
              class="media-card__source-img"
            />
          </div>
        </VCard>
      </div>
    </template>
  </VHover>
</template>
<style scoped lang="scss">
/* stylelint-disable selector-pseudo-class-no-unknown */

.media-card-hover-area {
  inline-size: 100%;
}

.media-card {
  position: relative;
  overflow: hidden;
  border: 1px solid var(--mp-border-card);
  border-radius: var(--app-surface-radius) !important;
  background: rgb(var(--v-theme-surface));
  box-shadow: var(--app-card-rest-shadow) !important;
  transition:
    border-color 0.2s ease,
    box-shadow 0.22s ease,
    transform 0.22s ease;
}

.media-card__poster :deep(.v-img__img) {
  transition: transform 0.28s cubic-bezier(0.22, 1, 0.36, 1);
}

.media-card.app-hover-lift-card--hovering {
  border-color: var(--mp-border-hover);
  box-shadow: var(--app-card-hover-shadow) !important;

  .media-card__poster :deep(.v-img__img) {
    transform: scale(1.035);
  }
}

/* 常态微胶囊角标 */
.media-card__badge {
  position: absolute;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 6px;
  background: rgba(12, 15, 24, 0.9);
  block-size: 20px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.24);
  color: rgba(248, 250, 252, 0.96);
  font-size: 11px;
  font-weight: 600;
  gap: 4px;
  inset-block-start: 7px;
  letter-spacing: 0.01em;
  line-height: 1;
  padding-inline: 6.5px;
  pointer-events: none;
  white-space: nowrap;
}

.media-card__badge--type {
  inset-inline-start: 7px;
}

.media-card__badge--score {
  font-variant-numeric: tabular-nums;
  inset-inline-end: 7px;
}

.media-card__type-dot {
  border-radius: 999px;
  block-size: 5px;
  flex-shrink: 0;
  inline-size: 5px;
}

.media-card__type-dot--movie {
  background: rgb(var(--v-theme-info));
}

.media-card__type-dot--tv {
  background: rgb(var(--v-theme-primary));
}

.media-card__type-dot--other {
  background: rgb(var(--v-theme-secondary));
}

.media-card__score-star {
  color: #fbbf24;
}

.media-card__source-badge {
  position: absolute;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 2px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 6px;
  background: rgba(12, 15, 24, 0.9);
  block-size: 20px;
  inline-size: 20px;
  inset-block-end: 6px;
  inset-inline-end: 6px;
  pointer-events: none;
}

.media-card__source-img {
  border-radius: 4px;
  block-size: 14px;
  inline-size: 14px;
}

/* 悬停详情遮罩层：悬浮即直接完整显示，无二次位移动画 */
.media-card__overlay {
  position: absolute;
  inset: 0;
  z-index: 4;
  display: flex;
  flex-direction: column;
  padding: 7px 10px 9px !important;
  background: linear-gradient(
    180deg,
    rgba(8, 11, 18, 0.44) 0%,
    rgba(8, 11, 18, 0.03) 26%,
    rgba(8, 11, 18, 0.12) 48%,
    rgba(8, 11, 18, 0.82) 70%,
    rgba(8, 11, 18, 0.94) 86%,
    rgba(8, 11, 18, 0.98) 100%
  );
  color: #f8fafc;
  cursor: pointer;
}

.media-card__overlay-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 5px;
  min-block-size: 20px;
}

.media-card__overlay-pill {
  display: inline-flex;
  align-items: center;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 6px;
  background: rgba(12, 15, 24, 0.9);
  block-size: 20px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.22);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  gap: 4px;
  line-height: 1;
  padding-inline: 6.5px;
  white-space: nowrap;
}

.media-card__overlay-year {
  min-inline-size: 0;
  overflow: hidden;
  color: rgba(248, 250, 252, 0.94);
  font-weight: 600;
}

.media-card__overlay-year > span:last-child {
  min-inline-size: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.media-card__overlay-score {
  flex-shrink: 0;
  color: rgba(248, 250, 252, 0.96);
  font-weight: 700;
  gap: 3px;
}

.media-card__overlay-spacer {
  flex: 1 1 auto;
  min-block-size: 12px;
}

.media-card-title {
  display: -webkit-box;
  overflow: hidden;
  margin: 0 0 4px;
  -webkit-box-orient: vertical;
  color: #fff;
  font-size: 14px;
  font-weight: 700;
  letter-spacing: -0.01em;
  -webkit-line-clamp: 2;
  line-height: 1.32;
  text-overflow: ellipsis;
  text-shadow: 0 1px 8px rgba(0, 0, 0, 0.68);
}

.media-card__submeta {
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  margin: 0 0 6px;
  gap: 2px;
  min-inline-size: 0;
}

.media-card__submeta--reserved {
  flex: 0 0 34px;
  block-size: 34px;
}

.media-card__meta-line {
  overflow: hidden;
  margin: 0;
  block-size: 16px;
  line-height: 16px;
  text-overflow: ellipsis;
  text-shadow: 0 1px 4px rgba(0, 0, 0, 0.65);
  white-space: nowrap;
  animation: media-card-meta-reveal 140ms ease-out both;
}

@keyframes media-card-meta-reveal {
  from {
    opacity: 0;
  }

  to {
    opacity: 1;
  }
}

.media-card__tags {
  color: rgba(226, 232, 240, 0.9);
  font-size: 11.5px;
  font-weight: 500;
}

.media-card__actors {
  color: rgba(203, 213, 225, 0.78);
  font-size: 11px;
}

.media-card__collection-spacer {
  block-size: 2px;
}

.media-card__actions {
  display: grid;
  gap: 6px;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  margin-block-start: 4px;
}

.media-card__actions--single {
  grid-template-columns: minmax(0, 1fr);
}

.media-card__action-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0 8px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 7px;
  background: rgba(255, 255, 255, 0.09);
  block-size: 26px;
  color: rgba(248, 250, 252, 0.92);
  cursor: pointer;
  font-size: 11.5px;
  font-weight: 500;
  gap: 4px;
  letter-spacing: 0.01em;
  line-height: 1;
  min-inline-size: 0;
  white-space: nowrap;
  transition:
    background-color 0.16s ease,
    border-color 0.16s ease,
    color 0.16s ease;
}

.media-card__action-btn:hover {
  border-color: rgba(255, 255, 255, 0.28);
  background: rgba(255, 255, 255, 0.17);
  color: #fff;
}

.media-card__action-btn:focus-visible {
  outline: 2px solid rgba(var(--v-theme-primary), 0.7);
  outline-offset: 1px;
}

.media-card__action-btn--subscribed {
  border-color: rgba(var(--v-theme-error), 0.45);
  background: rgba(var(--v-theme-error), 0.22);
  color: rgb(var(--v-theme-error)) !important;
}

.media-card__action-btn--subscribed:hover {
  border-color: rgba(var(--v-theme-error), 0.65);
  background: rgba(var(--v-theme-error), 0.32);
  color: rgb(var(--v-theme-error)) !important;
}

/* ===== 无海报 / 破图专属双主题视觉体系（暗色影院版 / 亮色编目版） ===== */
.media-card__fallback-caption {
  position: absolute;
  z-index: 2;
  display: flex;
  flex-direction: column;
  gap: 3px;
  inset-block-end: 0;
  inset-inline: 0;
  padding: 28px 10px 10px;
  pointer-events: none;
}

.media-card__fallback-caption--with-source {
  padding-inline-end: 30px;
}

.media-card__fallback-title {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  font-size: 13px;
  font-weight: 650;
  letter-spacing: -0.01em;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  line-height: 1.32;
  text-overflow: ellipsis;
}

.media-card__fallback-sub {
  overflow: hidden;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 暗色缺图：深影石墨无缝过渡，无断层发白 */
.media-card--fallback-dark {
  background: #171a24;

  .media-card__fallback-caption {
    background: linear-gradient(
      180deg,
      rgba(19, 22, 32, 0) 0%,
      rgba(16, 19, 28, 0.84) 48%,
      rgba(14, 17, 25, 0.96) 100%
    );
  }

  .media-card__fallback-title {
    color: rgba(244, 246, 251, 0.94);
  }

  .media-card__fallback-sub {
    color: rgba(184, 191, 210, 0.68);
  }

  .media-card__overlay {
    background: linear-gradient(
      180deg,
      rgba(13, 16, 24, 0.28) 0%,
      rgba(13, 16, 24, 0.02) 28%,
      rgba(13, 16, 24, 0.14) 50%,
      rgba(13, 16, 24, 0.84) 70%,
      rgba(13, 16, 24, 0.95) 86%,
      rgba(13, 16, 24, 0.98) 100%
    );
  }
}

/* 亮色缺图：白昼冷雾编目印刷感，角标、底签、悬停遮罩与按钮全套亮色协调 */
.media-card--fallback-light {
  background: #edf0f7;

  .media-card__badge,
  .media-card__overlay-pill,
  .media-card__source-badge {
    border-color: rgba(15, 23, 42, 0.09);
    background: rgba(255, 255, 255, 0.88);
    box-shadow: 0 2px 6px rgba(15, 23, 42, 0.08);
    color: #181a22;
  }

  .media-card__overlay-year,
  .media-card__overlay-score {
    color: #181a22;
  }

  .media-card__score-star {
    color: #d97706;
  }

  .media-card__fallback-caption {
    background: linear-gradient(
      180deg,
      rgba(232, 236, 245, 0) 0%,
      rgba(235, 238, 247, 0.86) 46%,
      rgba(241, 243, 249, 0.97) 100%
    );
  }

  .media-card__fallback-title {
    color: #181a22;
  }

  .media-card__fallback-sub {
    color: #5a6072;
  }

  .media-card__overlay {
    background: linear-gradient(
      180deg,
      rgba(246, 247, 252, 0.34) 0%,
      rgba(246, 247, 252, 0.02) 28%,
      rgba(241, 244, 250, 0.2) 48%,
      rgba(244, 246, 252, 0.88) 68%,
      rgba(248, 249, 253, 0.96) 84%,
      rgba(251, 252, 255, 0.99) 100%
    );
    color: #181a22;
  }

  .media-card-title {
    color: #181a22;
    text-shadow: none;
  }

  .media-card__meta-line {
    text-shadow: none;
  }

  .media-card__tags {
    color: #42485c;
  }

  .media-card__actors {
    color: #646b80;
  }

  .media-card__action-btn {
    border-color: rgba(15, 23, 42, 0.11);
    background: rgba(15, 23, 42, 0.055);
    color: #181a22;
  }

  .media-card__action-btn:hover {
    border-color: rgba(15, 23, 42, 0.2);
    background: rgba(15, 23, 42, 0.105);
    color: #0f172a;
  }

  .media-card__action-btn--subscribed {
    border-color: rgba(220, 38, 38, 0.3);
    background: rgba(220, 38, 38, 0.1);
    color: #dc2626 !important;
  }

  .media-card__action-btn--subscribed:hover {
    border-color: rgba(220, 38, 38, 0.48);
    background: rgba(220, 38, 38, 0.16);
    color: #dc2626 !important;
  }
}

@media (prefers-reduced-motion: reduce) {
  .media-card__meta-line {
    animation: none;
  }
}
</style>
