import type { Subscribe, SubscribeDecisionSummary, SubscribeVersionRule } from '@/api/types'

/** 非负整数字符串正则。 */
export const NON_NEGATIVE_INT_PATTERN = /^\d+$/

/** 单季订阅集数上限，防止异常大整数（如 999999999 / MAX_SAFE_INTEGER）通过表单校验。 */
export const MAX_SUBSCRIBE_EPISODE = 9999

/** 默认订阅规则（DefaultMovieSubscribeConfig / DefaultTvSubscribeConfig）持久化白名单字段。 */
export const DEFAULT_SUBSCRIBE_CONFIG_FIELDS = [
  'quality',
  'resolution',
  'effect',
  'sites',
  'downloader',
  'save_path',
  'best_version',
  'best_version_full',
  'search_imdbid',
  'skip_library_check',
  'include_variants',
  'include_variant_types',
  'show_edit_dialog',
  'include',
  'exclude',
  'filter_groups',
] as const

export type DefaultSubscribeConfigField = (typeof DEFAULT_SUBSCRIBE_CONFIG_FIELDS)[number]

/** 订阅列表状态筛选枚举。 */
export type SubscribeListStatus =
  'pending' | 'paused' | 'best_version' | 'all' | 'completed' | 'subscribing' | 'not_started'

const DEFAULT_CONFIG_BOOLEAN_FIELDS = new Set<DefaultSubscribeConfigField>([
  'best_version',
  'best_version_full',
  'search_imdbid',
  'skip_library_check',
  'show_edit_dialog',
])

/** 统一布尔/整型开关归一化，兼容 true / 1 / '1'。 */
export function toBooleanFlag(value: unknown): boolean {
  return value === true || value === 1 || value === '1'
}

/** 统一二值整型开关归一化：开启为 1，其余为 0。 */
export function toBinaryFlag(value: unknown): 0 | 1 {
  return toBooleanFlag(value) ? 1 : 0
}

/** 归一化版本规则 settings 中的布尔/整型开关字段。 */
export function normalizeVersionSettingsFlags(settings?: Record<string, unknown> | null): void {
  if (!settings || typeof settings !== 'object') return
  settings.best_version = toBooleanFlag(settings.best_version)
  settings.best_version_full = toBooleanFlag(settings.best_version_full)
  settings.search_imdbid = toBooleanFlag(settings.search_imdbid)
  if ('manual_total_episode' in settings && settings.manual_total_episode !== undefined) {
    settings.manual_total_episode = toBooleanFlag(settings.manual_total_episode)
  }
  if ('wash' in settings && settings.wash !== undefined) {
    settings.wash = toBooleanFlag(settings.wash)
  }
}

/** 归一化订阅实体（含顶层及多版本 settings）的开关字段。 */
export function normalizeSubscribeFlags(target?: object | null): void {
  if (!target || typeof target !== 'object') return
  const record = target as Record<string, unknown>
  normalizeVersionSettingsFlags(record)
  record.skip_library_check = toBooleanFlag(record.skip_library_check)
  record.include_variants = toBinaryFlag(record.include_variants)
  record.include_variant_types = normalizeSubscribeVariantTypes(record.include_variant_types)
  if ('show_edit_dialog' in record && record.show_edit_dialog !== undefined) {
    record.show_edit_dialog = toBooleanFlag(record.show_edit_dialog)
  }
  if (Array.isArray(record.version_rules)) {
    record.version_rules.forEach((rule: unknown) => {
      if (rule && typeof rule === 'object' && 'settings' in rule) {
        normalizeVersionSettingsFlags((rule as SubscribeVersionRule).settings as unknown as Record<string, unknown>)
      }
    })
  }
}

/** 将总集数/开始集数等输入归一化为非负安全整数（<= MAX_SUBSCRIBE_EPISODE）或 null（空串/纯空格/非法值转为 null，-0 归正为 0）。 */
export function normalizeOptionalEpisode(value: unknown): number | null {
  if (value === undefined || value === null) return null
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0 || value > MAX_SUBSCRIBE_EPISODE) return null
    return value === 0 ? 0 : value
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed || !NON_NEGATIVE_INT_PATTERN.test(trimmed)) return null
    const parsed = Number(trimmed)
    if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > MAX_SUBSCRIBE_EPISODE) return null
    return parsed === 0 ? 0 : parsed
  }
  return null
}

/** 解析有效起始集号（对齐后端 _resolve_schema_start_episode）：显式 0 保留为 E00，仅空值或负数回退默认值。 */
export function resolveEffectiveStartEpisode(rawStart: number | null | undefined, fallback = 1): number {
  if (typeof rawStart === 'number' && Number.isSafeInteger(rawStart) && rawStart >= 0) {
    return rawStart
  }
  return fallback
}

