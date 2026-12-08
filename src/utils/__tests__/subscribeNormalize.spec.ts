import { describe, expect, it } from 'vitest'
import { createSubscribe } from '@tests/support/factories/subscribe'
import type { SubscribeDecisionSummary, SubscribeVersionRule } from '@/api/types'
import {
  DEFAULT_SUBSCRIBE_CONFIG_FIELDS,
  MAX_SUBSCRIBE_EPISODE,
  buildDefaultSubscribeConfigPayload,
  clampEpisodeCount,
  countCompletedEnabledVersions,
  createEpisodeRangeValidator,
  createOptionalEpisodeValidator,
  createOptionalRegexValidator,
  formatDecisionSummary,
  getEnabledVersionRules,
  getValidVersionRules,
  isTvSubscribeRecord,
  isValidEpisodeRange,
  isValidOptionalEpisode,
  isValidOptionalRegex,
  normalizeOptionalEpisode,
  normalizeOptionalPositiveInt,
  normalizeSubscribeFlags,
  normalizeSubscribeSiteId,
  normalizeSubscribeSiteIds,
  normalizeSubscribeStringList,
  normalizeSubscribeVariantTypes,
  resolveEffectiveDecisionSummary,
  resolveEffectiveStartEpisode,
  resolveSubscribeDownloadedEpisode,
  resolveSubscribeEffectiveLackEpisode,
  resolveSubscribeListStatus,
  resolveSubscribeWashedEpisode,
  toBinaryFlag,
  toBooleanFlag,
} from '@/utils/subscribeNormalize'

