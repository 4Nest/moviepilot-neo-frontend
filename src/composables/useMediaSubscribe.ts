import { defineAsyncComponent, getCurrentInstance, onDeactivated, onUnmounted, ref, type Ref } from 'vue'
import { useToast } from 'vue-toastification'
import { useChineseText } from '@/composables/useChineseText'
import api, { getApiErrorMessage, isRequestCanceledError } from '@/api'
import { doneNProgress, startNProgress } from '@/api/nprogress'
import { formatSeason } from '@/@core/utils/formatters'
import type { MediaInfo, MediaSeason, Subscribe } from '@/api/types'
import { openSharedDialog } from '@/composables/useSharedDialog'
import { useConfirm } from '@/composables/useConfirm'
import { setCachedMediaSubscribeStatus } from '@/utils/mediaStatusCache'
import { notifySubscribeChanged } from '@/composables/useSubscribeRefresh'
import { useUserStore } from '@/stores'
import {
  hasAuthoritativeMediaId,
  isExternalDiscoverMedia,
  matchesSubscribeMedia,
  normalizeEpisodeGroup,
  resolveMediaSubscribeIdentity,
  resolveMediaSubscribeKey,
  type MediaSubscribeIdentity,
} from '@/utils/subscribeIdentity'
import { toBooleanFlag } from '@/utils/subscribeNormalize'

export type { MediaSubscribeIdentity }
export { hasAuthoritativeMediaId, isExternalDiscoverMedia, normalizeEpisodeGroup }
export { resolveMediaSubscribeIdentity as getMediaSubscribeIdentity, resolveMediaSubscribeKey as getMediaSubscribeId }
export type SubscribeMode = 'normal' | 'best_version' | 'best_version_full'

interface SubscribePayload {
  best_version?: number
  best_version_full?: number
}

interface SubscribeConfig {
  show_edit_dialog?: boolean
  best_version?: unknown
  best_version_full?: unknown
}

interface AddSubscribeOptions {
  openEditDialog?: boolean
  episodeGroup?: string
  manageProgress?: boolean
}

interface RemoveSubscribeOptions {
  confirm?: boolean
  episodeGroup?: string
  manageProgress?: boolean
}

interface UpdateSubscribeModeOptions {
  episodeGroup?: string
  manageProgress?: boolean
}

export type SubscribedSeasonsByGroup = Record<string, number[]>
export type SubscribedSeasonModesByGroup = Record<string, SeasonSubscribeModes>

interface UseMediaSubscribeOptions {
  media: () => MediaInfo | undefined
  isSubscribed?: Ref<boolean>
  isExists?: () => boolean
  seasonsSubscribed?: Ref<{ [key: number]: boolean }>
  subscribedSeasons?: Ref<number[]>
  subscribedSeasonModes?: Ref<SeasonSubscribeModes>
  subscribedSeasonsByGroup?: Ref<SubscribedSeasonsByGroup>
  subscribedSeasonModesByGroup?: Ref<SubscribedSeasonModesByGroup>
  primarySeason?: () => number | null
  getSubscribeStatusKey?: (season: number | null) => string
  onEditRemove?: () => void
}

const SubscribeEditDialog = defineAsyncComponent(() => import('@/components/dialog/SubscribeEditDialog.vue'))
const SubscribeModeDialog = defineAsyncComponent(() => import('@/components/dialog/SubscribeModeDialog.vue'))
const SubscribeSeasonDialog = defineAsyncComponent(() => import('@/components/dialog/SubscribeSeasonDialog.vue'))

export type SeasonSubscribeModes = Record<number, SubscribeMode>

export interface MediaSubscribedSeasonsSnapshot {
  matched: Subscribe[]
  seasonsByGroup: SubscribedSeasonsByGroup
  modesByGroup: SubscribedSeasonModesByGroup
  allSeasons: number[]
  flatModes: SeasonSubscribeModes
}

let inFlightSubscribeListPromise: Promise<Subscribe[]> | null = null

/** 查询全量订阅列表并在同周期并发调用间自动去重，避免卡片列表重复请求 GET subscribe/。 */
function fetchSubscribeListDeduped(): Promise<Subscribe[]> {
  if (inFlightSubscribeListPromise) return inFlightSubscribeListPromise
  const promise = api.get('subscribe/') as Promise<Subscribe[]>
  inFlightSubscribeListPromise = promise
  const cleanup = () => {
    if (inFlightSubscribeListPromise === promise) {
      inFlightSubscribeListPromise = null
    }
  }
  promise.then(cleanup, cleanup)
  return promise
}

