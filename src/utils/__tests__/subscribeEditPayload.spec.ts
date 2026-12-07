import { describe, expect, it } from 'vitest'
import { createSubscribe } from '@tests/support/factories/subscribe'
import {
  buildSingleSubscribeUpdatePayload,
  buildVersionedSubscribeUpdatePayload,
  formatSubscribeDisplayName,
  getDefaultSubscribeConfigUrl,
  initSubscribeEditSession,
} from '@/utils/subscribeEditPayload'

describe('subscribeEditPayload', () => {
  it('formats subscribe display titles and resolves default config endpoints', () => {
    expect(formatSubscribeDisplayName('沙丘', undefined)).toBe('沙丘')
    expect(formatSubscribeDisplayName('葬送的芙莉莲', 1)).toBe('葬送的芙莉莲 S01')
    expect(formatSubscribeDisplayName('鬼灭之刃', 0)).toBe('鬼灭之刃 特别篇')
    expect(formatSubscribeDisplayName('异常季号', Number.NaN)).toBe('异常季号')
    expect(getDefaultSubscribeConfigUrl('电影', true)).toBe('system/setting/public/DefaultMovieSubscribeConfig')
    expect(getDefaultSubscribeConfigUrl('电影', false)).toBe('system/setting/DefaultMovieSubscribeConfig')
    expect(getDefaultSubscribeConfigUrl('电视剧', true)).toBe('system/setting/public/DefaultTvSubscribeConfig')
    expect(getDefaultSubscribeConfigUrl('电视剧', false)).toBe('system/setting/DefaultTvSubscribeConfig')
  })

  it('keeps single-subscription sessions unwrapped and strips version_rules on save', () => {
    const raw = createSubscribe({
      id: 101,
      name: '普通单订阅剧',
      season: 1,
      start_episode: '' as unknown as number,
      total_episode: '24' as unknown as number,
      type: '电视剧',
      version_rules: [],
    })
    const session = initSubscribeEditSession(raw, { newVersionName: '新版本' })

    expect(session.versionRules).toEqual([])
    expect(session.activeVersionId).toBeNull()
    expect(session.notifyLegacyFirstMultiVersion).toBe(false)

    const payload = buildSingleSubscribeUpdatePayload(session.form, {
      releaseGroup: '   ',
      originalSubscribe: raw,
      initialTotalEpisode: session.initialActiveVersionTotalEpisode,
    })
    expect(payload.total_episode).toBe(24)
    expect(payload.start_episode).toBeNull()
    expect(payload.version_rules).toBeUndefined()
    expect(payload.version_mode).toBeUndefined()
  })

  it('promotes a single subscription into a single default version rule when releaseGroup is provided', () => {
    const raw = createSubscribe({
      id: 104,
      name: '单订阅指定字幕组',
      season: 1,
      total_episode: 12,
      type: '电视剧',
      version_rules: [],
    })
    const session = initSubscribeEditSession(raw, { newVersionName: '新版本' })
    session.form.total_episode = 24

    const payload = buildSingleSubscribeUpdatePayload(session.form, {
      releaseGroup: '  LoliHouse  ',
      originalSubscribe: raw,
      initialTotalEpisode: session.initialActiveVersionTotalEpisode,
    })

    expect(payload.version_mode).toBe('all')
    expect(payload.version_rules).toHaveLength(1)
    expect(payload.version_rules?.[0].name).toBe('默认版本')
    expect(payload.version_rules?.[0].enabled).toBe(true)
    expect(payload.version_rules?.[0].release_group).toBe('LoliHouse')
    expect(payload.version_rules?.[0].settings.total_episode).toBe(24)
    expect(payload.version_rules?.[0].settings.manual_total_episode).toBe(1)
  })

  it('upgrades legacy subscriptions on addVersion and preserves parent top-level fields on decoupled version save', () => {
    const raw = createSubscribe({
      best_version: 0,
      episode_group: 'eg-parent',
      id: 102,
      manual_total_episode: 0,
      name: '多版本测试剧',
      save_path: '/downloads/parent',
      season: 1,
      sites: [1],
      total_episode: 12,
      type: '电视剧',
      version_rules: [],
    })

    const session = initSubscribeEditSession(raw, { addVersion: true, newVersionName: '新版本' })
    expect(session.notifyLegacyFirstMultiVersion).toBe(true)
    expect(session.versionRules).toHaveLength(2)
    expect(session.versionRules[0].name).toBe('默认版本')
    expect(session.versionRules[1].name).toBe('新版本')
    expect(session.versionRules[1].release_group).toBeUndefined()

    // 在新版本中修改 total_episode 与 save_path，应仅落入新版本 settings，不污染父行顶层
    session.form.total_episode = 24
    session.form.save_path = '/downloads/v2'
    const payload = buildVersionedSubscribeUpdatePayload({
      activeVersionId: session.activeVersionId,
      addVersion: true,
      form: session.form,
      initialActiveVersionTotalEpisode: session.initialActiveVersionTotalEpisode,
      originalSubscribe: raw,
      versionRules: session.versionRules,
    })

    expect(payload.total_episode).toBe(12)
    expect(payload.save_path).toBe('/downloads/parent')
    expect(payload.manual_total_episode).toBe(0)
    expect(payload.version_mode).toBe('all')
    expect(payload.version_rules?.[1].settings.total_episode).toBe(24)
    expect(payload.version_rules?.[1].settings.manual_total_episode).toBe(1)
    expect(payload.version_rules?.[1].settings.save_path).toBe('/downloads/v2')
  })

  it('does not silently promote a single subscription into version_rules when given an unknown versionId', () => {
    const raw = createSubscribe({
      id: 103,
      name: '普通单订阅不升格',
      season: 0,
      type: '电视剧',
      version_rules: [],
    })

    const session = initSubscribeEditSession(raw, {
      versionId: 'unknown-version-id',
      newVersionName: '新版本',
    })

    expect(session.versionRules).toEqual([])
    expect(session.activeVersionId).toBeNull()
    expect(session.notifyLegacyFirstMultiVersion).toBe(false)
  })

  it('preserves parent skip_library_check and keyword, uses latest total_episode, and clears missing version setting keys', () => {
    const raw = createSubscribe({
      best_version: 1,
      best_version_full: 1,
      downloader: 'parent-qb',
      effect: 'HDR',
      episode_group: 'eg-same',
      exclude: 'PARENT_EXCLUDE',
      filter_groups: ['父行规则组'],
      id: 201,
      include: 'PARENT_INCLUDE',
      keyword: '父行关键词',
      manual_total_episode: 0,
      name: '单版本保护测试剧',
      quality: 'Remux',
      resolution: '4K|2160p|x2160',
      save_path: '/downloads/parent',
      season: 1,
      sites: [1, 2],
      skip_library_check: 1,
      total_episode: 24,
      type: '电视剧',
      version_mode: 'all',
      version_rules: [
        {
          id: 'v-single',
          name: '默认版本',
          enabled: true,
          release_group: 'ADWeb',
          // 模拟后端序列化输出：skip_library_check=null、keyword=null、total_episode 停留在旧值 12、且缺失多数非继承字段
          settings: {
            episode_group: 'eg-same',
            filter_groups: ['  新规则组  ', '', null as unknown as string],
            keyword: null as unknown as string,
            manual_total_episode: 0,
            sites: ['3' as unknown as number, null as unknown as number],
            skip_library_check: null as unknown as boolean,
            total_episode: 12,
          } as unknown as NonNullable<ReturnType<typeof createSubscribe>['version_rules']>[number]['settings'],
        },
      ],
    })

    const session = initSubscribeEditSession(raw, { newVersionName: '新版本' })

    // 显式继承项：保留父行 skip_library_check 与 keyword
    expect(session.form.skip_library_check).toBe(true)
    expect(session.form.keyword).toBe('父行关键词')
    // 未手动锁定总集数且同剧集组，取父行最新 total_episode=24，且初始基线同步为 24
    expect(session.form.total_episode).toBe(24)
    expect(session.initialActiveVersionTotalEpisode).toBe(24)
    // 缺失键绝不泄漏父行顶层旧值
    expect(session.form.include).toBe('')
    expect(session.form.exclude).toBe('')
    expect(session.form.quality).toBe('')
    expect(session.form.resolution).toBe('')
    expect(session.form.effect).toBe('')
    expect(session.form.downloader).toBe('')
    expect(session.form.save_path).toBeNull()
    expect(session.form.best_version).toBe(false)
    expect(session.form.best_version_full).toBe(false)
    // 数组字段清洗掉 null / 空串并把字符串站点 ID 规范为正整数
    expect(session.form.sites).toEqual([3])
    expect(session.form.filter_groups).toEqual(['新规则组'])

    // 未修改总集数直接保存时，不误设 manual_total_episode=1，且保留父行 skip_library_check 与 keyword
    const saved = buildVersionedSubscribeUpdatePayload({
      activeVersionId: session.activeVersionId,
      form: session.form,
      initialActiveVersionTotalEpisode: session.initialActiveVersionTotalEpisode,
      originalSubscribe: raw,
      versionRules: session.versionRules,
    })
    expect(saved.skip_library_check).toBe(true)
    expect(saved.keyword).toBe('父行关键词')
    expect(saved.total_episode).toBe(24)
    expect(saved.version_rules?.[0].settings.total_episode).toBe(24)
    expect(saved.version_rules?.[0].settings.manual_total_episode).toBe(0)
  })

  it('prefers version_progress.total_episode for unlocked multi-version rules and keeps manual locked total_episode', () => {
    const raw = createSubscribe({
      episode_group: 'eg-parent',
      id: 202,
      include: 'STALE_PARENT',
      keyword: '父行剧名',
      name: '多版本总集数测试剧',
      season: 1,
      skip_library_check: 1,
      total_episode: 12,
      type: '电视剧',
      version_mode: 'all',
      version_progress: {
        'v-auto': { completed: false, episode_priority: {}, total_episode: 26 },
        'v-locked': { completed: false, episode_priority: {}, total_episode: 26 },
      },
      version_rules: [
        {
          id: 'v-auto',
          name: '自动集数版',
          enabled: true,
          settings: {
            filter_groups: [],
            manual_total_episode: 0,
            sites: [],
            total_episode: 12,
          },
        },
        {
          id: 'v-locked',
          name: '手动锁定版',
          enabled: true,
          settings: {
            filter_groups: [],
            keyword: '独立关键词',
            manual_total_episode: 1,
            sites: [],
            total_episode: 13,
          },
        },
      ],
    })

    const autoSession = initSubscribeEditSession(raw, { newVersionName: '新版本', versionId: 'v-auto' })
    expect(autoSession.form.total_episode).toBe(26)
    expect(autoSession.form.keyword).toBe('父行剧名')
    expect(autoSession.form.skip_library_check).toBe(true)
    expect(autoSession.form.include).toBe('')

    const lockedSession = initSubscribeEditSession(raw, { newVersionName: '新版本', versionId: 'v-locked' })
    expect(lockedSession.form.total_episode).toBe(13)
    expect(lockedSession.form.keyword).toBe('独立关键词')
  })

  it('sanitizes dirty sites/filter_groups and clears movie best_version_full on single save', () => {
    const raw = createSubscribe({
      best_version: 1,
      best_version_full: 1,
      filter_groups: ['  主规则  ', '', null as unknown as string, '主规则'],
      id: 203,
      name: '清洗测试电影',
      quality: '  Remux  ',
      sites: ['3' as unknown as number, null as unknown as number, 0, -2, 3],
      type: '电影',
      version_rules: [],
    })
    const session = initSubscribeEditSession(raw, { newVersionName: '新版本' })
    expect(session.form.best_version_full).toBe(false)
    expect(session.form.sites).toEqual([3])
    expect(session.form.filter_groups).toEqual(['主规则'])

    const payload = buildSingleSubscribeUpdatePayload(session.form)
    expect(payload.best_version_full).toBe(false)
    expect(payload.quality).toBe('Remux')
    expect(payload.sites).toEqual([3])
    expect(payload.filter_groups).toEqual(['主规则'])
  })

  it('normalizes include_variants to 0/1 on top-level Subscribe and never leaks it into version_rules settings', () => {
    const raw = createSubscribe({
      id: 204,
      include_variants: undefined,
      name: '综艺单订阅',
      season: 1,
      type: '电视剧',
      version_rules: [],
    })
    const singleSession = initSubscribeEditSession(raw, { newVersionName: '新版本' })
    expect(singleSession.form.include_variants).toBe(0)

    singleSession.form.include_variants = 1
    singleSession.form.include_variant_types = ['Plus', 'plus', 'Special', 'SPECIAL']
    const singlePayload = buildSingleSubscribeUpdatePayload(singleSession.form, {
      releaseGroup: '',
      originalSubscribe: raw,
      initialTotalEpisode: singleSession.initialActiveVersionTotalEpisode,
    })
    expect(singlePayload.include_variants).toBe(1)
    expect(singlePayload.include_variant_types).toEqual(['Plus', 'Special'])
    expect(singlePayload.version_rules).toBeUndefined()
    expect(singlePayload.version_mode).toBeUndefined()

    // 指定字幕组升格为单版本时，include_variants / include_variant_types 留在顶层，绝不进入 version_rules[0].settings
    const promotedPayload = buildSingleSubscribeUpdatePayload(singleSession.form, {
      releaseGroup: 'ADWeb',
      originalSubscribe: raw,
      initialTotalEpisode: singleSession.initialActiveVersionTotalEpisode,
    })
    expect(promotedPayload.include_variants).toBe(1)
    expect(promotedPayload.include_variant_types).toEqual(['Plus', 'Special'])
    expect(promotedPayload.version_rules?.[0].settings).not.toHaveProperty('include_variants')
    expect(promotedPayload.version_rules?.[0].settings).not.toHaveProperty('include_variant_types')

    // 多版本解耦编辑时，同样仅回写顶层 include_variants / include_variant_types，且不写入任何 version_rules[].settings
    const multiRaw = createSubscribe({
      id: 205,
      include_variants: 0,
      include_variant_types: ['Pilot'],
      name: '综艺多版本',
      season: 1,
      type: '电视剧',
      version_mode: 'all',
      version_rules: [
        { id: 'v1', name: '版本一', enabled: true, settings: { filter_groups: [], sites: [] } },
        { id: 'v2', name: '版本二', enabled: true, settings: { filter_groups: [], sites: [] } },
      ],
    })
    const multiSession = initSubscribeEditSession(multiRaw, { newVersionName: '新版本', versionId: 'v2' })
    expect(multiSession.form.include_variants).toBe(0)
    expect(multiSession.form.include_variant_types).toEqual(['Pilot'])
    multiSession.form.include_variants = 1
    multiSession.form.include_variant_types = ['Plus', 'Pilot']

    const multiPayload = buildVersionedSubscribeUpdatePayload({
      activeVersionId: multiSession.activeVersionId,
      form: multiSession.form,
      initialActiveVersionTotalEpisode: multiSession.initialActiveVersionTotalEpisode,
      originalSubscribe: multiRaw,
      versionId: 'v2',
      versionRules: multiSession.versionRules,
    })
    expect(multiPayload.include_variants).toBe(1)
    expect(multiPayload.include_variant_types).toEqual(['Plus', 'Pilot'])
    expect(multiPayload.version_rules?.[0].settings).not.toHaveProperty('include_variants')
    expect(multiPayload.version_rules?.[0].settings).not.toHaveProperty('include_variant_types')
    expect(multiPayload.version_rules?.[1].settings).not.toHaveProperty('include_variants')
    expect(multiPayload.version_rules?.[1].settings).not.toHaveProperty('include_variant_types')
  })
})