/** 将可选输入解析为正安全整数（> 0），空值、0 或非法输入返回 null。 */
export function normalizeOptionalPositiveInt(value: unknown): number | null {
  const normalized = normalizeOptionalEpisode(value)
  return normalized !== null && normalized > 0 ? normalized : null
}

/** 将单个站点 ID 规范化为正安全整数（兼容数字与纯数字字符串），非法或空值返回 null。 */
export function normalizeSubscribeSiteId(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed || !NON_NEGATIVE_INT_PATTERN.test(trimmed)) return null
    const parsed = Number(trimmed)
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
  }
  return null
}

/** 清洗站点 ID 列表：规范为正安全整数，过滤 null/空白/非法项并去重保序。 */
export function normalizeSubscribeSiteIds(values: unknown): number[] {
  if (!Array.isArray(values)) return []
  const seen = new Set<number>()
  const result: number[] = []
  for (const raw of values) {
    const id = normalizeSubscribeSiteId(raw)
    if (id === null || seen.has(id)) continue
    seen.add(id)
    result.push(id)
  }
  return result
}

/** 清洗字符串列表（如规则组、二级分类）：去首尾空白、过滤 null/空串并去重保序。 */
export function normalizeSubscribeStringList(values: unknown): string[] {
  if (!Array.isArray(values)) return []
  const seen = new Set<string>()
  const result: string[] = []
  for (const raw of values) {
    if (typeof raw !== 'string') continue
    const trimmed = raw.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    result.push(trimmed)
  }
  return result
}

/** 清洗衍生内容类型白名单：去首尾空白、过滤空值并大小写不敏感去重（保留首次录入形式与顺序）。 */
export function normalizeSubscribeVariantTypes(values: unknown): string[] {
  if (!Array.isArray(values)) return []
  const seen = new Set<string>()
  const result: string[] = []
  for (const raw of values) {
    if (typeof raw !== 'string') continue
    const trimmed = raw.trim()
    if (!trimmed) continue
    const key = trimmed.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(trimmed)
  }
  return result
}

/** 校验可选非负整数输入，允许空值，拦截纯空格、小数、负数、超上限值与非数字文本。 */
export function isValidOptionalEpisode(value: unknown): boolean {
  if (value === undefined || value === null || value === '') return true
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0 && value <= MAX_SUBSCRIBE_EPISODE
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed || !NON_NEGATIVE_INT_PATTERN.test(trimmed)) return false
    const parsed = Number(trimmed)
    return Number.isSafeInteger(parsed) && parsed >= 0 && parsed <= MAX_SUBSCRIBE_EPISODE
  }
  return false
}

/** 校验开始集数与总集数区间关系：两者均有效且大于 0 时，要求 start_episode <= total_episode。 */
export function isValidEpisodeRange(totalEpisode: unknown, startEpisode: unknown): boolean {
  const total = normalizeOptionalEpisode(totalEpisode)
  const start = normalizeOptionalEpisode(startEpisode)
  if (total !== null && total > 0 && start !== null && start > 0 && start > total) {
    return false
  }
  return true
}

/** 构造表单可选非负整数校验规则。 */
export function createOptionalEpisodeValidator(errorMessage: string): (value: unknown) => true | string {
  return (value: unknown) => (isValidOptionalEpisode(value) ? true : errorMessage)
}

/** 构造表单开始集数/总集数区间校验规则。 */
export function createEpisodeRangeValidator(
  getTotal: () => unknown,
  getStart: () => unknown,
  errorMessage: string,
): () => true | string {
  return () => (isValidEpisodeRange(getTotal(), getStart()) ? true : errorMessage)
}

/** 预校验可选正则表达式字符串，空串或纯空白放行，非法正则返回 false。 */
export function isValidOptionalRegex(value: unknown): boolean {
  if (value === undefined || value === null || typeof value !== 'string') return true
  if (!value.trim()) return true
  try {
    void new RegExp(value)
    return true
  } catch {
    return false
  }
}

/** 构造表单可选正则表达式校验规则。 */
export function createOptionalRegexValidator(errorMessage: string): (value: unknown) => true | string {
  return (value: unknown) => (isValidOptionalRegex(value) ? true : errorMessage)
}

