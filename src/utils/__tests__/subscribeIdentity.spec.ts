import { describe, expect, it } from 'vitest'
import {
  createSubscribe,
  createSubscribeMovie,
  createSubscribeShare,
  createSubscribeTv,
} from '@tests/support/factories/subscribe'
import {
  hasAuthoritativeMediaId,
  isExternalDiscoverMedia,
  matchesSubscribeMedia,
  normalizeEpisodeGroup,
  normalizeMediaSource,
  resolveMediaSubscribeIdentity,
  resolveMediaSubscribeKey,
  resolveSubscribeMediaKey,
  toMediaSourcePrefix,
} from '@/utils/subscribeIdentity'

describe('subscribeIdentity', () => {
  it('normalizes media sources, prefixes, and episode groups consistently', () => {
    expect(normalizeMediaSource(' TMDB ')).toBe('themoviedb')
    expect(normalizeMediaSource('TheMovieDB')).toBe('themoviedb')
    expect(normalizeMediaSource('Bangumi')).toBe('bangumi')
    expect(normalizeMediaSource(undefined)).toBe('')

    expect(toMediaSourcePrefix('themoviedb')).toBe('tmdb')
    expect(toMediaSourcePrefix('tmdb')).toBe('tmdb')
    expect(toMediaSourcePrefix('anilist')).toBe('anilist')

    expect(normalizeEpisodeGroup('  group-1  ')).toBe('group-1')
    expect(normalizeEpisodeGroup('   ')).toBe('')
    expect(normalizeEpisodeGroup(null)).toBe('')
  })

  it('resolves MediaInfo identity with declared primary source taking precedence over auxiliary IDs', () => {
    const anilistWithAuxTmdb = createSubscribeTv({
      anilist_id: 154587,
      source: 'anilist',
      tmdb_id: 209867,
    })
    expect(resolveMediaSubscribeIdentity(anilistWithAuxTmdb)).toEqual({
      mediaId: '154587',
      mediaKey: 'anilist:154587',
      source: 'anilist',
    })
    expect(resolveMediaSubscribeKey(anilistWithAuxTmdb)).toBe('anilist:154587')

    const customSourceMedia = createSubscribeMovie({
      bangumi_id: undefined,
      douban_id: undefined,
      media_id: 'ext-42',
      mediaid_prefix: 'custom',
      source: 'custom',
      tmdb_id: undefined,
    })
    expect(resolveMediaSubscribeIdentity(customSourceMedia)).toEqual({
      mediaId: 'ext-42',
      mediaKey: 'custom:ext-42',
      source: 'custom',
    })
    expect(hasAuthoritativeMediaId(customSourceMedia)).toBe(false)
    expect(isExternalDiscoverMedia(customSourceMedia)).toBe(true)
    expect(isExternalDiscoverMedia({ ...customSourceMedia, source: undefined })).toBe(true)
  })

  it('falls back across authoritative IDs in themoviedb > douban > bangumi > anilist order and ignores zero IDs', () => {
    expect(
      resolveMediaSubscribeKey(
        createSubscribeMovie({ anilist_id: 40, bangumi_id: '30', douban_id: '20', source: undefined, tmdb_id: 10 }),
      ),
    ).toBe('tmdb:10')
    expect(
      resolveMediaSubscribeKey(
        createSubscribeMovie({ anilist_id: 40, bangumi_id: '30', douban_id: '20', source: undefined, tmdb_id: 0 }),
      ),
    ).toBe('douban:20')
    expect(
      resolveMediaSubscribeKey(
        createSubscribeMovie({
          anilist_id: 40,
          bangumi_id: '30',
          douban_id: '0',
          source: undefined,
          tmdb_id: undefined,
        }),
      ),
    ).toBe('bangumi:30')
    expect(
      resolveMediaSubscribeKey(
        createSubscribeMovie({
          anilist_id: 40,
          bangumi_id: undefined,
          douban_id: undefined,
          source: undefined,
          tmdb_id: undefined,
        }),
      ),
    ).toBe('anilist:40')
    expect(resolveMediaSubscribeKey(undefined)).toBe('')
  })

  it('resolves subscribe and share keys in unified priority order without mediaid shadowing authoritative IDs', () => {
    expect(
      resolveSubscribeMediaKey(
        createSubscribe({
          media_id: '88',
          media_source: 'themoviedb',
          mediaid: 'legacy:1',
          tmdbid: 99,
        }),
      ),
    ).toBe('tmdb:88')

    // 当同时存在历史 mediaid 与权威 tmdbid 时，权威 tmdbid 优先，统一 SubscribeCard 与插件入口口径
    expect(
      resolveSubscribeMediaKey(
        createSubscribe({
          media_id: undefined,
          media_source: undefined,
          mediaid: 'legacy:1',
          tmdbid: 500,
        }),
      ),
    ).toBe('tmdb:500')

    expect(resolveSubscribeMediaKey(createSubscribeShare({ doubanid: 'db-20', tmdbid: 0 }))).toBe('douban:db-20')
    expect(resolveSubscribeMediaKey({ bangumiid: 30 })).toBe('bangumi:30')
    expect(resolveSubscribeMediaKey({ anilistid: 40 })).toBe('anilist:40')
    expect(resolveSubscribeMediaKey({ mediaid: 'custom:legacy-7' })).toBe('custom:legacy-7')
    expect(resolveSubscribeMediaKey({})).toBeUndefined()
    expect(resolveSubscribeMediaKey(null)).toBeUndefined()
  })

  it('matches subscribe records against MediaInfo across structured keys, legacy mediaid, and auxiliary IDs', () => {
    const tvMedia = createSubscribeTv({
      bangumi_id: '9555',
      douban_id: 'db-9554',
      source: 'bangumi',
      tmdb_id: 1001,
    })

    // 1. 结构化主键匹配
    expect(matchesSubscribeMedia({ media_id: '9555', media_source: 'bangumi' }, tvMedia)).toBe(true)
    // 2. 历史 mediaid 匹配
    expect(matchesSubscribeMedia({ mediaid: 'bangumi:9555' }, tvMedia)).toBe(true)
    // 3. 跨源辅助权威 ID 交集匹配（含数字/字符串 bangumiid 兼容）
    expect(matchesSubscribeMedia({ bangumiid: 9555, media_id: '1001', media_source: 'themoviedb' }, tvMedia)).toBe(true)
    expect(matchesSubscribeMedia({ tmdbid: 1001 }, tvMedia)).toBe(true)
    expect(matchesSubscribeMedia({ doubanid: 'db-9554' }, tvMedia)).toBe(true)
    // 4. 不匹配或空/0 值不误判
    expect(matchesSubscribeMedia({ bangumiid: 9999, tmdbid: 2002 }, tvMedia)).toBe(false)
    expect(
      matchesSubscribeMedia(
        { tmdbid: 0 },
        createSubscribeMovie({ anilist_id: undefined, bangumi_id: undefined, douban_id: undefined, tmdb_id: 0 }),
      ),
    ).toBe(false)
    expect(matchesSubscribeMedia(null, tvMedia)).toBe(false)
  })
})