/** 按剧集组维度归类电视剧已订阅季及对应订阅模式，避免跨剧集组状态串扰。 */
export function buildSubscribedSeasonsByGroup(subscribes: Subscribe[]): {
  seasonsByGroup: SubscribedSeasonsByGroup
  modesByGroup: SubscribedSeasonModesByGroup
} {
  const seasonSets = new Map<string, Set<number>>()
  const modesByGroup: SubscribedSeasonModesByGroup = {}

  for (const item of subscribes) {
    if (item.season === undefined || item.season === null) continue
    const groupKey = normalizeEpisodeGroup(item.episode_group)
    let set = seasonSets.get(groupKey)
    if (!set) {
      set = new Set<number>()
      seasonSets.set(groupKey, set)
    }
    set.add(item.season)
    if (!modesByGroup[groupKey]) modesByGroup[groupKey] = {}
    modesByGroup[groupKey][item.season] = getSubscribeMode(item)
  }

  const seasonsByGroup: SubscribedSeasonsByGroup = {}
  seasonSets.forEach((set, groupKey) => {
    seasonsByGroup[groupKey] = [...set].sort((a, b) => a - b)
  })
  return { seasonsByGroup, modesByGroup }
}

/** 从订阅列表中筛选指定电视剧媒体的全部已订阅季与模式（统一跨源身份匹配口径）。 */
export function collectMediaSubscribedSeasons(
  subscribes: Subscribe[],
  media: MediaInfo,
): MediaSubscribedSeasonsSnapshot {
  const matched = subscribes.filter(
    item =>
      item.type === '电视剧' && item.season !== undefined && item.season !== null && matchesSubscribeMedia(item, media),
  )
  const { seasonsByGroup, modesByGroup } = buildSubscribedSeasonsByGroup(matched)
  const allSeasons = [...new Set(matched.map(item => item.season as number))].sort((a, b) => a - b)
  const flatModes = matched.reduce<SeasonSubscribeModes>((acc, item) => {
    if (item.season !== undefined) acc[item.season] = getSubscribeMode(item)
    return acc
  }, {})

  return {
    matched,
    seasonsByGroup,
    modesByGroup,
    allSeasons,
    flatModes,
  }
}

/** 统一拉取并聚合指定电视剧媒体的已订阅季快照（供卡片、详情页、原生插件与外部源解析共用）。 */
export async function fetchMediaSubscribedSeasons(media: MediaInfo): Promise<MediaSubscribedSeasonsSnapshot> {
  const subscribes = await fetchSubscribeListDeduped()
  return collectMediaSubscribedSeasons(Array.isArray(subscribes) ? subscribes : [], media)
}

// 将订阅模式转换为后端订阅字段。
function getSubscribePayload(mode: SubscribeMode): SubscribePayload {
  return {
    best_version: mode === 'normal' ? 0 : 1,
    best_version_full: mode === 'best_version_full' ? 1 : 0,
  }
}

// 从订阅字段解析统一的订阅模式。
export function getSubscribeMode(subscribe: { best_version?: unknown; best_version_full?: unknown }): SubscribeMode {
  if (!toBooleanFlag(subscribe.best_version)) return 'normal'

  return toBooleanFlag(subscribe.best_version_full) ? 'best_version_full' : 'best_version'
}

// 从默认订阅配置解析订阅模式。
function getSubscribeConfigMode(config?: SubscribeConfig): SubscribeMode {
  return getSubscribeMode({
    best_version: config?.best_version,
    best_version_full: config?.best_version_full,
  })
}

// 获取订阅模式的本地化名称。
function getModeName(t: ReturnType<typeof useI18n>['t'], mode: SubscribeMode) {
  if (mode === 'normal') return t('dialog.subscribeMode.normal')
  if (mode === 'best_version') return t('dialog.subscribeMode.bestVersionEpisode')
  return t('dialog.subscribeMode.bestVersionFull')
}

function mergeResolvedMedia(origin: MediaInfo, resolved: MediaInfo): MediaInfo {
  return {
    ...origin,
    ...resolved,
    mediaid_prefix: resolved.mediaid_prefix,
    media_id: resolved.media_id,
    source: resolved.source,
    title: resolved.title || origin.title,
    year: resolved.year || origin.year,
    type: resolved.type || origin.type,
    poster_path: resolved.poster_path || origin.poster_path,
    season: origin.season ?? resolved.season,
  }
}