/** 按 16 字段白名单构造默认订阅规则保存载荷，拒绝写入实体脏字段并清洗数组/枚举值。 */
export function buildDefaultSubscribeConfigPayload(
  form: Partial<Subscribe> & Record<string, unknown>,
  options?: { mediaType?: string },
): Record<string, unknown> {
  const payload: Record<string, unknown> = {}
  for (const key of DEFAULT_SUBSCRIBE_CONFIG_FIELDS) {
    const val = form[key]
    if (key === 'sites') {
      payload.sites = normalizeSubscribeSiteIds(val)
    } else if (key === 'filter_groups') {
      payload.filter_groups = normalizeSubscribeStringList(val)
    } else if (key === 'include_variant_types') {
      payload.include_variant_types = normalizeSubscribeVariantTypes(val)
    } else if (key === 'include_variants') {
      payload.include_variants = toBinaryFlag(val)
    } else if (DEFAULT_CONFIG_BOOLEAN_FIELDS.has(key)) {
      payload[key] = toBooleanFlag(val)
    } else if (key === 'save_path') {
      const trimmed = typeof val === 'string' ? val.trim() : ''
      payload.save_path = trimmed || null
    } else if (key === 'quality' || key === 'resolution' || key === 'effect' || key === 'downloader') {
      payload[key] = typeof val === 'string' ? val.trim() : ''
    } else {
      payload[key] = val ?? ''
    }
  }
  const mediaType = options?.mediaType ?? (typeof form.type === 'string' ? form.type : undefined)
  if (mediaType === '电影' || !payload.best_version) {
    payload.best_version_full = false
  }
  return payload
}

/** 统一格式化订阅决策摘要文本。 */
export function formatDecisionSummary(summary?: SubscribeDecisionSummary | null): string {
  if (!summary) return ''
  const counts = `搜索 ${summary.searched} · 匹配 ${summary.matched} · 下载 ${summary.downloaded}`
  return [summary.target, counts, summary.reason].filter(Boolean).join(' · ')
}

/** 获取订阅中结构合法的版本规则列表（防御非数组与 null/非对象脏元素）。 */
export function getValidVersionRules(subscribe?: Partial<Subscribe> | null): SubscribeVersionRule[] {
  if (!Array.isArray(subscribe?.version_rules)) return []
  return subscribe.version_rules.filter((rule): rule is SubscribeVersionRule =>
    Boolean(rule && typeof rule === 'object'),
  )
}

/** 获取订阅中处于启用状态的版本规则列表（严格过滤非对象/null 脏元素）。 */
export function getEnabledVersionRules(subscribe?: Partial<Subscribe> | null): SubscribeVersionRule[] {
  return getValidVersionRules(subscribe).filter(rule => Boolean(rule.enabled))
}

/** 统计多版本订阅中已完成的启用版本数量。 */
export function countCompletedEnabledVersions(subscribe?: Partial<Subscribe> | null): number {
  const progressMap = subscribe?.version_progress
  if (!progressMap || typeof progressMap !== 'object') return 0
  return getEnabledVersionRules(subscribe).filter(rule => Boolean(rule.id && progressMap[rule.id]?.completed === true))
    .length
}

/** 解析订阅生效的决策摘要：优先使用后端派生的顶层 summary，缺失时回退取启用版本最新摘要。 */
export function resolveEffectiveDecisionSummary(
  subscribe?: Partial<Subscribe> | null,
): SubscribeDecisionSummary | undefined {
  if (!subscribe) return undefined
  if (subscribe.decision_summary) return subscribe.decision_summary
  const progressMap = subscribe.version_progress
  if (!progressMap || typeof progressMap !== 'object') return undefined
  const candidates = getEnabledVersionRules(subscribe)
    .map(rule => (rule.id ? progressMap[rule.id]?.decision_summary : undefined))
    .filter((item): item is SubscribeDecisionSummary => Boolean(item))
  if (candidates.length === 0) return undefined
  return candidates.reduce((latest, current) => {
    const latestTime = latest.updated_at ? Date.parse(latest.updated_at.replace(' ', 'T')) || 0 : 0
    const currentTime = current.updated_at ? Date.parse(current.updated_at.replace(' ', 'T')) || 0 : 0
    return currentTime >= latestTime ? current : latest
  })
}

/** 将总集数收敛为合法有限正数（非有限数或 <= 0 统一归 0）。 */
export function normalizeSafeEpisodeTotal(total: unknown): number {
  return typeof total === 'number' && Number.isFinite(total) && total > 0 ? total : 0
}

