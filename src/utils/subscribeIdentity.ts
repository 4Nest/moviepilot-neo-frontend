import type { MediaInfo, Subscribe, SubscribeShare } from '@/api/types'

/** 规范化后的媒体订阅身份标识。 */
export interface MediaSubscribeIdentity {
  mediaId: string
  mediaKey: string
  source: string
}

/** 订阅记录或订阅分享记录中参与媒体身份解析与匹配的字段子集。 */
export type SubscribeIdentityRecord = Partial<
  Pick<Subscribe, 'media_source' | 'media_id' | 'mediaid' | 'tmdbid' | 'doubanid' | 'bangumiid' | 'anilistid'>
> &
  Partial<Pick<SubscribeShare, 'media_source' | 'media_id' | 'tmdbid' | 'doubanid' | 'bangumiid' | 'anilistid'>>

const NATIVE_MEDIA_SOURCES = new Set(['themoviedb', 'tmdb', 'douban', 'bangumi', 'anilist'])
const FALLBACK_AUTHORITATIVE_SOURCES = ['themoviedb', 'douban', 'bangumi', 'anilist'] as const

/** 归一化媒体数据源名称，将 tmdb 别名统一收敛为 themoviedb。 */
export function normalizeMediaSource(value?: string | null): string {
  const source = (value ?? '').trim().toLowerCase()
  return source === 'tmdb' ? 'themoviedb' : source
}

/** 将归一化数据源名转换为媒体键前缀（themoviedb -> tmdb）。 */
export function toMediaSourcePrefix(source?: string | null): string {
  const normalized = normalizeMediaSource(source)
  return normalized === 'themoviedb' ? 'tmdb' : normalized
}

/** 规范化剧集组标识，空值或纯空白统一归一为空串代表默认剧集组。 */
export function normalizeEpisodeGroup(value?: string | null): string {
  return (value ?? '').trim()
}

/** 提取有效的权威源 ID 字符串，排除空值、纯空白及 0。 */
function normalizeAuthoritativeId(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value === 'number') {
    return Number.isFinite(value) && value !== 0 ? String(value) : undefined
  }
  const trimmed = String(value).trim()
  return trimmed && trimmed !== '0' ? trimmed : undefined
}

/** 提取通用的非空媒体 ID 字符串；原生权威源同时排除 0。 */
function normalizeSourceMediaId(source: string, value: unknown): string | undefined {
  if (NATIVE_MEDIA_SOURCES.has(source)) {
    return normalizeAuthoritativeId(value)
  }
  if (value === undefined || value === null) return undefined
  const trimmed = String(value).trim()
  return trimmed || undefined
}

/** 判断媒体对象是否已具备任一原生权威源 ID。 */
export function hasAuthoritativeMediaId(media?: MediaInfo | null): boolean {
  if (!media) return false
  return Boolean(
    normalizeAuthoritativeId(media.tmdb_id) ||
    normalizeAuthoritativeId(media.douban_id) ||
    normalizeAuthoritativeId(media.bangumi_id) ||
    normalizeAuthoritativeId(media.anilist_id),
  )
}

/** 按媒体声明的主来源解析订阅身份，避免辅助 ID 覆盖原始识别源。 */
export function resolveMediaSubscribeIdentity(media?: MediaInfo | null): MediaSubscribeIdentity | undefined {
  if (!media) return undefined

  const sourceIds: Record<string, unknown> = {
    anilist: media.anilist_id,
    bangumi: media.bangumi_id,
    douban: media.douban_id,
    themoviedb: media.tmdb_id,
  }

  const buildIdentity = (identitySource: string, value: unknown): MediaSubscribeIdentity | undefined => {
    if (!identitySource) return undefined
    const mediaId = normalizeSourceMediaId(identitySource, value)
    if (!mediaId) return undefined
    const prefix = toMediaSourcePrefix(identitySource)
    return {
      mediaId,
      mediaKey: `${prefix}:${mediaId}`,
      source: identitySource,
    }
  }

  const declaredSources = [media.mediaid_prefix, media.source]
    .map(normalizeMediaSource)
    .filter((source, index, sources) => Boolean(source) && sources.indexOf(source) === index)

  for (const source of declaredSources) {
    const declaredIdentity = buildIdentity(source, media.media_id ?? sourceIds[source])
    if (declaredIdentity) return declaredIdentity
  }

  for (const fallbackSource of FALLBACK_AUTHORITATIVE_SOURCES) {
    const fallbackIdentity = buildIdentity(fallbackSource, sourceIds[fallbackSource])
    if (fallbackIdentity) return fallbackIdentity
  }

  return undefined
}

