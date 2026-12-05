import { formatSeasonLabel } from '@/@core/utils/season'
import type { Subscribe, SubscribeVersionRule, SubscribeVersionSettings } from '@/api/types'
import { normalizeOptionalEpisode, normalizeSubscribeFlags, toBooleanFlag } from '@/utils/subscribeNormalize'

/** 版本规则 settings 持久化白名单字段。 */
export const VERSION_SETTING_KEYS: (keyof SubscribeVersionSettings)[] = [
  'keyword',
  'filter',
  'include',
  'exclude',
  'quality',
  'resolution',
  'effect',
  'total_episode',
  'start_episode',
  'sites',
  'downloader',
  'best_version',
  'best_version_full',
  'save_path',
  'search_imdbid',
  'manual_total_episode',
  'custom_words',
  'media_category',
  'filter_groups',
  'episode_group',
]

/** 创建订阅编辑表单的初始空状态。 */
export function createInitialSubscribeForm(subid?: number): Subscribe {
  return {
    id: subid ?? 0,
    name: '',
    year: '',
    type: '',
    tmdbid: 0,
    state: '',
    last_update: '',
    username: '',
    sites: [],
    best_version: undefined,
    best_version_full: undefined,
    current_priority: 0,
    downloader: '',
    date: '',
    show_edit_dialog: false,
    episode_group: '',
  }
}

/** 格式化订阅展示名称（电视剧自动附加 Sxx 或特别篇季号后缀，与卡片展示口径一致）。 */
export function formatSubscribeDisplayName(name?: string, season?: number | null, specialsLabel = '特别篇'): string {
  const safeName = name || ''
  const seasonLabel = formatSeasonLabel(season, specialsLabel)
  if (!seasonLabel) return safeName
  return safeName ? `${safeName} ${seasonLabel}` : seasonLabel
}

/** 获取默认订阅规则的读取或保存接口地址。 */
export function getDefaultSubscribeConfigUrl(type?: string, isPublic = false): string {
  const key = type === '电影' ? 'DefaultMovieSubscribeConfig' : 'DefaultTvSubscribeConfig'
  return isPublic ? `system/setting/public/${key}` : `system/setting/${key}`
}

