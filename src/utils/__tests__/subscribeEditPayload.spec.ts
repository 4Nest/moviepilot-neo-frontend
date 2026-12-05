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
})