/** 生成媒体对象对应的跨源稳定订阅键（无有效身份时返回空串）。 */
export function resolveMediaSubscribeKey(media?: MediaInfo | null): string {
  return resolveMediaSubscribeIdentity(media)?.mediaKey ?? ''
}

/** 判断媒体是否来自外部探索源（非原生四源且无权威 ID）。 */
export function isExternalDiscoverMedia(media?: MediaInfo | null): boolean {
  if (!media || hasAuthoritativeMediaId(media)) return false
  const primarySource = (media.source || media.mediaid_prefix || '').trim().toLowerCase()
  if (!primarySource || NATIVE_MEDIA_SOURCES.has(primarySource)) return false
  return Boolean(resolveMediaSubscribeKey(media))
}

/** 构造订阅记录的结构化媒体键（仅依据 media_source + media_id）。 */
function resolveStructuredSubscribeKey(record?: SubscribeIdentityRecord | null): string | undefined {
  if (!record?.media_source) return undefined
  const normalizedSource = normalizeMediaSource(record.media_source)
  const mediaId = normalizeSourceMediaId(normalizedSource, record.media_id)
  if (!normalizedSource || !mediaId) return undefined
  return `${toMediaSourcePrefix(normalizedSource)}:${mediaId}`
}

/** 统一解析订阅或订阅分享记录的媒体路由键：结构化主来源 > 权威源四ID > 历史 mediaid。 */
export function resolveSubscribeMediaKey(record?: SubscribeIdentityRecord | null): string | undefined {
  if (!record) return undefined

  const structuredKey = resolveStructuredSubscribeKey(record)
  if (structuredKey) return structuredKey

  const tmdbId = normalizeAuthoritativeId(record.tmdbid)
  if (tmdbId) return `tmdb:${tmdbId}`

  const doubanId = normalizeAuthoritativeId(record.doubanid)
  if (doubanId) return `douban:${doubanId}`

  const bangumiId = normalizeAuthoritativeId(record.bangumiid)
  if (bangumiId) return `bangumi:${bangumiId}`

  const anilistId = normalizeAuthoritativeId(record.anilistid)
  if (anilistId) return `anilist:${anilistId}`

  const legacyKey = typeof record.mediaid === 'string' ? record.mediaid.trim() : ''
  return legacyKey || undefined
}

/** 判断订阅记录是否匹配指定媒体（优先比对规范主键，再比对四源权威 ID 交集）。 */
export function matchesSubscribeMedia(subscribe?: SubscribeIdentityRecord | null, target?: MediaInfo | null): boolean {
  if (!subscribe || !target) return false

  const targetKey = resolveMediaSubscribeKey(target)
  if (targetKey) {
    const structuredKey = resolveStructuredSubscribeKey(subscribe)
    const legacyKey = typeof subscribe.mediaid === 'string' ? subscribe.mediaid.trim() : ''
    const resolvedKey = resolveSubscribeMediaKey(subscribe)
    if (targetKey === structuredKey || targetKey === legacyKey || targetKey === resolvedKey) {
      return true
    }
  }

  const idPairs: Array<[unknown, unknown]> = [
    [target.tmdb_id, subscribe.tmdbid],
    [target.douban_id, subscribe.doubanid],
    [target.bangumi_id, subscribe.bangumiid],
    [target.anilist_id, subscribe.anilistid],
  ]

  return idPairs.some(([left, right]) => {
    const normalizedLeft = normalizeAuthoritativeId(left)
    const normalizedRight = normalizeAuthoritativeId(right)
    return Boolean(normalizedLeft && normalizedRight && normalizedLeft === normalizedRight)
  })
}