// 封装媒体卡片与详情页共用的订阅交互。
export function useMediaSubscribe(options: UseMediaSubscribeOptions) {
  const { t } = useChineseText()
  const $toast = useToast()
  const createConfirm = useConfirm()
  const episodeGroup = ref('')
  const internalSeasonsByGroup = ref<SubscribedSeasonsByGroup>({})
  const internalSeasonModesByGroup = ref<SubscribedSeasonModesByGroup>({})
  let hasInternalGroupTracking = false
  let lastOpenedGroupKey: string | null = null
  const route = useRoute()
  const userStore = useUserStore()
  let activeResolvedMedia: { origin: MediaInfo; resolved: MediaInfo } | null = null
  const activeDialogControllers = new Set<ReturnType<typeof openSharedDialog>>()

  function closeActiveDialogs() {
    activeDialogControllers.forEach(controller => controller.close())
    activeDialogControllers.clear()
  }

  function trackDialogController(controller: ReturnType<typeof openSharedDialog>) {
    activeDialogControllers.add(controller)
    return () => {
      activeDialogControllers.delete(controller)
    }
  }

  if (getCurrentInstance()) {
    onDeactivated(closeActiveDialogs)
    onUnmounted(closeActiveDialogs)
  }

  function getActiveSeasonsByGroupRef() {
    return options.subscribedSeasonsByGroup ?? (hasInternalGroupTracking ? internalSeasonsByGroup : undefined)
  }

  function getActiveSeasonModesByGroupRef() {
    return options.subscribedSeasonModesByGroup ?? (hasInternalGroupTracking ? internalSeasonModesByGroup : undefined)
  }

  // 获取调用方原始当前媒体。
  function originMedia() {
    return options.media()
  }

  // 获取本次订阅流程生效的目标媒体（若外部探索源已静默解析出权威媒体则优先使用）。
  function currentMedia() {
    const origin = originMedia()
    if (!origin) return undefined
    return activeResolvedMedia?.origin === origin ? activeResolvedMedia.resolved : origin
  }

  // 获取原始媒体的统一订阅标识（用于卡片初始状态检测）。
  function getOriginMediaId() {
    return resolveMediaSubscribeKey(originMedia())
  }

  // 获取当前生效目标媒体的统一订阅标识。
  function getMediaId() {
    return resolveMediaSubscribeKey(currentMedia())
  }

  // 获取主订阅入口默认对应的季号。
  function getPrimarySeason() {
    return options.primarySeason?.() ?? currentMedia()?.season ?? null
  }

  // 对外部探索源卡片静默解析权威媒体信息，并在电视剧场景同步已订阅季状态。
  async function resolveSubscribeTargetMedia(): Promise<{
    media: MediaInfo | undefined
    wasExternalResolved: boolean
  }> {
    const origin = originMedia()
    if (!origin) return { media: undefined, wasExternalResolved: false }
    if (activeResolvedMedia?.origin === origin) {
      return { media: activeResolvedMedia.resolved, wasExternalResolved: true }
    }
    if (!isExternalDiscoverMedia(origin)) {
      return { media: origin, wasExternalResolved: false }
    }

    try {
      const resolved: MediaInfo = await api.get(`media/${resolveMediaSubscribeKey(origin)}`, {
        params: {
          type_name: origin.type,
          title: origin.title,
          year: origin.year,
        },
      })
      if (resolved && typeof resolved === 'object' && hasAuthoritativeMediaId(resolved)) {
        const merged = mergeResolvedMedia(origin, resolved)
        activeResolvedMedia = { origin, resolved: merged }

        if (
          merged.type === '电视剧' &&
          (options.subscribedSeasons ||
            options.subscribedSeasonModes ||
            options.subscribedSeasonsByGroup ||
            options.subscribedSeasonModesByGroup)
        ) {
          try {
            const snapshot = await fetchMediaSubscribedSeasons(merged)
            if (options.subscribedSeasonsByGroup) {
              options.subscribedSeasonsByGroup.value = snapshot.seasonsByGroup
            } else {
              internalSeasonsByGroup.value = snapshot.seasonsByGroup
              hasInternalGroupTracking = true
            }
            if (options.subscribedSeasonModesByGroup) {
              options.subscribedSeasonModesByGroup.value = snapshot.modesByGroup
            } else {
              internalSeasonModesByGroup.value = snapshot.modesByGroup
            }
            const defaultSeasons = snapshot.seasonsByGroup[''] ?? []
            if (options.subscribedSeasons) {
              options.subscribedSeasons.value = defaultSeasons.length > 0 ? defaultSeasons : snapshot.allSeasons
            }
            if (options.subscribedSeasonModes) {
              options.subscribedSeasonModes.value =
                Object.keys(snapshot.modesByGroup[''] ?? {}).length > 0
                  ? { ...(snapshot.modesByGroup[''] ?? {}) }
                  : snapshot.flatModes
            }
          } catch {
            // 订阅列表辅助同步失败不阻断主订阅弹窗
          }
        }

        return { media: merged, wasExternalResolved: true }
      }
    } catch {
      // 外部词条解析失败时平滑回退使用原始卡片信息
    }

    return { media: origin, wasExternalResolved: false }
  }

  // 同步调用方状态和订阅状态缓存（按剧集组维度隔离，避免跨剧集组误覆盖）。
  function updateSubscribeStatus(
    season: number | null,
    subscribed: boolean,
    mode: SubscribeMode = 'normal',
    groupId = '',
  ) {
    const media = currentMedia()
    const groupKey = normalizeEpisodeGroup(groupId)

    if (media?.type === '电影' || season === null) {
      if (options.isSubscribed) options.isSubscribed.value = subscribed
    } else {
      const seasonsByGroupRef = getActiveSeasonsByGroupRef()
      const modesByGroupRef = getActiveSeasonModesByGroupRef()

      if (seasonsByGroupRef) {
        const nextByGroup: SubscribedSeasonsByGroup = { ...seasonsByGroupRef.value }
        const nextGroupSeasons = new Set(nextByGroup[groupKey] ?? [])
        if (subscribed) nextGroupSeasons.add(season)
        else nextGroupSeasons.delete(season)
        if (nextGroupSeasons.size > 0) {
          nextByGroup[groupKey] = [...nextGroupSeasons].sort((a, b) => a - b)
        } else {
          delete nextByGroup[groupKey]
        }
        seasonsByGroupRef.value = nextByGroup
      }

      if (modesByGroupRef) {
        const nextModesByGroup: SubscribedSeasonModesByGroup = { ...modesByGroupRef.value }
        const nextGroupModes: SeasonSubscribeModes = { ...(nextModesByGroup[groupKey] ?? {}) }
        if (subscribed) nextGroupModes[season] = mode
        else delete nextGroupModes[season]
        if (Object.keys(nextGroupModes).length > 0) {
          nextModesByGroup[groupKey] = nextGroupModes
        } else {
          delete nextModesByGroup[groupKey]
        }
        modesByGroupRef.value = nextModesByGroup
      }

      if (options.seasonsSubscribed && (!seasonsByGroupRef || groupKey === '')) {
        options.seasonsSubscribed.value[season] = subscribed
      } else if (options.subscribedSeasons) {
        if (seasonsByGroupRef) {
          const unionSeasons = new Set<number>()
          Object.values(seasonsByGroupRef.value).forEach(list => list.forEach(s => unionSeasons.add(s)))
          options.subscribedSeasons.value = [...unionSeasons].sort((a, b) => a - b)
        } else {
          const nextSeasons = new Set(options.subscribedSeasons.value)
          if (subscribed) nextSeasons.add(season)
          else nextSeasons.delete(season)
          options.subscribedSeasons.value = [...nextSeasons].sort((a, b) => a - b)
        }
      }

      if (options.isSubscribed) {
        if (subscribed) {
          options.isSubscribed.value = true
        } else if (seasonsByGroupRef) {
          options.isSubscribed.value = Object.values(seasonsByGroupRef.value).some(list => list.length > 0)
        } else if (options.seasonsSubscribed) {
          options.isSubscribed.value = Object.values(options.seasonsSubscribed.value).some(Boolean)
        } else if (options.subscribedSeasons) {
          options.isSubscribed.value = options.subscribedSeasons.value.length > 0
        } else {
          options.isSubscribed.value = false
        }
      }

      if (options.subscribedSeasonModes) {
        if (modesByGroupRef) {
          const nextModes: SeasonSubscribeModes = {}
          Object.values(modesByGroupRef.value).forEach(groupModes => {
            Object.entries(groupModes).forEach(([key, value]) => {
              nextModes[Number(key)] = value
            })
          })
          options.subscribedSeasonModes.value = nextModes
        } else {
          const nextModes = { ...options.subscribedSeasonModes.value }
          if (subscribed) nextModes[season] = mode
          else delete nextModes[season]
          options.subscribedSeasonModes.value = nextModes
        }
      }
    }

    if (options.getSubscribeStatusKey) {
      setCachedMediaSubscribeStatus(options.getSubscribeStatusKey(season), subscribed)
    }
  }

  // 打开已创建订阅的编辑弹窗。
  function openSubscribeEditDialog(subid: number, season: number | null, mode: SubscribeMode, groupId = '') {
    let releaseController = () => {}
    const controller = openSharedDialog(
      SubscribeEditDialog,
      { subid },
      {
        close: () => releaseController(),
        save: (subscribe?: Subscribe) => {
          releaseController()
          const savedSeason = currentMedia()?.type === '电影' ? null : (subscribe?.season ?? season)
          const savedGroup = normalizeEpisodeGroup(subscribe?.episode_group ?? groupId)
          if (savedSeason !== season || savedGroup !== normalizeEpisodeGroup(groupId)) {
            updateSubscribeStatus(season, false, mode, groupId)
          }
          updateSubscribeStatus(savedSeason, true, subscribe ? getSubscribeMode(subscribe) : mode, savedGroup)
        },
        remove: () => {
          releaseController()
          updateSubscribeStatus(season, false, mode, groupId)
          options.onEditRemove?.()
        },
      },
      { closeOn: ['close', 'save', 'remove'] },
    )
    releaseController = trackDialogController(controller)
  }

  // 打开订阅模式选择弹窗并转换选择结果。
  function openSubscribeModeDialog(
    modes: SubscribeMode[],
    choose: (payload: SubscribePayload, mode: SubscribeMode) => void,
  ) {
    let releaseController = () => {}
    const controller = openSharedDialog(
      SubscribeModeDialog,
      { modes, type: currentMedia()?.type },
      {
        close: () => releaseController(),
        choose: (mode: SubscribeMode) => {
          releaseController()
          choose(getSubscribePayload(mode), mode)
        },
      },
      { closeOn: ['close', 'choose'] },
    )
    releaseController = trackDialogController(controller)
  }

  // 打开季订阅弹窗，并保留发起入口当前使用的剧集组。
  async function openSubscribeSeasonDialog(selectedSeason?: number | null, initialEpisodeGroup = '') {
    const origin = originMedia()
    if (!origin) return
    const { media, wasExternalResolved } = await resolveSubscribeTargetMedia()
    if (!media) return
    const defaultSubscribeConfig = await queryDefaultSubscribeConfig()
    const resolvedSelectedSeason =
      selectedSeason !== undefined ? selectedSeason : wasExternalResolved ? (origin.season ?? media.season) : undefined
    const normalizedInitialGroup = normalizeEpisodeGroup(initialEpisodeGroup)
    lastOpenedGroupKey = normalizedInitialGroup
    const seasonsByGroupRef = getActiveSeasonsByGroupRef()
    const modesByGroupRef = getActiveSeasonModesByGroupRef()

    let releaseController = () => {}
    const controller = openSharedDialog(
      SubscribeSeasonDialog,
      {
        media,
        selectedSeason: resolvedSelectedSeason,
        initialEpisodeGroup: normalizedInitialGroup,
        subscribedSeasons: seasonsByGroupRef
          ? (seasonsByGroupRef.value[normalizedInitialGroup] ?? [])
          : (options.subscribedSeasons?.value ?? []),
        subscribedSeasonModes: modesByGroupRef
          ? (modesByGroupRef.value[normalizedInitialGroup] ?? {})
          : (options.subscribedSeasonModes?.value ?? {}),
        ...(seasonsByGroupRef ? { subscribedSeasonsByGroup: seasonsByGroupRef.value } : {}),
        ...(modesByGroupRef ? { subscribedSeasonModesByGroup: modesByGroupRef.value } : {}),
        defaultSubscribeMode: getSubscribeConfigMode(defaultSubscribeConfig),
      },
      {
        close: () => releaseController(),
        subscribe: (...args: Parameters<typeof subscribeSeasons>) => {
          releaseController()
          return subscribeSeasons(...args)
        },
      },
      { closeOn: ['close', 'subscribe'] },
    )
    releaseController = trackDialogController(controller)
  }

  // 查询系统默认订阅配置。
  async function queryDefaultSubscribeConfig(): Promise<SubscribeConfig | undefined> {
    try {
      const media = currentMedia()
      const subscribeConfigUrl =
        media?.type === '电影'
          ? 'system/setting/public/DefaultMovieSubscribeConfig'
          : 'system/setting/public/DefaultTvSubscribeConfig'
      const result: { [key: string]: any } = await api.get(subscribeConfigUrl)

      return result?.data?.value
    } catch (error) {
      console.log(error)
    }

    return undefined
  }

  // 展示订阅新增结果通知。
  function showSubscribeAddToast(
    result: boolean,
    title: string,
    season: number | null,
    message: string,
    bestVersion: number,
  ) {
    if (season !== null) title = `${title} ${formatSeason(season.toString())}`

    const subname = bestVersion > 0 ? t('subscribe.versionSub') : t('subscribe.normalSub')

    if (result) $toast.success(`${title} ${t('subscribe.addSuccess', { name: subname })}`)
    else $toast.error(`${title} ${t('subscribe.addFailed', { name: subname, message })}`)
  }

  // 创建指定季和模式的订阅。
  async function addSubscribe(
    season: number | null = null,
    payload: SubscribePayload = {},
    addOptions: AddSubscribeOptions = {},
  ) {
    const media = currentMedia()
    if (!media) return
    const identity = resolveMediaSubscribeIdentity(media)
    const originPath = route.fullPath
    const targetEpisodeGroup =
      media.type === '电影' ? '' : normalizeEpisodeGroup(addOptions.episodeGroup ?? episodeGroup.value)
    const manageProgress = addOptions.manageProgress ?? true

    if (manageProgress) startNProgress()
    try {
      const result: { [key: string]: any } = await api.post(
        'subscribe/',
        {
          name: media.title,
          type: media.type,
          year: media.year,
          tmdbid: media.tmdb_id,
          doubanid: media.douban_id,
          bangumiid: media.bangumi_id,
          anilistid: media.anilist_id,
          media_source: identity?.source,
          media_id: identity?.mediaId,
          mediaid: identity?.mediaKey ?? '',
          season: media.type === '电影' ? null : season,
          ...payload,
          episode_group: targetEpisodeGroup,
        },
        { cancelOnNavigation: false },
      )

      const subscribeSeason = media.type === '电影' ? null : season
      const subscribeMode = getSubscribeMode(payload)
      if (result?.success && result.data?.pending_approval) {
        let pendingTitle = media.title ?? ''
        if (subscribeSeason !== null) pendingTitle = `${pendingTitle} ${formatSeason(subscribeSeason.toString())}`
        $toast.info(`${pendingTitle} ${result.message || '已提交订阅审批，等待管理员审核'}`)
        return
      }
      if (result?.success) {
        updateSubscribeStatus(subscribeSeason, true, subscribeMode, targetEpisodeGroup)
        notifySubscribeChanged()
      }

      showSubscribeAddToast(
        Boolean(result?.success),
        media.title ?? '',
        season,
        result?.message ?? t('subscribe.requestFailed'),
        payload.best_version ?? 0,
      )

      if (
        userStore.superUser &&
        result?.success &&
        route.fullPath === originPath &&
        (addOptions.openEditDialog ?? true)
      ) {
        const subscribeConfig = await queryDefaultSubscribeConfig()
        if (route.fullPath === originPath && subscribeConfig?.show_edit_dialog && result.data?.id) {
          openSubscribeEditDialog(result.data.id, subscribeSeason, subscribeMode, targetEpisodeGroup)
        }
      }
    } catch (error) {
      if (isRequestCanceledError(error)) return
      console.error(error)
      showSubscribeAddToast(
        false,
        media.title ?? '',
        season,
        getApiErrorMessage(error) || t('subscribe.requestFailed'),
        payload.best_version ?? 0,
      )
    } finally {
      if (manageProgress) doneNProgress()
    }
  }

  // 删除指定季与剧集组的订阅（附带 title 与 type 供后端隔离与非 TMDB 标题回退取消）。
  async function removeSubscribe(season: number | null = null, removeOptions: RemoveSubscribeOptions = {}) {
    if (removeOptions.confirm ?? true) {
      const confirmed = await createConfirm({
        title: t('common.confirm'),
        content: t('dialog.subscribeEdit.cancelSubscribeConfirm'),
      })
      if (!confirmed) return
    }

    const media = currentMedia()
    if (!media) return
    let title = media.title ?? ''
    if (media.type !== '电影' && season !== null) title = `${title} ${formatSeason(season.toString())}`
    const targetEpisodeGroup =
      media.type === '电影' ? '' : normalizeEpisodeGroup(removeOptions.episodeGroup ?? episodeGroup.value)
    const manageProgress = removeOptions.manageProgress ?? true

    if (manageProgress) startNProgress()
    try {
      const params: Record<string, unknown> = {
        season: media.type === '电影' ? null : season,
        title: media.title,
        type: media.type,
      }
      if (media.type !== '电影') {
        params.episode_group = targetEpisodeGroup
      }
      const result: { [key: string]: any } = await api.delete(`subscribe/media/${getMediaId()}`, {
        params,
      })

      if (result?.success) {
        updateSubscribeStatus(media.type === '电影' ? null : season, false, 'normal', targetEpisodeGroup)
        notifySubscribeChanged()
        $toast.success(`${title} ${t('subscribe.cancelSuccess')}`)
      } else {
        $toast.error(
          `${title} ${t('subscribe.cancelFailed', { message: result?.message ?? t('subscribe.requestFailed') })}`,
        )
      }
    } catch (error) {
      if (isRequestCanceledError(error)) return
      console.error(error)
      $toast.error(
        `${title} ${t('subscribe.cancelFailed', {
          message: getApiErrorMessage(error) || t('subscribe.requestFailed'),
        })}`,
      )
    } finally {
      if (manageProgress) doneNProgress()
    }
  }

  // 检查当前媒体指定季是否已订阅。
  async function checkSubscribe(season: number | null = null, targetEpisodeGroup?: string) {
    try {
      const origin = originMedia()
      const params: Record<string, unknown> = {
        season,
        title: origin?.title,
        type: origin?.type,
      }
      if (origin?.type !== '电影' && targetEpisodeGroup !== undefined) {
        params.episode_group = normalizeEpisodeGroup(targetEpisodeGroup)
      }
      const result: Subscribe | null | undefined = await api.get(`subscribe/media/${getOriginMediaId()}`, {
        params,
      })

      return Boolean(result?.id)
    } catch (error: any) {
      if (error?.response?.status === 404) return false

      throw error
    }
  }

  // 查询当前媒体指定季和剧集组的订阅记录。
  async function querySubscribe(season: number | null = null, targetEpisodeGroup?: string) {
    try {
      const media = currentMedia()
      const params: Record<string, unknown> = {
        season,
        title: media?.title,
        type: media?.type,
      }
      if (media?.type !== '电影') {
        params.episode_group = normalizeEpisodeGroup(targetEpisodeGroup ?? episodeGroup.value)
      }
      const result: Subscribe | null | undefined = await api.get(`subscribe/media/${getMediaId()}`, {
        params,
      })

      return result?.id ? result : null
    } catch (error: any) {
      if (error?.response?.status === 404) return null

      throw error
    }
  }

  // 更新已有单季订阅的模式。
  async function updateSubscribeMode(
    season: number,
    mode: SubscribeMode,
    updateOptions: UpdateSubscribeModeOptions = {},
  ) {
    // 后端 PUT subscribe/ 仅限管理员，防御性拦截非超管避免触发 403 强制登出。
    if (!userStore.superUser) return
    const media = currentMedia()
    if (!media) return
    const title = `${media.title ?? ''} ${formatSeason(season.toString())}`
    const targetEpisodeGroup = normalizeEpisodeGroup(updateOptions.episodeGroup ?? episodeGroup.value)
    const manageProgress = updateOptions.manageProgress ?? true

    if (manageProgress) startNProgress()
    try {
      const subscribe = await querySubscribe(season, targetEpisodeGroup)
      if (!subscribe?.id) {
        $toast.error(`${media.title ?? ''} ${formatSeason(season.toString())} ${t('subscribe.notFound')}`)
        return
      }

      const payload = getSubscribePayload(mode)
      const versionRules = subscribe.version_rules
      const syncedVersionRules =
        Array.isArray(versionRules) && versionRules.length > 0
          ? versionRules.map(rule => {
              if (!rule.enabled) return rule
              return {
                ...rule,
                settings: {
                  ...rule.settings,
                  ...payload,
                },
              }
            })
          : undefined
      const result: { [key: string]: any } = await api.put('subscribe/', {
        ...subscribe,
        ...payload,
        ...(syncedVersionRules ? { version_rules: syncedVersionRules } : {}),
      })

      if (result?.success) {
        updateSubscribeStatus(season, true, mode, targetEpisodeGroup)
        notifySubscribeChanged()
        $toast.success(`${title} ${t('subscribe.modeUpdateSuccess', { mode: getModeName(t, mode) })}`)
      } else {
        $toast.error(
          `${title} ${t('subscribe.addFailed', {
            name: getModeName(t, mode),
            message: result?.message ?? t('subscribe.requestFailed'),
          })}`,
        )
      }
    } catch (error) {
      if (isRequestCanceledError(error)) return
      console.error(error)
      $toast.error(
        `${title} ${t('subscribe.addFailed', {
          name: getModeName(t, mode),
          message: getApiErrorMessage(error) || t('subscribe.requestFailed'),
        })}`,
      )
    } finally {
      if (manageProgress) doneNProgress()
    }
  }

  // 处理单季订阅入口，未订阅时将当前剧集组带入季选择弹窗。
  function handleSeasonSubscribe(season: number, initialEpisodeGroup = '') {
    const normalizedGroup = normalizeEpisodeGroup(initialEpisodeGroup)
    const seasonsByGroupRef = getActiveSeasonsByGroupRef()
    const isCurrentGroupSubscribed = seasonsByGroupRef
      ? (seasonsByGroupRef.value[normalizedGroup] ?? []).includes(season)
      : Boolean(options.seasonsSubscribed?.value[season])

    if (isCurrentGroupSubscribed) {
      void removeSubscribe(season, { episodeGroup: normalizedGroup })
      return
    }

    episodeGroup.value = ''
    void openSubscribeSeasonDialog(season, normalizedGroup)
  }

  // 处理媒体主订阅入口，电视剧统一进入季选择弹窗。
  async function handlePrimarySubscribe() {
    const origin = originMedia()
    if (!origin) return

    episodeGroup.value = ''
    const season = origin.type === '电影' ? null : getPrimarySeason()

    if (origin.type === '电视剧') {
      await openSubscribeSeasonDialog()
      return
    }

    if (options.isSubscribed?.value) {
      await removeSubscribe(season, { episodeGroup: '' })
      return
    }

    await resolveSubscribeTargetMedia()
    if (!currentMedia()) return

    if (options.isExists?.()) {
      openSubscribeModeDialog(['normal', 'best_version'], payload => addSubscribe(null, payload, { episodeGroup: '' }))
      return
    }

    await addSubscribe(null, {}, { episodeGroup: '' })
  }

  // 根据是否指定季号分发主订阅或单季订阅操作。
  function handleSubscribe(season?: number | null, initialEpisodeGroup = '') {
    if (season !== undefined && season !== null) {
      handleSeasonSubscribe(season, initialEpisodeGroup)
      return
    }

    void handlePrimarySubscribe()
  }

  // 批量对齐弹窗中选择的季、订阅模式和当前剧集组的订阅状态（受控串行执行并统一维护 NProgress）。
  async function subscribeSeasons(
    seasons: MediaSeason[] = [],
    seasonExistsStates: { [key: number]: number } = {},
    groupId = '',
    seasonModes: SubscribeMode | SeasonSubscribeModes = 'normal',
    visibleSeasonNumbers: number[] = [],
  ) {
    const targetGroup = normalizeEpisodeGroup(groupId)
    episodeGroup.value = targetGroup

    const seasonsByGroupRef = getActiveSeasonsByGroupRef()
    const modesByGroupRef = getActiveSeasonModesByGroupRef()
    const groupScopedSeasons = seasonsByGroupRef
      ? (seasonsByGroupRef.value[targetGroup] ?? [])
      : lastOpenedGroupKey !== null && targetGroup !== lastOpenedGroupKey
        ? []
        : (options.subscribedSeasons?.value ?? [])
    const groupScopedModes = modesByGroupRef
      ? (modesByGroupRef.value[targetGroup] ?? {})
      : lastOpenedGroupKey !== null && targetGroup !== lastOpenedGroupKey
        ? {}
        : (options.subscribedSeasonModes?.value ?? {})

    const subscribedSeasonSet = new Set(groupScopedSeasons)
    const selectedSeasonSet = new Set(
      seasons
        .map(season => season.season_number)
        .filter((season): season is number => season !== null && season !== undefined),
    )
    const visibleSeasonSet = new Set(visibleSeasonNumbers)
    const seasonsToSubscribe = seasons.filter(season => {
      const seasonNumber = season.season_number ?? null
      return seasonNumber !== null && !subscribedSeasonSet.has(seasonNumber)
    })
    const seasonsToUnsubscribe = [...subscribedSeasonSet].filter(
      season => visibleSeasonSet.has(season) && !selectedSeasonSet.has(season),
    )
    const seasonsToUpdateMode = userStore.superUser
      ? seasons.filter(season => {
          const seasonNumber = season.season_number ?? null
          if (seasonNumber === null || !subscribedSeasonSet.has(seasonNumber)) return false

          const nextMode = typeof seasonModes === 'string' ? seasonModes : (seasonModes[seasonNumber] ?? 'normal')
          return (groupScopedModes[seasonNumber] ?? 'normal') !== nextMode
        })
      : []

    const hasOperations =
      seasonsToUnsubscribe.length > 0 || seasonsToUpdateMode.length > 0 || seasonsToSubscribe.length > 0
    if (!hasOperations) {
      episodeGroup.value = ''
      return
    }

    startNProgress()
    try {
      for (const season of seasonsToUnsubscribe) {
        await removeSubscribe(season, {
          confirm: false,
          episodeGroup: targetGroup,
          manageProgress: false,
        })
      }

      for (const season of seasonsToUpdateMode) {
        const seasonNumber = season.season_number ?? null
        if (seasonNumber === null) continue

        const mode = typeof seasonModes === 'string' ? seasonModes : (seasonModes[seasonNumber] ?? 'normal')
        await updateSubscribeMode(seasonNumber, mode, {
          episodeGroup: targetGroup,
          manageProgress: false,
        })
      }

      for (const season of seasonsToSubscribe) {
        const seasonNumber = season.season_number ?? null
        if (seasonNumber === null) continue

        const mode = typeof seasonModes === 'string' ? seasonModes : (seasonModes[seasonNumber] ?? 'normal')
        const payload = getSubscribePayload(mode)
        await addSubscribe(seasonNumber, payload, {
          episodeGroup: targetGroup,
          manageProgress: false,
          openEditDialog: seasonsToSubscribe.length === 1 && seasonsToUnsubscribe.length === 0,
        })
      }
    } finally {
      episodeGroup.value = ''
      doneNProgress()
    }
  }

  return {
    addSubscribe,
    checkSubscribe,
    handleSubscribe,
    openSubscribeSeasonDialog,
    removeSubscribe,
    subscribeSeasons,
  }
}