/** 生成版本规则唯一 ID，兼容非安全上下文（局域网 HTTP）。 */
export function createVersionRuleId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `v-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/** 深拷贝纯 JSON 对象，避免版本快照与父订阅互相串写。 */
export function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

/** 从订阅表单中提取完整的版本 settings 快照（不包含任何运行进度事实）。 */
export function extractVersionSettings(value: Subscribe): SubscribeVersionSettings {
  const settings = {} as SubscribeVersionSettings
  for (const key of VERSION_SETTING_KEYS) {
    settings[key] = value[key] as never
  }
  settings.total_episode = normalizeOptionalEpisode(value.total_episode)
  settings.start_episode = normalizeOptionalEpisode(value.start_episode)
  settings.sites = [...(value.sites ?? [])]
  settings.filter_groups = [...(value.filter_groups ?? [])]
  return settings
}

export interface SubscribeVersionSession {
  form: Subscribe
  versionRules: SubscribeVersionRule[]
  activeVersionId: string | null
  initialActiveVersionTotalEpisode: number | null
  notifyLegacyFirstMultiVersion: boolean
}

/**
 * 初始化订阅编辑会话，清晰分离「普通单订阅编辑」与「多版本/新增版本编辑」两条路径：
 * - 普通单订阅且未触发 addVersion/versionId 时，保持 versionRules 为空，不自动包装成多版本；
 * - 已有 version_rules 或显式 addVersion/versionId 时，初始化版本数组并回填活动版本设置到表单。
 */
export function initSubscribeEditSession(
  rawSubscribe: Subscribe,
  options: {
    addVersion?: boolean
    versionId?: string
    newVersionName: string
  },
): SubscribeVersionSession {
  const form = cloneJson(rawSubscribe)
  normalizeSubscribeFlags(form)

  const existingRules = Array.isArray(form.version_rules)
    ? form.version_rules.filter((rule): rule is SubscribeVersionRule => Boolean(rule && typeof rule === 'object'))
    : []
  // 单订阅仅在显式触发 addVersion 时升格为多版本；若传入未知 versionId 且原本无版本规则，保持单订阅不静默包装
  const shouldUseVersionRules = Boolean(options.addVersion || existingRules.length > 0)

  if (!shouldUseVersionRules) {
    normalizeSubscribeFlags(form)
    return {
      form,
      versionRules: [],
      activeVersionId: null,
      initialActiveVersionTotalEpisode: normalizeOptionalEpisode(form.total_episode),
      notifyLegacyFirstMultiVersion: false,
    }
  }

  const hadExistingVersions = existingRules.length > 0
  let versionRules: SubscribeVersionRule[]
  let activeVersionId: string

  if (hadExistingVersions) {
    versionRules = cloneJson(existingRules)
    activeVersionId = versionRules[0].id
  } else {
    const defaultId = createVersionRuleId()
    versionRules = [
      {
        id: defaultId,
        name: '默认版本',
        enabled: true,
        settings: extractVersionSettings(form),
      },
    ]
    activeVersionId = defaultId
  }

  let notifyLegacyFirstMultiVersion = false
  if (options.addVersion) {
    // 先将当前活动版本设置载入表单，再基于其快照创建新版本（字幕组置空防止串扰）
    const baseRule = versionRules.find(rule => rule.id === activeVersionId)
    if (baseRule?.settings) {
      Object.assign(form, cloneJson(baseRule.settings) as Partial<Subscribe>)
    }
    const newId = createVersionRuleId()
    versionRules.push({
      id: newId,
      name: options.newVersionName,
      enabled: true,
      release_group: undefined,
      settings: extractVersionSettings(form),
    })
    activeVersionId = newId
    notifyLegacyFirstMultiVersion = !hadExistingVersions
  } else if (options.versionId && versionRules.some(rule => rule.id === options.versionId)) {
    activeVersionId = options.versionId
  }

  const activeRule = versionRules.find(rule => rule.id === activeVersionId)
  if (activeRule?.settings) {
    Object.assign(form, cloneJson(activeRule.settings) as Partial<Subscribe>)
  }

  normalizeSubscribeFlags(form)

  return {
    form,
    versionRules,
    activeVersionId,
    initialActiveVersionTotalEpisode: normalizeOptionalEpisode(form.total_episode),
    notifyLegacyFirstMultiVersion,
  }
}

/**
 * 构造普通单订阅更新载荷：
 * - 未填写字幕组时，保持单订阅不静默包装 version_rules/version_mode；
 * - 填写了字幕组时，按需创建单条「默认版本」规则并沿用单版本保存契约，确保后端按制作组过滤生效。
 */
export function buildSingleSubscribeUpdatePayload(
  form: Subscribe,
  options?: {
    releaseGroup?: string
    originalSubscribe?: Subscribe | null
    initialTotalEpisode?: number | null
  },
): Subscribe {
  const trimmedReleaseGroup = (options?.releaseGroup ?? '').trim()
  if (trimmedReleaseGroup) {
    const singleRuleId = createVersionRuleId()
    return buildVersionedSubscribeUpdatePayload({
      form,
      originalSubscribe: options?.originalSubscribe ?? null,
      versionRules: [
        {
          id: singleRuleId,
          name: '默认版本',
          enabled: true,
          release_group: trimmedReleaseGroup,
          settings: extractVersionSettings(form),
        },
      ],
      activeVersionId: singleRuleId,
      initialActiveVersionTotalEpisode: options?.initialTotalEpisode ?? null,
    })
  }
  const payload: Subscribe = {
    ...form,
    total_episode: normalizeOptionalEpisode(form.total_episode),
    start_episode: normalizeOptionalEpisode(form.start_episode),
  }
  delete payload.version_rules
  delete payload.version_mode
  return payload
}

/** 构造多版本/指定版本更新载荷：回写活动版本 settings 及 manual_total_episode，保护父行顶层字段不被覆写。 */
export function buildVersionedSubscribeUpdatePayload(params: {
  form: Subscribe
  originalSubscribe: Subscribe | null
  versionRules: SubscribeVersionRule[]
  activeVersionId: string | null
  initialActiveVersionTotalEpisode: number | null
  versionId?: string
  addVersion?: boolean
}): Subscribe {
  const clonedVersionRules = cloneJson(params.versionRules)
  const activeRule = clonedVersionRules.find(rule => rule.id === params.activeVersionId)
  if (activeRule) {
    const nextSettings = extractVersionSettings(params.form)
    if (params.form.type === '电视剧') {
      const currentTotal = nextSettings.total_episode ?? null
      if (currentTotal !== params.initialActiveVersionTotalEpisode) {
        nextSettings.manual_total_episode = currentTotal !== null && currentTotal > 0 ? 1 : 0
      } else if (nextSettings.manual_total_episode !== undefined) {
        nextSettings.manual_total_episode = toBooleanFlag(nextSettings.manual_total_episode) ? 1 : 0
      }
    }
    activeRule.settings = nextSettings
  }

  const isDecoupledVersionEdit = Boolean(params.versionId || params.addVersion || clonedVersionRules.length > 1)
  if (isDecoupledVersionEdit) {
    const baseParent = params.originalSubscribe ? cloneJson(params.originalSubscribe) : { ...params.form }
    baseParent.season = params.form.season
    if (clonedVersionRules.length <= 1) {
      baseParent.skip_library_check = params.form.skip_library_check
    }
    return {
      ...baseParent,
      version_rules: clonedVersionRules,
      version_mode: 'all' as const,
    }
  }

  return {
    ...params.form,
    total_episode: normalizeOptionalEpisode(params.form.total_episode),
    start_episode: normalizeOptionalEpisode(params.form.start_episode),
    version_rules: clonedVersionRules,
    version_mode: 'all' as const,
  }
}