/** 判断订阅记录是否为电视剧订阅（兼容中文类型、英文别名、特别季 season=0 及仅保留有效总集数的缓存数据）。 */
export function isTvSubscribeRecord(subscribe?: Partial<Subscribe> | null): boolean {
  if (!subscribe) return false
  const hasSeason =
    subscribe.season !== undefined &&
    subscribe.season !== null &&
    String(subscribe.season).trim() !== '' &&
    Number.isFinite(Number(subscribe.season))
  const hasTotalEpisode = normalizeSafeEpisodeTotal(subscribe.total_episode) > 0
  return subscribe.type === '电视剧' || subscribe.type === 'tv' || hasSeason || hasTotalEpisode
}

/** 将集数计数收敛至合法有限范围 [0, total]（拦截 NaN / Infinity / 负数脏值）。 */
export function clampEpisodeCount(value: number | null | undefined, total: number): number {
  const safeTotal = normalizeSafeEpisodeTotal(total)
  if (safeTotal <= 0) return 0
  const safeValue = typeof value === 'number' && Number.isFinite(value) ? value : 0
  return Math.min(Math.max(safeValue, 0), safeTotal)
}

/** 计算订阅卡片展示的已下载集数：多版本取后端派生 completed_episode，普通订阅取 total - lack。 */
export function resolveSubscribeDownloadedEpisode(subscribe?: Partial<Subscribe> | null): number {
  const total = normalizeSafeEpisodeTotal(subscribe?.total_episode)
  if (total <= 0) return 0
  if (getValidVersionRules(subscribe).length > 0) {
    return clampEpisodeCount(subscribe?.completed_episode, total)
  }
  const safeLack =
    typeof subscribe?.lack_episode === 'number' && Number.isFinite(subscribe.lack_episode) ? subscribe.lack_episode : 0
  return clampEpisodeCount(total - safeLack, total)
}

/** 计算洗版订阅卡片展示的已洗版完成集数（取后端派生 completed_episode）。 */
export function resolveSubscribeWashedEpisode(subscribe?: Partial<Subscribe> | null): number {
  const total = normalizeSafeEpisodeTotal(subscribe?.total_episode)
  return clampEpisodeCount(subscribe?.completed_episode, total)
}

/** 计算订阅有效缺失集数：优先结合 total_episode 与后端派生 completed_episode。 */
export function resolveSubscribeEffectiveLackEpisode(subscribe?: Partial<Subscribe> | null): number {
  if (!subscribe) return 0
  const total = normalizeSafeEpisodeTotal(subscribe.total_episode)
  const hasVersions = getValidVersionRules(subscribe).length > 0
  if (
    total > 0 &&
    (hasVersions || (subscribe.completed_episode !== undefined && subscribe.completed_episode !== null))
  ) {
    const completed = clampEpisodeCount(subscribe.completed_episode, total)
    return Math.max(total - completed, 0)
  }
  const safeLack =
    typeof subscribe.lack_episode === 'number' && Number.isFinite(subscribe.lack_episode) ? subscribe.lack_episode : 0
  return Math.max(safeLack, 0)
}

/** 计算订阅列表筛选状态：暂停/待定优先于洗版标识，电视剧结合起始集与多版本进度精确区分状态。 */
export function resolveSubscribeListStatus(subscribe: Partial<Subscribe>): SubscribeListStatus {
  if (subscribe.state === 'P') return 'pending'
  if (subscribe.state === 'S') return 'paused'
  if (toBooleanFlag(subscribe.best_version)) return 'best_version'
  if (subscribe.type === '电影') return 'all'

  const total = normalizeSafeEpisodeTotal(subscribe.total_episode)
  if (total > 0) {
    const start = resolveEffectiveStartEpisode(subscribe.start_episode, 1)
    const prefixCompleted = Math.min(Math.max(start - 1, 0), total)
    const hasVersions = getValidVersionRules(subscribe).length > 0
    const enabledVersions = getEnabledVersionRules(subscribe)
    const allVersionsCompleted =
      hasVersions &&
      enabledVersions.length > 0 &&
      enabledVersions.every(rule => Boolean(rule.id && subscribe.version_progress?.[rule.id]?.completed === true))

    const safeLack =
      typeof subscribe.lack_episode === 'number' && Number.isFinite(subscribe.lack_episode) ? subscribe.lack_episode : 0
    const effectiveCompleted =
      subscribe.completed_episode !== undefined && subscribe.completed_episode !== null
        ? clampEpisodeCount(subscribe.completed_episode, total)
        : hasVersions
          ? 0
          : clampEpisodeCount(total - safeLack, total)
    const effectiveLack = resolveSubscribeEffectiveLackEpisode(subscribe)

    if (allVersionsCompleted || effectiveLack === 0) return 'completed'
    if (effectiveCompleted > prefixCompleted) return 'subscribing'
    return 'not_started'
  }

  return 'not_started'
}
