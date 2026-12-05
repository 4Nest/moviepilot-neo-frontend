import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildSubscribeSiteOptions,
  invalidateSubscribeFormOptionsCache,
  resolveSubscribeSiteLabel,
  useSubscribeFormOptions,
  useSubscribeFormOptionsRevision,
} from '@/composables/useSubscribeFormOptions'
import {
  createSubscribeDirectory,
  createSubscribeDownloader,
  createSubscribeRuleGroup,
  createSubscribeSite,
} from '@tests/support/factories/subscribe'

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
}))

vi.mock('@/api', () => ({
  default: {
    get: (...args: unknown[]) => mocks.apiGet(...args),
  },
}))

vi.mock('@/composables/useChineseText', () => ({
  useI18n: () => ({
    t: (key: string) => (key === 'common.default' ? '默认' : key),
  }),
}))

describe('useSubscribeFormOptions', () => {
  beforeEach(() => {
    mocks.apiGet.mockReset()
    invalidateSubscribeFormOptionsCache()
  })

  it('loads rss sites, rule groups, downloaders, directories, and episode groups with normalized options', async () => {
    const activeSite = createSubscribeSite({ id: 1, is_active: true, name: '启用站点' })
    const inactiveSite = createSubscribeSite({ id: 2, is_active: false, name: '停用站点' })
    mocks.apiGet.mockImplementation((url: string) => {
      switch (url) {
        case 'site/rss':
          return Promise.resolve([activeSite, inactiveSite])
        case 'system/setting/UserFilterRuleGroups':
          return Promise.resolve({ success: true, data: { value: [createSubscribeRuleGroup({ name: '动漫优选' })] } })
        case 'download/clients':
          return Promise.resolve([createSubscribeDownloader({ name: 'qBittorrent' })])
        case 'system/setting/public/Directories':
          return Promise.resolve({
            success: true,
            data: { value: [createSubscribeDirectory({ download_path: '/downloads/tv', name: '剧集目录' })] },
          })
        case 'media/groups/550':
          return Promise.resolve([{ id: 'eg-1', name: 'BD 排序', group_count: 1, episode_count: 12 }])
        default:
          return Promise.resolve([])
      }
    })

    const options = useSubscribeFormOptions({ siteSource: 'rss' })
    await options.loadFormOptions()
    await options.loadEpisodeGroups(550, { mediaSource: 'themoviedb' })

    expect(options.sitesLoaded.value).toBe(true)
    expect(options.activeSites.value.map(item => item.id)).toEqual([1])
    expect(options.filterRuleGroupOptions.value).toEqual([{ title: '动漫优选', value: '动漫优选' }])
    expect(options.downloaderOptions.value).toEqual([
      { title: '默认', value: '' },
      { title: 'qBittorrent', value: 'qBittorrent' },
    ])
    expect(options.targetDirectoryOptions.value).toEqual([
      { label: '剧集目录 (/downloads/tv)', title: '/downloads/tv', value: '/downloads/tv' },
    ])
    expect(options.episodeGroups.value).toEqual([{ id: 'eg-1', name: 'BD 排序', group_count: 1, episode_count: 12 }])

    // 停用站点与移除站点 ID 均标灰展示并自动去重
    expect(options.getSiteSelectOptions([1, 2, 2, 99], id => `已移除 #${id}`)).toEqual([
      { title: '启用站点', value: 1, inactive: false },
      { title: '停用站点（已停用）', value: 2, inactive: true },
      { title: '已移除 #99', value: 99, inactive: true },
    ])
    expect(options.getSiteLabel(1, id => `#${id}`)).toBe('启用站点')
    expect(options.getSiteLabel(2, id => `#${id}`)).toBe('停用站点（已停用）')
    expect(options.getSiteLabel(99, id => `未知 #${id}`)).toBe('未知 #99')
  })

  it('supports all-site source, deduplicates concurrent in-flight requests, and honors cache TTL & invalidation', async () => {
    let resolveSites!: (value: unknown) => void
    mocks.apiGet.mockImplementation((url: string) => {
      if (url === 'site/') {
        return new Promise(resolve => {
          resolveSites = resolve
        })
      }
      return Promise.resolve([])
    })

    const first = useSubscribeFormOptions({ siteSource: 'all', cacheTtlMs: 60_000 })
    const second = useSubscribeFormOptions({ siteSource: 'all', cacheTtlMs: 60_000 })

    // 并发调用自动合并为单次请求
    const p1 = first.loadSites()
    const p2 = second.loadSites()
    expect(mocks.apiGet).toHaveBeenCalledTimes(1)
    expect(mocks.apiGet).toHaveBeenCalledWith('site/')

    resolveSites([createSubscribeSite({ id: 7, is_active: true, name: '全站一' })])
    await Promise.all([p1, p2])
    expect(first.activeSites.value).toHaveLength(1)
    expect(second.activeSites.value).toHaveLength(1)

    // TTL 窗口内命中缓存不重复请求
    await first.loadSites()
    expect(mocks.apiGet).toHaveBeenCalledTimes(1)

    // 显式 force 刷新或缓存失效后重新拉取，并递增 revision
    mocks.apiGet.mockResolvedValue([createSubscribeSite({ id: 8, is_active: true, name: '全站二' })])
    const revision = useSubscribeFormOptionsRevision()
    const prevRevision = revision.value
    invalidateSubscribeFormOptionsCache('sites')
    expect(revision.value).toBe(prevRevision + 1)

    await second.loadSites()
    expect(mocks.apiGet).toHaveBeenCalledTimes(2)
    expect(second.activeSites.value[0].name).toBe('全站二')
  })

  it('skips episode groups for non-TMDB sources or empty tmdbid and isolates per-source errors', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const options = useSubscribeFormOptions()
    await options.loadEpisodeGroups(550, { mediaSource: 'anilist' })
    await options.loadEpisodeGroups(0)
    expect(mocks.apiGet).not.toHaveBeenCalled()
    expect(warnSpy).toHaveBeenCalled()

    mocks.apiGet.mockImplementation((url: string) => {
      if (url === 'download/clients') return Promise.reject(new Error('downloader down'))
      if (url === 'site/rss')
        return Promise.resolve([createSubscribeSite({ id: 3, is_active: true, name: '正常站点' })])
      return Promise.resolve({ success: true, data: { value: [] } })
    })

    await options.loadFormOptions()
    expect(options.activeSites.value.map(s => s.name)).toEqual(['正常站点'])
    expect(errorSpy).toHaveBeenCalled()

    warnSpy.mockRestore()
    errorSpy.mockRestore()
  })

  it('exposes pure site option and label helpers for inactive and removed IDs', () => {
    const active = [createSubscribeSite({ id: 10, is_active: true, name: '站点A' })]
    const allMap = {
      10: active[0],
      11: createSubscribeSite({ id: 11, is_active: false, name: '站点B' }),
    }
    expect(buildSubscribeSiteOptions(active, allMap, [10, 11, 12], id => `已移除 #${id}`)).toEqual([
      { title: '站点A', value: 10, inactive: false },
      { title: '站点B（已停用）', value: 11, inactive: true },
      { title: '已移除 #12', value: 12, inactive: true },
    ])
    expect(resolveSubscribeSiteLabel(11, active, allMap, id => `#${id}`)).toBe('站点B（已停用）')
    expect(resolveSubscribeSiteLabel(12, active, allMap, id => `#${id}`)).toBe('#12')
  })

  it('normalizes string site IDs, filters null/invalid items, and resolves non-RssSites active sites from full site list', async () => {
    const rssActiveSite = createSubscribeSite({ id: 3, is_active: true, name: '观众' })
    const nonRssActiveSite = createSubscribeSite({ id: 5, is_active: true, name: '非RSS启用站' })
    const inactiveSite = createSubscribeSite({ id: 6, is_active: false, name: '停用站' })
    mocks.apiGet.mockImplementation((url: string) => {
      if (url === 'site/rss') return Promise.resolve([rssActiveSite])
      if (url === 'site/') return Promise.resolve([rssActiveSite, nonRssActiveSite, inactiveSite])
      return Promise.resolve([])
    })

    const options = useSubscribeFormOptions({ siteSource: 'rss' })
    await options.loadSites()

    // 字符串站点 ID "3" 命中启用站点，绝不误标「（已停用）」；null/0/负数不产生 #null；非 RssSites 启用站显示原名
    expect(
      options.getSiteSelectOptions(['3', 5, '6', null, undefined, 0, -1, 'invalid', 999], id => `已移除 #${id}`),
    ).toEqual([
      { title: '观众', value: 3, inactive: false },
      { title: '非RSS启用站', value: 5, inactive: false },
      { title: '停用站（已停用）', value: 6, inactive: true },
      { title: '已移除 #999', value: 999, inactive: true },
    ])

    expect(options.getSiteLabel('3', id => `未知 #${id}`)).toBe('观众')
    expect(options.getSiteLabel(5, id => `未知 #${id}`)).toBe('非RSS启用站')
    expect(options.getSiteLabel('6', id => `未知 #${id}`)).toBe('停用站（已停用）')
    expect(options.getSiteLabel(null, id => `未知 #${id}`)).toBe('')
  })

  it('guards loadEpisodeGroups against out-of-order responses and clearEpisodeGroups invalidation', async () => {
    let resolveFirst!: (value: unknown) => void
    let resolveSecond!: (value: unknown) => void
    mocks.apiGet.mockImplementation((url: string) => {
      if (url === 'media/groups/101') {
        return new Promise(resolve => {
          resolveFirst = resolve
        })
      }
      if (url === 'media/groups/202') {
        return new Promise(resolve => {
          resolveSecond = resolve
        })
      }
      return Promise.resolve([])
    })

    const options = useSubscribeFormOptions()
    const firstReq = options.loadEpisodeGroups(101)
    const secondReq = options.loadEpisodeGroups(202)

    resolveSecond([{ id: 'eg-202', name: '新剧集组', group_count: 1, episode_count: 12 }])
    await secondReq
    expect(options.episodeGroups.value.map(item => item.id)).toEqual(['eg-202'])

    // 旧请求晚于新请求返回时不得覆写新剧集组列表
    resolveFirst([{ id: 'eg-101', name: '旧剧集组', group_count: 2, episode_count: 24 }])
    await firstReq
    expect(options.episodeGroups.value.map(item => item.id)).toEqual(['eg-202'])

    // clearEpisodeGroups 清空并作废在途请求
    options.clearEpisodeGroups()
    expect(options.episodeGroups.value).toEqual([])
  })
})