describe('subscribeNormalize', () => {
  it('normalizes boolean, numeric, and string switch flags consistently', () => {
    expect(toBooleanFlag(true)).toBe(true)
    expect(toBooleanFlag(1)).toBe(true)
    expect(toBooleanFlag('1')).toBe(true)
    expect(toBooleanFlag(false)).toBe(false)
    expect(toBooleanFlag(0)).toBe(false)
    expect(toBooleanFlag('0')).toBe(false)
    expect(toBooleanFlag('')).toBe(false)
    expect(toBooleanFlag(undefined)).toBe(false)
    expect(toBinaryFlag(true)).toBe(1)
    expect(toBinaryFlag(1)).toBe(1)
    expect(toBinaryFlag('1')).toBe(1)
    expect(toBinaryFlag(false)).toBe(0)
    expect(toBinaryFlag(0)).toBe(0)
    expect(toBinaryFlag(undefined)).toBe(0)

    const record = createSubscribe({
      best_version: '1',
      best_version_full: 1,
      include_variants: '1',
      search_imdbid: '0',
      skip_library_check: '1',
      show_edit_dialog: true,
      version_rules: [
        {
          id: 'v1',
          name: '版本一',
          enabled: true,
          settings: {
            best_version: '1' as unknown as number,
            best_version_full: 0,
            filter_groups: [],
            manual_total_episode: '1' as unknown as number,
            search_imdbid: 1,
            sites: [],
          },
        },
      ],
    })
    normalizeSubscribeFlags(record)
    expect(record.best_version).toBe(true)
    expect(record.best_version_full).toBe(true)
    expect(record.search_imdbid).toBe(false)
    expect(record.skip_library_check).toBe(true)
    expect(record.include_variants).toBe(1)
    expect(record.version_rules?.[0].settings.best_version).toBe(true)
    expect(record.version_rules?.[0].settings.best_version_full).toBe(false)
    expect(record.version_rules?.[0].settings.manual_total_episode).toBe(true)
  })

  it('parses optional non-negative/positive integers and validates episode ranges', () => {
    expect(normalizeOptionalEpisode('')).toBeNull()
    expect(normalizeOptionalEpisode('   ')).toBeNull()
    expect(normalizeOptionalEpisode(null)).toBeNull()
    expect(normalizeOptionalEpisode('0')).toBe(0)
    expect(normalizeOptionalEpisode(' 24 ')).toBe(24)
    expect(normalizeOptionalEpisode(12)).toBe(12)
    expect(normalizeOptionalEpisode('12.5')).toBeNull()
    expect(normalizeOptionalEpisode('-3')).toBeNull()

    expect(normalizeOptionalPositiveInt(0)).toBeNull()
    expect(normalizeOptionalPositiveInt('0')).toBeNull()
    expect(normalizeOptionalPositiveInt('12')).toBe(12)
    expect(normalizeOptionalPositiveInt(-1)).toBeNull()

    expect(isValidOptionalEpisode('')).toBe(true)
    expect(isValidOptionalEpisode(undefined)).toBe(true)
    expect(isValidOptionalEpisode('12')).toBe(true)
    expect(isValidOptionalEpisode('   ')).toBe(false)
    expect(isValidOptionalEpisode('12.5')).toBe(false)
    expect(isValidOptionalEpisode('-1')).toBe(false)

    expect(isValidEpisodeRange(12, 1)).toBe(true)
    expect(isValidEpisodeRange(12, 12)).toBe(true)
    expect(isValidEpisodeRange(12, 13)).toBe(false)
    expect(isValidEpisodeRange(null, 5)).toBe(true)
    expect(isValidEpisodeRange(0, 5)).toBe(true)

    const epValidator = createOptionalEpisodeValidator('无效集数')
    expect(epValidator('12')).toBe(true)
    expect(epValidator('1.5')).toBe('无效集数')

    const rangeValidator = createEpisodeRangeValidator(
      () => '12',
      () => '20',
      '超界',
    )
    expect(rangeValidator()).toBe('超界')
  })

  it('pre-validates optional regular expressions without crashing', () => {
    expect(isValidOptionalRegex(undefined)).toBe(true)
    expect(isValidOptionalRegex('')).toBe(true)
    expect(isValidOptionalRegex('   ')).toBe(true)
    expect(isValidOptionalRegex('1080[pi]|x1080')).toBe(true)
    expect(isValidOptionalRegex('[unclosed')).toBe(false)
    expect(isValidOptionalRegex('*invalid')).toBe(false)

    const regexValidator = createOptionalRegexValidator('非法正则')
    expect(regexValidator('LoliHouse|桜都')).toBe(true)
    expect(regexValidator('(broken')).toBe('非法正则')
  })

  it('builds whitelisted default subscribe config payload and strips entity dirty fields', () => {
    const sites = [1, 2]
    const filterGroups = ['高优先级']
    const payload = buildDefaultSubscribeConfigPayload({
      id: 999,
      name: '脏名称',
      tmdbid: 12345,
      episode_group: 'dirty-group',
      state: 'R',
      type: '电视剧',
      quality: 'BluRay',
      resolution: '1080p',
      effect: 'HDR',
      sites,
      downloader: 'qb',
      save_path: '  /downloads/tv  ',
      best_version: '1',
      best_version_full: 0,
      search_imdbid: 1,
      skip_library_check: true,
      include_variants: true,
      include_variant_types: ['Plus', ' Special ', 'plus', 'SPECIAL', 'myTag', 'MYTAG', ''],
      show_edit_dialog: '1',
      include: 'CHS',
      exclude: undefined,
      filter_groups: filterGroups,
    } as Record<string, unknown>)

    expect(Object.keys(payload).sort()).toEqual([...DEFAULT_SUBSCRIBE_CONFIG_FIELDS].sort())
    expect(payload).toEqual({
      quality: 'BluRay',
      resolution: '1080p',
      effect: 'HDR',
      sites: [1, 2],
      downloader: 'qb',
      save_path: '/downloads/tv',
      best_version: true,
      best_version_full: false,
      search_imdbid: true,
      skip_library_check: true,
      include_variants: 1,
      include_variant_types: ['Plus', 'Special', 'myTag'],
      show_edit_dialog: true,
      include: 'CHS',
      exclude: '',
      filter_groups: ['高优先级'],
    })
    // 确保数组字段已拷贝，不与原表单引用共享
    expect(payload.sites).not.toBe(sites)
    expect(payload.filter_groups).not.toBe(filterGroups)

    // 纯空白 save_path 归一化为 null，未设置 include_variants 默认归 0，include_variant_types 默认 []
    const emptyDefault = buildDefaultSubscribeConfigPayload({ save_path: '   ' })
    expect(emptyDefault.save_path).toBeNull()
    expect(emptyDefault.include_variants).toBe(0)
    expect(emptyDefault.include_variant_types).toEqual([])

    // 电影默认规则与未开启洗版时强制 best_version_full=false，并清洗 sites / filter_groups 与枚举空格
    const moviePayload = buildDefaultSubscribeConfigPayload(
      {
        best_version: true,
        best_version_full: true,
        downloader: '  qb-main  ',
        filter_groups: ['  优选组 ', '', '   ', null, '优选组'],
        quality: '  WEB-?DL|WEB-?RIP  ',
        sites: ['3', 1, null, 0, -5, 'abc', 3],
      } as Record<string, unknown>,
      { mediaType: '电影' },
    )
    expect(moviePayload.best_version).toBe(true)
    expect(moviePayload.best_version_full).toBe(false)
    expect(moviePayload.sites).toEqual([3, 1])
    expect(moviePayload.filter_groups).toEqual(['优选组'])
    expect(moviePayload.quality).toBe('WEB-?DL|WEB-?RIP')
    expect(moviePayload.downloader).toBe('qb-main')

    const tvNoWashPayload = buildDefaultSubscribeConfigPayload(
      { best_version: false, best_version_full: true } as Record<string, unknown>,
      { mediaType: '电视剧' },
    )
    expect(tvNoWashPayload.best_version_full).toBe(false)

    // 站点 ID 与字符串列表清洗纯函数校验
    expect(normalizeSubscribeSiteId(' 12 ')).toBe(12)
    expect(normalizeSubscribeSiteId(0)).toBeNull()
    expect(normalizeSubscribeSiteId(null)).toBeNull()
    expect(normalizeSubscribeSiteIds(['3', 3, null, '', -1, 7])).toEqual([3, 7])
    expect(normalizeSubscribeStringList([' A ', '', null, 'A', 'B'])).toEqual(['A', 'B'])
    expect(
      normalizeSubscribeVariantTypes([' Plus ', 'plus', 'Special', 'SPECIAL', 'myTag', 'MYTAG', '', null]),
    ).toEqual(['Plus', 'Special', 'myTag'])
  })

  it('formats decision summary and falls back to the latest enabled version summary', () => {
    const older: SubscribeDecisionSummary = {
      downloaded: 1,
      matched: 2,
      reason: '旧命中',
      result: 'downloaded',
      searched: 5,
      target: 'S01E01',
      updated_at: '2026-07-16 10:00:00',
    }
    const newer: SubscribeDecisionSummary = {
      downloaded: 0,
      matched: 1,
      reason: '未命中字幕组',
      result: 'filtered',
      searched: 8,
      target: 'S01E02',
      updated_at: '2026-07-16 12:00:00',
    }
    const disabledLatest: SubscribeDecisionSummary = {
      downloaded: 0,
      matched: 0,
      reason: '已停用版本',
      result: 'skipped',
      searched: 1,
      target: 'S01E03',
      updated_at: '2026-07-16 18:00:00',
    }

    expect(formatDecisionSummary(newer)).toBe('S01E02 · 搜索 8 · 匹配 1 · 下载 0 · 未命中字幕组')
    expect(formatDecisionSummary(undefined)).toBe('')

    const versionRules: SubscribeVersionRule[] = [
      { id: 'v1', name: 'A', enabled: true, settings: { filter_groups: [], sites: [] } },
      { id: 'v2', name: 'B', enabled: true, settings: { filter_groups: [], sites: [] } },
      { id: 'v3', name: 'C', enabled: false, settings: { filter_groups: [], sites: [] } },
    ]
    const sub = createSubscribe({
      decision_summary: undefined,
      version_rules: versionRules,
      version_progress: {
        v1: { completed: true, decision_summary: older, episode_priority: {} },
        v2: { completed: false, decision_summary: newer, episode_priority: {} },
        v3: { completed: true, decision_summary: disabledLatest, episode_priority: {} },
      },
    })

    expect(resolveEffectiveDecisionSummary(sub)).toEqual(newer)
    expect(countCompletedEnabledVersions(sub)).toBe(1)
  })

  it('computes unified episode progress and list status across single, wash, and multi-version subscribes', () => {
    expect(isTvSubscribeRecord({ type: 'tv' })).toBe(true)
    expect(isTvSubscribeRecord({ type: '电影', total_episode: 0 })).toBe(false)

    // 单订阅洗版：已下载由 total - lack 计算，已洗版取 completed_episode
    const washTv = createSubscribe({
      best_version: 1,
      completed_episode: 13,
      lack_episode: 14,
      start_episode: 12,
      total_episode: 30,
      type: '电视剧',
    })
    expect(resolveSubscribeDownloadedEpisode(washTv)).toBe(16)
    expect(resolveSubscribeWashedEpisode(washTv)).toBe(13)
    expect(resolveSubscribeListStatus(washTv)).toBe('best_version')
    // 暂停/待定优先级高于洗版
    expect(resolveSubscribeListStatus({ ...washTv, state: 'S' })).toBe('paused')
    expect(resolveSubscribeListStatus({ ...washTv, state: 'P' })).toBe('pending')

    // start_episode > 1 且 0 集实际下载（completed_episode === start - 1）不误判为 subscribing
    const notStartedWithPrefix = createSubscribe({
      completed_episode: 11,
      lack_episode: 19,
      start_episode: 12,
      total_episode: 30,
      type: '电视剧',
    })
    expect(resolveSubscribeEffectiveLackEpisode(notStartedWithPrefix)).toBe(19)
    expect(resolveSubscribeListStatus(notStartedWithPrefix)).toBe('not_started')

    // 多版本订阅：使用派生 completed_episode，忽略过期的父行 lack_episode
    const multiVersion = createSubscribe({
      completed_episode: 12,
      lack_episode: 12,
      total_episode: 12,
      type: '电视剧',
      version_rules: [{ id: 'v1', name: 'A', enabled: true, settings: { filter_groups: [], sites: [] } }],
      version_progress: { v1: { completed: true, episode_priority: {} } },
    })
    expect(resolveSubscribeDownloadedEpisode(multiVersion)).toBe(12)
    expect(resolveSubscribeEffectiveLackEpisode(multiVersion)).toBe(0)
    expect(resolveSubscribeListStatus(multiVersion)).toBe('completed')
  })

  it('defends against corrupt version_rules, NaN/Infinity/negative episode counts, -0, huge episode numbers, and season=0', () => {
    // 脏 version_rules（含 null / 非对象 / 字符串）严禁抛 TypeError
    const dirtyArraySub = {
      completed_episode: Number.NaN,
      lack_episode: Number.POSITIVE_INFINITY,
      total_episode: 12,
      version_rules: [null, undefined, 'bad', 123] as unknown as SubscribeVersionRule[],
    }
    expect(getValidVersionRules(dirtyArraySub)).toEqual([])
    expect(getEnabledVersionRules(dirtyArraySub)).toEqual([])
    expect(countCompletedEnabledVersions(dirtyArraySub)).toBe(0)
    expect(resolveEffectiveDecisionSummary(dirtyArraySub)).toBeUndefined()

    const stringVersionSub = {
      version_rules: '{}' as unknown as SubscribeVersionRule[],
    }
    expect(getValidVersionRules(stringVersionSub)).toEqual([])
    expect(getEnabledVersionRules(stringVersionSub)).toEqual([])

    // clampEpisodeCount 与进度计算全面拦截 NaN / Infinity / 负数
    expect(clampEpisodeCount(Number.NaN, 12)).toBe(0)
    expect(clampEpisodeCount(Number.POSITIVE_INFINITY, 12)).toBe(0)
    expect(clampEpisodeCount(Number.NEGATIVE_INFINITY, 12)).toBe(0)
    expect(clampEpisodeCount(5, -5)).toBe(0)
    expect(clampEpisodeCount(5, Number.POSITIVE_INFINITY)).toBe(0)
    expect(clampEpisodeCount(5, Number.NaN)).toBe(0)

    expect(resolveSubscribeDownloadedEpisode({ total_episode: -5, lack_episode: 0 })).toBe(0)
    expect(resolveSubscribeDownloadedEpisode({ total_episode: Number.POSITIVE_INFINITY, lack_episode: 0 })).toBe(0)
    expect(resolveSubscribeWashedEpisode({ total_episode: 12, completed_episode: Number.NaN })).toBe(0)
    expect(resolveSubscribeEffectiveLackEpisode({ total_episode: 12, completed_episode: Number.NaN })).toBe(12)
    expect(resolveSubscribeEffectiveLackEpisode({ total_episode: -5, lack_episode: Number.NaN })).toBe(0)

    // -0 归正为 +0，且拦截超上限集数
    expect(Object.is(normalizeOptionalEpisode(-0), 0)).toBe(true)
    expect(normalizeOptionalEpisode(MAX_SUBSCRIBE_EPISODE)).toBe(MAX_SUBSCRIBE_EPISODE)
    expect(normalizeOptionalEpisode(MAX_SUBSCRIBE_EPISODE + 1)).toBeNull()
    expect(normalizeOptionalEpisode(999999999)).toBeNull()
    expect(normalizeOptionalEpisode(Number.MAX_SAFE_INTEGER)).toBeNull()
    expect(isValidOptionalEpisode(MAX_SUBSCRIBE_EPISODE)).toBe(true)
    expect(isValidOptionalEpisode(MAX_SUBSCRIBE_EPISODE + 1)).toBe(false)
    expect(isValidOptionalEpisode('999999999')).toBe(false)
    expect(isValidOptionalEpisode(Number.MAX_SAFE_INTEGER)).toBe(false)

    // resolveEffectiveStartEpisode 显式 0 保留为 E00，仅 null/undefined/非法值回退默认值
    expect(resolveEffectiveStartEpisode(0)).toBe(0)
    expect(resolveEffectiveStartEpisode(null)).toBe(1)
    expect(resolveEffectiveStartEpisode(undefined)).toBe(1)
    expect(resolveEffectiveStartEpisode(-1)).toBe(1)
    expect(resolveEffectiveStartEpisode(Number.NaN, 3)).toBe(3)
    expect(resolveEffectiveStartEpisode(5)).toBe(5)

    // season === 0（特别篇）正确判为电视剧，NaN / 负数 total_episode 不误判
    expect(isTvSubscribeRecord({ season: 0 })).toBe(true)
    expect(isTvSubscribeRecord({ season: Number.NaN })).toBe(false)
    expect(isTvSubscribeRecord({ total_episode: -5 })).toBe(false)
    expect(isTvSubscribeRecord({ total_episode: Number.POSITIVE_INFINITY })).toBe(false)
  })
})
