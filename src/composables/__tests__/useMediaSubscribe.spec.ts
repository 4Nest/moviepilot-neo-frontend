import api from '@/api'
import type { MediaInfo, MediaSeason, Subscribe } from '@/api/types'
import {
  getMediaSubscribeId,
  getMediaSubscribeIdentity,
  getSubscribeMode,
  type SeasonSubscribeModes,
  type SubscribeMode,
  type SubscribedSeasonModesByGroup,
  type SubscribedSeasonsByGroup,
  useMediaSubscribe,
} from '@/composables/useMediaSubscribe'
import { getActiveRequestsCount, setNavigatingState } from '@/utils/requestOptimizer'
import { useSubscribeRefresh } from '@/composables/useSubscribeRefresh'
import { fireEvent, screen, waitFor } from '@testing-library/vue'
import { createSubscribe, createSubscribeMovie, createSubscribeTv } from '@tests/support/factories/subscribe'
import { mediaDetailsHandler } from '@tests/support/msw/handlers/media'
import {
  createSubscribeHandler,
  defaultSubscribeConfigHandler,
  deleteSubscribeByMediaHandler,
  querySubscribeByMediaHandler,
  subscribeApiUrls,
  subscribeListHandler,
  updateSubscribeHandler,
} from '@tests/support/msw/handlers/subscribe'
import { server } from '@tests/support/msw/server'
import { HttpResponse, http } from 'msw'
import { renderWithProviders } from '@tests/support/render'
import { flushPromises } from '@vue/test-utils'
import { defineComponent, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  cacheStatus: vi.fn(),
  confirm: vi.fn(),
  doneProgress: vi.fn(),
  onEditRemove: vi.fn(),
  openSharedDialog: vi.fn(),
  startProgress: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}))

vi.mock('vue-toastification', () => ({
  useToast: () => ({ error: mocks.toastError, success: mocks.toastSuccess }),
}))

vi.mock('@/composables/useConfirm', () => ({
  useConfirm: () => mocks.confirm,
}))

vi.mock('@/composables/useSharedDialog', () => ({
  openSharedDialog: (...args: unknown[]) => mocks.openSharedDialog(...args),
}))

vi.mock('@/api/nprogress', () => ({
  configureNProgress: vi.fn(),
  doneNProgress: mocks.doneProgress,
  startNProgress: mocks.startProgress,
}))

vi.mock('@/utils/mediaStatusCache', () => ({
  setCachedMediaSubscribeStatus: (...args: unknown[]) => mocks.cacheStatus(...args),
}))

interface MultiSeasonInput {
  episodeGroup?: string
  modes?: SubscribeMode | SeasonSubscribeModes
  seasons?: MediaSeason[]
  visible?: number[]
}

interface HarnessOptions {
  actionSeason?: number | null
  isExists?: boolean
  isSubscribed?: boolean
  media?: MediaInfo
  modes?: SeasonSubscribeModes
  modesByGroup?: SubscribedSeasonModesByGroup
  multi?: MultiSeasonInput
  seasonsByGroup?: SubscribedSeasonsByGroup
  seasonsMap?: Record<number, boolean>
  subscribedSeasons?: number[]
  superUser?: boolean
  useSeasonMap?: boolean
}

async function renderSubscribeHarness(options: HarnessOptions = {}) {
  const media = options.media
  const actionSeason = options.actionSeason ?? (media?.type === '电视剧' ? (media.season ?? 1) : null)
  const Harness = defineComponent({
    name: 'MediaSubscribeHarness',
    setup() {
      const isSubscribed = ref(options.isSubscribed ?? false)
      const seasonsSubscribed = ref<Record<number, boolean>>({ ...(options.seasonsMap ?? {}) })
      const subscribedSeasons = ref([...(options.subscribedSeasons ?? [])])
      const subscribedSeasonModes = ref<SeasonSubscribeModes>({ ...(options.modes ?? {}) })
      const subscribedSeasonsByGroup = options.seasonsByGroup
        ? ref<SubscribedSeasonsByGroup>(JSON.parse(JSON.stringify(options.seasonsByGroup)))
        : undefined
      const subscribedSeasonModesByGroup = options.modesByGroup
        ? ref<SubscribedSeasonModesByGroup>(JSON.parse(JSON.stringify(options.modesByGroup)))
        : undefined
      const checkResult = ref('idle')
      const actions = useMediaSubscribe({
        getSubscribeStatusKey: season => `status:${season ?? 'all'}`,
        isExists: () => options.isExists ?? false,
        isSubscribed,
        media: () => media,
        onEditRemove: mocks.onEditRemove,
        primarySeason: () => media?.season ?? null,
        seasonsSubscribed: options.useSeasonMap ? seasonsSubscribed : undefined,
        subscribedSeasonModes,
        subscribedSeasonModesByGroup,
        subscribedSeasons,
        subscribedSeasonsByGroup,
      })

      async function check() {
        try {
          checkResult.value = (await actions.checkSubscribe(actionSeason)) ? 'subscribed' : 'missing'
        } catch {
          checkResult.value = 'error'
        }
      }

      function alignSeasons() {
        return actions.subscribeSeasons(
          options.multi?.seasons ?? [],
          {},
          options.multi?.episodeGroup ?? 'episode-group-1',
          options.multi?.modes ?? 'normal',
          options.multi?.visible ?? [],
        )
      }

      return {
        addBestFull: () => actions.addSubscribe(actionSeason, { best_version: 1, best_version_full: 1 }),
        addNormal: () => actions.addSubscribe(actionSeason),
        alignSeasons,
        check,
        checkResult,
        handlePrimary: () => actions.handleSubscribe(),
        handleSeason: () => actions.handleSubscribe(actionSeason, 'episode-group-entry'),
        isSubscribed,
        modes: subscribedSeasonModes,
        openSeason: () => actions.openSubscribeSeasonDialog(actionSeason, 'episode-group-entry'),
        remove: () => actions.removeSubscribe(actionSeason),
        seasons: subscribedSeasons,
        seasonsMap: seasonsSubscribed,
      }
    },
    template: `
      <button type="button" @click="handlePrimary">primary</button>
      <button type="button" @click="handleSeason">season</button>
      <button type="button" @click="addNormal">add-normal</button>
      <button type="button" @click="addBestFull">add-best-full</button>
      <button type="button" @click="remove">remove</button>
      <button type="button" @click="check">check</button>
      <button type="button" @click="openSeason">open-season</button>
      <button type="button" @click="alignSeasons">align-seasons</button>
      <output data-testid="subscribed">{{ String(isSubscribed) }}</output>
      <output data-testid="seasons">{{ JSON.stringify(seasons) }}</output>
      <output data-testid="season-map">{{ JSON.stringify(seasonsMap) }}</output>
      <output data-testid="modes">{{ JSON.stringify(modes) }}</output>
      <output data-testid="check-result">{{ checkResult }}</output>
    `,
  })

  return renderWithProviders(Harness, {
    initialState: {
      user: {
        superUser: options.superUser ?? true,
        userName: 'tester',
      },
    },
  })
}

function getDialogCall(index = 0) {
  const [, props, events, options] = mocks.openSharedDialog.mock.calls[index] as [
    unknown,
    Record<string, unknown>,
    Record<string, (...args: any[]) => unknown>,
    Record<string, unknown>,
  ]
  return { events, options, props }
}

describe('media subscribe identifiers and modes', () => {
  it.each([
    ['TMDB before all fallback identifiers', { bangumi_id: '30', douban_id: '20', tmdb_id: 10 }, 'tmdb:10'],
    [
      'Douban before Bangumi and generic identifiers',
      { bangumi_id: '30', douban_id: '20', tmdb_id: undefined },
      'douban:20',
    ],
    [
      'Bangumi before a generic identifier',
      { bangumi_id: '30', douban_id: undefined, tmdb_id: undefined },
      'bangumi:30',
    ],
    ['AniList after Bangumi', { anilist_id: 40, bangumi_id: undefined, tmdb_id: undefined }, 'anilist:40'],
    [
      'generic identifiers when provider ids are absent',
      { bangumi_id: undefined, douban_id: undefined, media_id: 'abc', mediaid_prefix: 'custom', tmdb_id: undefined },
      'custom:abc',
    ],
  ])('uses %s', (_case, overrides, expected) => {
    expect(getMediaSubscribeId(createSubscribeMovie(overrides))).toBe(expected)
  })

  it('keeps the declared AniList identity when TMDB is only auxiliary data', () => {
    const media = createSubscribeTv({
      anilist_id: 154587,
      source: 'anilist',
      tmdb_id: 209867,
    })

    expect(getMediaSubscribeIdentity(media)).toEqual({
      mediaId: '154587',
      mediaKey: 'anilist:154587',
      source: 'anilist',
    })
  })

  it.each([
    [{ best_version: false, best_version_full: true }, 'normal'],
    [{ best_version: 0, best_version_full: 1 }, 'normal'],
    [{ best_version: '0', best_version_full: '1' }, 'normal'],
    [{ best_version: true, best_version_full: false }, 'best_version'],
    [{ best_version: 1, best_version_full: 0 }, 'best_version'],
    [{ best_version: '1', best_version_full: '1' }, 'best_version_full'],
  ] as const)('normalizes compatible mode flags %#', (subscribe, expected) => {
    expect(getSubscribeMode(subscribe)).toBe(expected)
  })
})

describe('useMediaSubscribe entry flows', () => {
  beforeEach(() => {
    mocks.confirm.mockResolvedValue(true)
    mocks.openSharedDialog.mockReturnValue({ close: vi.fn(), id: 1, updateProps: vi.fn() })
  })

  afterEach(async () => {
    setNavigatingState(false)
    await flushPromises()
    await waitFor(() => expect(getActiveRequestsCount()).toBe(0))
  })

  it('切换页面后继续完成订阅，通知列表刷新且不在新页面弹出编辑窗口', async () => {
    let release!: () => void
    const pending = new Promise<void>(resolve => {
      release = resolve
    })
    const created = vi.fn(() => pending)
    const configQueried = vi.fn()
    const revision = useSubscribeRefresh()
    const previousRevision = revision.value
    server.use(
      createSubscribeHandler({ data: { id: 513 }, success: true }, 200, created),
      defaultSubscribeConfigHandler('电视剧', { show_edit_dialog: true }, 200, configQueried),
    )
    const { router } = await renderSubscribeHarness({ media: createSubscribeTv({ title: '切页番剧' }) })
    await fireEvent.click(screen.getByRole('button', { name: 'add-normal' }))
    await waitFor(() => expect(created).toHaveBeenCalledOnce())

    try {
      setNavigatingState(true)
      await router.push('/subscribe/tv')
    } finally {
      release()
    }

    await waitFor(() => expect(mocks.doneProgress).toHaveBeenCalledOnce())
    expect(screen.getByTestId('subscribed')).toHaveTextContent('true')
    expect(mocks.toastSuccess).toHaveBeenCalledOnce()
    expect(mocks.toastError).not.toHaveBeenCalled()
    expect(mocks.openSharedDialog).not.toHaveBeenCalled()
    expect(configQueried).not.toHaveBeenCalled()
    expect(revision.value).toBe(previousRevision + 1)
  })

  it('creates a normal movie subscription and synchronizes public state', async () => {
    const media = createSubscribeMovie({ title: '普通电影', tmdb_id: 101, year: '2025' })
    const created = vi.fn()
    server.use(
      createSubscribeHandler({ data: { id: 501 }, success: true }, 200, created),
      defaultSubscribeConfigHandler('电影', { show_edit_dialog: false }),
    )
    await renderSubscribeHarness({ media })

    await fireEvent.click(screen.getByRole('button', { name: 'primary' }))

    await waitFor(() => expect(created).toHaveBeenCalledOnce())
    await waitFor(() => expect(mocks.doneProgress).toHaveBeenCalledOnce())
    expect(created).toHaveBeenCalledWith({
      episode_group: '',
      media_id: '101',
      media_source: 'themoviedb',
      mediaid: 'tmdb:101',
      name: '普通电影',
      season: null,
      tmdbid: 101,
      type: '电影',
      year: '2025',
    })
    expect(screen.getByTestId('subscribed')).toHaveTextContent('true')
    expect(mocks.cacheStatus).toHaveBeenCalledWith('status:all', true)
    expect(mocks.toastSuccess).toHaveBeenCalled()
    expect(mocks.startProgress).toHaveBeenCalledOnce()
    expect(mocks.doneProgress).toHaveBeenCalledOnce()
  })

  it('creates an AniList subscription without promoting its auxiliary TMDB ID', async () => {
    const media = createSubscribeTv({
      anilist_id: 154587,
      source: 'anilist',
      title: 'AniList 订阅剧集',
      tmdb_id: 209867,
    })
    const created = vi.fn()
    server.use(
      createSubscribeHandler({ data: { id: 512 }, success: true }, 200, created),
      defaultSubscribeConfigHandler('电视剧', { show_edit_dialog: false }),
    )
    await renderSubscribeHarness({ media })

    await fireEvent.click(screen.getByRole('button', { name: 'add-normal' }))

    await waitFor(() => expect(created).toHaveBeenCalledOnce())
    expect(created.mock.calls[0][0]).toMatchObject({
      anilistid: 154587,
      media_id: '154587',
      media_source: 'anilist',
      mediaid: 'anilist:154587',
      season: 1,
      tmdbid: 209867,
    })
  })

  it('keeps a successful creation successful when default configuration loading fails', async () => {
    const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {})
    const media = createSubscribeMovie({ title: '辅助查询失败电影', tmdb_id: 111 })
    const created = vi.fn()
    const configQueried = vi.fn()
    server.use(
      createSubscribeHandler({ data: { id: 511 }, success: true }, 200, created),
      defaultSubscribeConfigHandler('电影', {}, 500, configQueried),
    )
    await renderSubscribeHarness({ media })

    await fireEvent.click(screen.getByRole('button', { name: 'primary' }))

    await waitFor(() => expect(created).toHaveBeenCalledOnce())
    await waitFor(() => expect(configQueried).toHaveBeenCalledOnce())
    await waitFor(() => expect(mocks.doneProgress).toHaveBeenCalledOnce())
    expect(screen.getByTestId('subscribed')).toHaveTextContent('true')
    expect(mocks.cacheStatus).toHaveBeenCalledWith('status:all', true)
    expect(mocks.toastSuccess).toHaveBeenCalledOnce()
    expect(mocks.toastError).not.toHaveBeenCalled()
    expect(mocks.openSharedDialog).not.toHaveBeenCalled()
    expect(consoleLog).toHaveBeenCalledOnce()
  })

  it('opens the mode chooser for an existing movie and creates the selected mode', async () => {
    const media = createSubscribeMovie({ title: '已入库电影', tmdb_id: 102 })
    const created = vi.fn()
    server.use(
      createSubscribeHandler({ data: { id: 502 }, success: true }, 200, created),
      defaultSubscribeConfigHandler('电影', { show_edit_dialog: false }),
    )
    await renderSubscribeHarness({ isExists: true, media })

    await fireEvent.click(screen.getByRole('button', { name: 'primary' }))
    const modeDialog = getDialogCall()
    expect(modeDialog.props).toMatchObject({ modes: ['normal', 'best_version'], type: '电影' })

    modeDialog.events.choose('best_version')
    await waitFor(() => expect(created).toHaveBeenCalledOnce())
    await waitFor(() => expect(mocks.doneProgress).toHaveBeenCalledOnce())
    expect(created.mock.calls[0][0]).toMatchObject({ best_version: 1, best_version_full: 0, season: null })
  })

  it('opens the TV season chooser with current state and the default mode', async () => {
    const media = createSubscribeTv({ season: 2, title: '季选择剧集', tmdb_id: 103 })
    server.use(defaultSubscribeConfigHandler('电视剧', { best_version: '1', best_version_full: '1' }))
    await renderSubscribeHarness({
      media,
      modes: { 1: 'normal', 2: 'best_version' },
      subscribedSeasons: [1, 2],
    })

    await fireEvent.click(screen.getByRole('button', { name: 'primary' }))

    await waitFor(() => expect(mocks.openSharedDialog).toHaveBeenCalledOnce())
    const dialog = getDialogCall()
    expect(dialog.props).toMatchObject({
      defaultSubscribeMode: 'best_version_full',
      selectedSeason: undefined,
      subscribedSeasonModes: { 1: 'normal', 2: 'best_version' },
      subscribedSeasons: [1, 2],
    })
    expect(dialog.options).toEqual({ closeOn: ['close', 'subscribe'] })
  })

  it('opens the season chooser from an unsubscribed TV season entry', async () => {
    const media = createSubscribeTv({ season: 2, title: '单季入口剧集', tmdb_id: 1031 })
    server.use(defaultSubscribeConfigHandler('电视剧', { best_version: 0 }))
    await renderSubscribeHarness({ actionSeason: 2, media })

    await fireEvent.click(screen.getByRole('button', { name: 'season' }))

    await waitFor(() => expect(mocks.openSharedDialog).toHaveBeenCalledOnce())
    const dialog = getDialogCall()
    expect(dialog.props).toMatchObject({
      initialEpisodeGroup: 'episode-group-entry',
      selectedSeason: 2,
    })
  })

  it('cancels a subscribed movie from the primary entry', async () => {
    const deleted = vi.fn()
    server.use(deleteSubscribeByMediaHandler('tmdb:1032', { success: true }, 200, url => deleted(url)))
    await renderSubscribeHarness({
      isSubscribed: true,
      media: createSubscribeMovie({ title: '主入口取消电影', tmdb_id: 1032 }),
    })

    await fireEvent.click(screen.getByRole('button', { name: 'primary' }))

    await waitFor(() => expect(deleted).toHaveBeenCalledOnce())
    expect((deleted.mock.calls[0][0] as URL).searchParams.has('season')).toBe(false)
    expect(screen.getByTestId('subscribed')).toHaveTextContent('false')
    expect(mocks.cacheStatus).toHaveBeenCalledWith('status:all', false)
  })

  it('cancels a subscribed TV season only after confirmation', async () => {
    const media = createSubscribeTv({ season: 2, title: '取消季剧集', tmdb_id: 104 })
    const deleted = vi.fn()
    server.use(deleteSubscribeByMediaHandler('tmdb:104', { success: true }, 200, url => deleted(url)))
    await renderSubscribeHarness({
      isSubscribed: true,
      media,
      modes: { 1: 'normal', 2: 'best_version' },
      seasonsMap: { 1: true, 2: true },
      subscribedSeasons: [1, 2],
      useSeasonMap: true,
    })
    mocks.confirm.mockResolvedValueOnce(false)

    await fireEvent.click(screen.getByRole('button', { name: 'season' }))
    expect(deleted).not.toHaveBeenCalled()

    await fireEvent.click(screen.getByRole('button', { name: 'season' }))
    await waitFor(() => expect(deleted).toHaveBeenCalledOnce())
    expect((deleted.mock.calls[0][0] as URL).searchParams.get('season')).toBe('2')
    expect(screen.getByTestId('season-map')).toHaveTextContent('"2":false')
    expect(screen.getByTestId('modes')).not.toHaveTextContent('"2"')
    expect(screen.getByTestId('subscribed')).toHaveTextContent('true')
    expect(mocks.cacheStatus).toHaveBeenCalledWith('status:2', false)
  })

  it.each([
    {
      label: 'Douban',
      media: createSubscribeTv({ douban_id: 'db-1', tmdb_id: undefined }),
      mediaId: 'douban:db-1',
      record: createSubscribe({ doubanid: 'db-1', season: 2, tmdbid: 0, type: '电视剧' }),
    },
    {
      label: 'Bangumi',
      media: createSubscribeTv({ bangumi_id: '42', tmdb_id: undefined }),
      mediaId: 'bangumi:42',
      record: createSubscribe({ bangumiid: 42, season: 2, tmdbid: 0, type: '电视剧' }),
    },
    {
      label: 'AniList',
      media: createSubscribeTv({ anilist_id: 154587, tmdb_id: undefined }),
      mediaId: 'anilist:154587',
      record: createSubscribe({ anilistid: 154587, season: 2, tmdbid: 0, type: '电视剧' }),
    },
    {
      label: 'generic provider',
      media: createSubscribeTv({ media_id: 'series-1', mediaid_prefix: 'custom', tmdb_id: undefined }),
      mediaId: 'custom:series-1',
      record: createSubscribe({ mediaid: 'custom:series-1', season: 2, tmdbid: 0, type: '电视剧' }),
    },
  ])('queries $label subscriptions through the media endpoint', async ({ media, mediaId, record }) => {
    const queried = vi.fn()
    server.use(querySubscribeByMediaHandler(mediaId, record, 200, url => queried(url)))
    await renderSubscribeHarness({ actionSeason: 2, media })

    await fireEvent.click(screen.getByRole('button', { name: 'check' }))

    await waitFor(() => expect(screen.getByTestId('check-result')).toHaveTextContent('subscribed'))
    expect(queried).toHaveBeenCalledOnce()
    expect((queried.mock.calls[0][0] as URL).searchParams.get('season')).toBe('2')
  })

  it('cancels a non-TMDB season through the media endpoint', async () => {
    const media = createSubscribeTv({ douban_id: 'db-delete', tmdb_id: undefined })
    const deleted = vi.fn()
    server.use(deleteSubscribeByMediaHandler('douban:db-delete', { success: true }, 200, url => deleted(url)))
    await renderSubscribeHarness({
      actionSeason: 2,
      isSubscribed: true,
      media,
      seasonsMap: { 2: true },
      useSeasonMap: true,
    })

    await fireEvent.click(screen.getByRole('button', { name: 'remove' }))

    await waitFor(() => expect(deleted).toHaveBeenCalledOnce())
    expect((deleted.mock.calls[0][0] as URL).searchParams.get('season')).toBe('2')
    expect((deleted.mock.calls[0][0] as URL).searchParams.get('title')).toBe(media.title)
    expect(screen.getByTestId('season-map')).toHaveTextContent('"2":false')
  })

  it('resolves external discover TV media to authoritative TMDB identity, syncs subscribed seasons, and keeps default season', async () => {
    const externalTv = createSubscribeTv({
      anilist_id: undefined,
      bangumi_id: undefined,
      douban_id: undefined,
      media_id: 'ep-28234',
      mediaid_prefix: 'bilibili',
      season: 2,
      source: 'bilibili',
      title: '凡人修仙传',
      tmdb_id: undefined,
      type: '电视剧',
      year: '2020',
    })
    const resolvedTmdbTv = createSubscribeTv({
      source: 'themoviedb',
      title: '凡人修仙传',
      tmdb_id: 106449,
      type: '电视剧',
      year: '2020',
    })
    const detailRequested = vi.fn()
    const created = vi.fn()
    server.use(
      mediaDetailsHandler('bilibili:ep-28234', resolvedTmdbTv, 200, url => detailRequested(url)),
      subscribeListHandler([
        createSubscribe({
          best_version: 1,
          best_version_full: 0,
          episode_group: 'eg-bilibili',
          id: 801,
          season: 1,
          tmdbid: 106449,
          type: '电视剧',
        }),
      ]),
      defaultSubscribeConfigHandler('电视剧', { best_version: 0, show_edit_dialog: false }),
      createSubscribeHandler({ data: { id: 802 }, success: true }, 200, created),
    )

    await renderSubscribeHarness({ media: externalTv })
    await fireEvent.click(screen.getByRole('button', { name: 'primary' }))

    await waitFor(() => expect(mocks.openSharedDialog).toHaveBeenCalledOnce())
    expect(detailRequested).toHaveBeenCalledOnce()
    expect(Object.fromEntries((detailRequested.mock.calls[0][0] as URL).searchParams)).toEqual({
      title: '凡人修仙传',
      type_name: '电视剧',
      year: '2020',
    })

    const seasonDialog = getDialogCall()
    expect(seasonDialog.props).toMatchObject({
      media: expect.objectContaining({
        source: 'themoviedb',
        tmdb_id: 106449,
      }),
      selectedSeason: 2,
      subscribedSeasonModesByGroup: { 'eg-bilibili': { 1: 'best_version' } },
      subscribedSeasonsByGroup: { 'eg-bilibili': [1] },
    })

    // 在弹窗中确认订阅第 1、2 季，新增第 2 季应使用权威 tmdbid 提交并同步回原卡片订阅状态
    seasonDialog.events.subscribe(
      [{ season_number: 1 }, { season_number: 2 }],
      {},
      'eg-bilibili',
      { 1: 'best_version', 2: 'normal' },
      [1, 2],
    )
    await waitFor(() => expect(created).toHaveBeenCalledOnce())
    expect(created.mock.calls[0][0]).toMatchObject({
      episode_group: 'eg-bilibili',
      media_id: '106449',
      media_source: 'themoviedb',
      mediaid: 'tmdb:106449',
      season: 2,
      tmdbid: 106449,
    })
    // 再次打开季选择弹窗直接复用已解析的权威媒体缓存，不重复请求详情接口
    mocks.openSharedDialog.mockClear()
    await fireEvent.click(screen.getByRole('button', { name: 'open-season' }))
    await waitFor(() => expect(mocks.openSharedDialog).toHaveBeenCalledOnce())
    expect(detailRequested).toHaveBeenCalledOnce()
  })

  it('falls back smoothly to original external media when backend returns empty resolution or fails', async () => {
    const externalMovie = createSubscribeMovie({
      anilist_id: undefined,
      bangumi_id: undefined,
      douban_id: undefined,
      media_id: 'tx-900',
      mediaid_prefix: 'tencentvideo',
      source: 'tencentvideo',
      title: '未识别外部电影',
      tmdb_id: undefined,
      type: '电影',
      year: '2026',
    })
    const created = vi.fn()
    server.use(
      mediaDetailsHandler('tencentvideo:tx-900', { episode_run_time: [], origin_country: [] }),
      createSubscribeHandler({ data: { id: 803 }, success: true }, 200, created),
      defaultSubscribeConfigHandler('电影', { show_edit_dialog: false }),
    )

    const firstView = await renderSubscribeHarness({ media: externalMovie })
    await fireEvent.click(screen.getByRole('button', { name: 'primary' }))

    await waitFor(() => expect(created).toHaveBeenCalledOnce())
    expect(created.mock.calls[0][0]).toMatchObject({
      media_id: 'tx-900',
      media_source: 'tencentvideo',
      mediaid: 'tencentvideo:tx-900',
      name: '未识别外部电影',
    })
    expect(screen.getByTestId('subscribed')).toHaveTextContent('true')
    firstView.unmount()

    // 当详情接口直接返回 500 时同样平滑回退原外部媒体，不报错阻断
    const failingMovie = createSubscribeMovie({
      media_id: 'mg-500',
      mediaid_prefix: 'mangguo',
      source: 'mangguo',
      title: '接口异常外部电影',
      tmdb_id: undefined,
      type: '电影',
    })
    created.mockClear()
    server.use(
      mediaDetailsHandler('mangguo:mg-500', { episode_run_time: [], origin_country: [] }, 500),
      createSubscribeHandler({ data: { id: 804 }, success: true }, 200, created),
    )
    await renderSubscribeHarness({ media: failingMovie })
    await fireEvent.click(screen.getByRole('button', { name: 'primary' }))
    await waitFor(() => expect(created).toHaveBeenCalledOnce())
    expect(created.mock.calls[0][0]).toMatchObject({
      media_id: 'mg-500',
      media_source: 'mangguo',
      mediaid: 'mangguo:mg-500',
    })
  })

  it('aligns visible seasons while preserving hidden subscriptions', async () => {
    const media = createSubscribeTv({ title: '多季剧集', tmdb_id: 105 })
    const deleted = vi.fn()
    const queried = vi.fn()
    const updated = vi.fn()
    const created = vi.fn()
    server.use(
      deleteSubscribeByMediaHandler('tmdb:105', { success: true }, 200, url => deleted(url)),
      querySubscribeByMediaHandler(
        'tmdb:105',
        createSubscribe({ id: 605, season: 2, tmdbid: 105, type: '电视剧' }),
        200,
        url => queried(url),
      ),
      updateSubscribeHandler({ success: true }, 200, updated),
      createSubscribeHandler({ data: { id: 606 }, success: true }, 200, created),
    )
    await renderSubscribeHarness({
      isSubscribed: true,
      media,
      modes: { 1: 'normal', 2: 'normal', 4: 'best_version' },
      multi: {
        modes: { 2: 'best_version', 3: 'best_version_full' },
        seasons: [{ season_number: 2 }, { season_number: 3 }],
        visible: [1, 2, 3],
      },
      subscribedSeasons: [1, 2, 4],
    })

    await fireEvent.click(screen.getByRole('button', { name: 'align-seasons' }))

    await waitFor(() => expect(deleted).toHaveBeenCalledOnce())
    await waitFor(() => expect(updated).toHaveBeenCalledOnce())
    await waitFor(() => expect(created).toHaveBeenCalledOnce())
    expect((deleted.mock.calls[0][0] as URL).searchParams.get('season')).toBe('1')
    expect((queried.mock.calls[0][0] as URL).searchParams.get('season')).toBe('2')
    expect(updated.mock.calls[0][0]).toMatchObject({ best_version: 1, best_version_full: 0, id: 605, season: 2 })
    expect(created.mock.calls[0][0]).toMatchObject({
      best_version: 1,
      best_version_full: 1,
      episode_group: 'episode-group-1',
      season: 3,
    })
    await waitFor(() => expect(screen.getByTestId('seasons')).toHaveTextContent('[2,3,4]'))
    expect(screen.getByTestId('modes')).toHaveTextContent('"2":"best_version"')
    expect(screen.getByTestId('modes')).toHaveTextContent('"3":"best_version_full"')
    expect(screen.getByTestId('modes')).toHaveTextContent('"4":"best_version"')
  })

  it('synchronizes the created season after edit save and remove events', async () => {
    const media = createSubscribeTv({ season: 2, title: '编辑后同步', tmdb_id: 106 })
    server.use(
      createSubscribeHandler({ data: { id: 701 }, success: true }),
      defaultSubscribeConfigHandler('电视剧', { show_edit_dialog: true }),
    )
    await renderSubscribeHarness({
      isSubscribed: true,
      media,
      modes: { 1: 'normal' },
      subscribedSeasons: [1],
    })

    await fireEvent.click(screen.getByRole('button', { name: 'add-best-full' }))
    await waitFor(() => expect(mocks.openSharedDialog).toHaveBeenCalledOnce())
    expect(screen.getByTestId('seasons')).toHaveTextContent('[1,2]')
    const editDialog = getDialogCall()
    expect(editDialog.props).toEqual({ subid: 701 })

    editDialog.events.save(
      createSubscribe({ best_version: 1, best_version_full: 0, id: 701, season: 2, type: '电视剧' }),
    )
    await waitFor(() => expect(screen.getByTestId('modes')).toHaveTextContent('"2":"best_version"'))

    editDialog.events.remove()
    await waitFor(() => expect(screen.getByTestId('seasons')).toHaveTextContent('[1]'))
    expect(screen.getByTestId('subscribed')).toHaveTextContent('true')
    expect(screen.getByTestId('modes')).not.toHaveTextContent('"2"')
    expect(mocks.cacheStatus).toHaveBeenLastCalledWith('status:2', false)
    expect(mocks.onEditRemove).toHaveBeenCalledOnce()
  })

  it.each([
    ['business failure', 200, { message: 'duplicate', success: false }],
    ['HTTP failure', 500, { message: 'server down', success: false }],
  ])('keeps state unchanged when create returns a %s', async (_case, status, response) => {
    const revision = useSubscribeRefresh()
    const previousRevision = revision.value
    const consoleError = status === 500 ? vi.spyOn(console, 'error').mockImplementation(() => {}) : undefined
    server.use(createSubscribeHandler(response, status))
    await renderSubscribeHarness({ media: createSubscribeMovie({ tmdb_id: 107 }) })

    await fireEvent.click(screen.getByRole('button', { name: 'add-normal' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalled())
    expect(screen.getByTestId('subscribed')).toHaveTextContent('false')
    expect(mocks.cacheStatus).not.toHaveBeenCalled()
    expect(mocks.openSharedDialog).not.toHaveBeenCalled()
    expect(mocks.doneProgress).toHaveBeenCalledOnce()
    expect(revision.value).toBe(previousRevision)
    if (status === 500) expect(consoleError).toHaveBeenCalledOnce()
  })

  it.each([
    ['business failure', 200, { message: 'delete rejected', success: false }],
    ['HTTP failure', 500, { message: 'server down', success: false }],
  ])('keeps subscription state when removal returns a %s', async (_case, status, response) => {
    const consoleError = status === 500 ? vi.spyOn(console, 'error').mockImplementation(() => {}) : undefined
    const deleted = vi.fn()
    server.use(deleteSubscribeByMediaHandler('tmdb:108', response, status, url => deleted(url)))
    await renderSubscribeHarness({
      actionSeason: 2,
      isSubscribed: true,
      media: createSubscribeTv({ season: 2, tmdb_id: 108 }),
      modes: { 1: 'normal', 2: 'best_version' },
      seasonsMap: { 1: true, 2: true },
      subscribedSeasons: [1, 2],
      useSeasonMap: true,
    })

    await fireEvent.click(screen.getByRole('button', { name: 'remove' }))

    await waitFor(() => expect(deleted).toHaveBeenCalledOnce())
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalled())
    expect((deleted.mock.calls[0][0] as URL).searchParams.get('season')).toBe('2')
    expect(screen.getByTestId('subscribed')).toHaveTextContent('true')
    expect(screen.getByTestId('seasons')).toHaveTextContent('[1,2]')
    expect(screen.getByTestId('season-map')).toHaveTextContent('"2":true')
    expect(screen.getByTestId('modes')).toHaveTextContent('"2":"best_version"')
    expect(mocks.cacheStatus).not.toHaveBeenCalled()
    expect(mocks.doneProgress).toHaveBeenCalledOnce()
    if (status === 500) expect(consoleError).toHaveBeenCalledOnce()
  })

  it.each([
    ['business failure', 200, { message: 'update rejected', success: false }],
    ['HTTP failure', 500, { message: 'server down', success: false }],
  ])('keeps the subscribed mode when an update returns a %s', async (_case, status, response) => {
    const consoleError = status === 500 ? vi.spyOn(console, 'error').mockImplementation(() => {}) : undefined
    const media = createSubscribeTv({ title: '模式更新失败剧集', tmdb_id: 110 })
    const updated = vi.fn()
    server.use(
      querySubscribeByMediaHandler('tmdb:110', createSubscribe({ id: 710, season: 2, tmdbid: 110, type: '电视剧' })),
      updateSubscribeHandler(response, status, updated),
    )
    await renderSubscribeHarness({
      isSubscribed: true,
      media,
      modes: { 2: 'normal' },
      multi: {
        modes: { 2: 'best_version' },
        seasons: [{ season_number: 2 }],
        visible: [2],
      },
      subscribedSeasons: [2],
    })

    await fireEvent.click(screen.getByRole('button', { name: 'align-seasons' }))

    await waitFor(() => expect(updated).toHaveBeenCalledOnce())
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledOnce())
    expect(screen.getByTestId('subscribed')).toHaveTextContent('true')
    expect(screen.getByTestId('seasons')).toHaveTextContent('[2]')
    expect(screen.getByTestId('modes')).toHaveTextContent('"2":"normal"')
    expect(mocks.cacheStatus).not.toHaveBeenCalled()
    expect(mocks.doneProgress).toHaveBeenCalledOnce()
    if (status === 500) expect(consoleError).toHaveBeenCalledOnce()
  })

  it('maps a 404 query to missing and propagates other HTTP errors', async () => {
    const media = createSubscribeMovie({ tmdb_id: 109 })
    server.use(querySubscribeByMediaHandler('tmdb:109', {}, 404))
    await renderSubscribeHarness({ media })

    await fireEvent.click(screen.getByRole('button', { name: 'check' }))
    await waitFor(() => expect(screen.getByTestId('check-result')).toHaveTextContent('missing'))

    server.use(querySubscribeByMediaHandler('tmdb:109', {}, 500))
    await fireEvent.click(screen.getByRole('button', { name: 'check' }))
    await waitFor(() => expect(screen.getByTestId('check-result')).toHaveTextContent('error'))
  })

  it('does nothing when the current media is unavailable', async () => {
    await renderSubscribeHarness()

    await fireEvent.click(screen.getByRole('button', { name: 'primary' }))
    await fireEvent.click(screen.getByRole('button', { name: 'add-normal' }))
    await fireEvent.click(screen.getByRole('button', { name: 'open-season' }))

    expect(mocks.openSharedDialog).not.toHaveBeenCalled()
    expect(mocks.startProgress).not.toHaveBeenCalled()
  })

  it('blocks mode update requests for non-superusers in subscribeSeasons while still creating new seasons', async () => {
    const media = createSubscribeTv({ title: '普通用户季订阅剧', tmdb_id: 114 })
    const queried = vi.fn()
    const updated = vi.fn()
    const created = vi.fn()
    server.use(
      querySubscribeByMediaHandler('tmdb:114', createSubscribe({ id: 714, season: 1, tmdbid: 114 }), 200, queried),
      updateSubscribeHandler({ success: true }, 200, updated),
      createSubscribeHandler({ data: { id: 715 }, success: true }, 200, created),
    )
    await renderSubscribeHarness({
      isSubscribed: true,
      media,
      modes: { 1: 'normal' },
      multi: {
        modes: { 1: 'best_version', 2: 'best_version_full' },
        seasons: [{ season_number: 1 }, { season_number: 2 }],
        visible: [1, 2],
      },
      subscribedSeasons: [1],
      superUser: false,
    })

    await fireEvent.click(screen.getByRole('button', { name: 'align-seasons' }))

    await waitFor(() => expect(created).toHaveBeenCalledOnce())
    expect(queried).not.toHaveBeenCalled()
    expect(updated).not.toHaveBeenCalled()
    expect(created.mock.calls[0][0]).toMatchObject({ best_version: 1, best_version_full: 1, season: 2 })
  })

  it('syncs enabled version_rules best_version settings when updating mode while preserving disabled rules', async () => {
    const media = createSubscribeTv({ title: '多版本模式同步剧', tmdb_id: 115 })
    const updated = vi.fn()
    const existingRecord = createSubscribe({
      best_version: 0,
      best_version_full: 0,
      id: 716,
      season: 1,
      tmdbid: 115,
      type: '电视剧',
      version_mode: 'all',
      version_rules: [
        {
          id: 'v-enabled',
          name: '启用版本',
          enabled: true,
          release_group: 'LoliHouse',
          settings: {
            best_version: 0,
            best_version_full: 0,
            filter_groups: [],
            sites: [1],
          },
        },
        {
          id: 'v-disabled',
          name: '停用版本',
          enabled: false,
          release_group: 'VCB',
          settings: {
            best_version: 0,
            best_version_full: 0,
            filter_groups: [],
            sites: [2],
          },
        },
      ],
    })
    server.use(
      querySubscribeByMediaHandler('tmdb:115', existingRecord),
      updateSubscribeHandler({ success: true }, 200, updated),
    )
    await renderSubscribeHarness({
      isSubscribed: true,
      media,
      modes: { 1: 'normal' },
      multi: {
        modes: { 1: 'best_version_full' },
        seasons: [{ season_number: 1 }],
        visible: [1],
      },
      subscribedSeasons: [1],
    })

    await fireEvent.click(screen.getByRole('button', { name: 'align-seasons' }))

    await waitFor(() => expect(updated).toHaveBeenCalledOnce())
    const payload = updated.mock.calls[0][0] as Subscribe
    expect(payload).toMatchObject({ best_version: 1, best_version_full: 1 })
    expect(payload.version_rules?.[0].settings).toMatchObject({
      best_version: 1,
      best_version_full: 1,
      sites: [1],
    })
    expect(payload.version_rules?.[1].settings).toMatchObject({
      best_version: 0,
      best_version_full: 0,
      sites: [2],
    })
  })

  it('surfaces FastAPI 422 detail errors via getApiErrorMessage when adding a subscribe fails', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    server.use(
      http.post(subscribeApiUrls.create, () =>
        HttpResponse.json(
          {
            detail: [{ loc: ['body', 'season'], msg: 'Input should be a valid integer' }],
          },
          { status: 422 },
        ),
      ),
    )
    await renderSubscribeHarness({ media: createSubscribeMovie({ title: '校验失败电影', tmdb_id: 116 }) })

    await fireEvent.click(screen.getByRole('button', { name: 'add-normal' }))

    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith(expect.stringContaining('Input should be a valid integer')),
    )
    consoleError.mockRestore()
  })

  it('isolates seasons across episode groups, forwards episode_group and type on delete, resets episodeGroup, and manages NProgress once', async () => {
    const media = createSubscribeTv({ title: '剧集组隔离剧', tmdb_id: 120 })
    const deleted = vi.fn()
    const updated = vi.fn()
    const created = vi.fn()
    const revision = useSubscribeRefresh()
    const initialRevision = revision.value
    server.use(
      deleteSubscribeByMediaHandler('tmdb:120', { success: true }, 200, url => deleted(url)),
      querySubscribeByMediaHandler(
        'tmdb:120',
        createSubscribe({ episode_group: 'group-custom', id: 720, season: 2, tmdbid: 120, type: '电视剧' }),
      ),
      updateSubscribeHandler({ success: true }, 200, updated),
      createSubscribeHandler({ data: { id: 721 }, success: true }, 200, created),
      defaultSubscribeConfigHandler('电视剧', { show_edit_dialog: false }),
    )
    await renderSubscribeHarness({
      isSubscribed: true,
      media,
      modesByGroup: {
        '': { 1: 'normal' },
        'group-custom': { 2: 'normal', 3: 'normal' },
      },
      multi: {
        episodeGroup: 'group-custom',
        modes: { 1: 'normal', 2: 'best_version' },
        seasons: [{ season_number: 1 }, { season_number: 2 }],
        visible: [1, 2, 3],
      },
      seasonsByGroup: {
        '': [1],
        'group-custom': [2, 3],
      },
    })

    await fireEvent.click(screen.getByRole('button', { name: 'align-seasons' }))

    await waitFor(() => expect(mocks.doneProgress).toHaveBeenCalledOnce())
    // 批量季操作串行受控执行，NProgress 仅成对启停一次
    expect(mocks.startProgress).toHaveBeenCalledOnce()
    // 仅退订 group-custom 的 S03（并透传 episode_group 与 type），绝不误删默认组 S01
    expect(deleted).toHaveBeenCalledOnce()
    expect((deleted.mock.calls[0][0] as URL).searchParams.get('season')).toBe('3')
    expect((deleted.mock.calls[0][0] as URL).searchParams.get('episode_group')).toBe('group-custom')
    expect((deleted.mock.calls[0][0] as URL).searchParams.get('type')).toBe('电视剧')
    // 更新 group-custom 的 S02 模式
    expect(updated).toHaveBeenCalledOnce()
    // 允许在 group-custom 新建 S01（尽管默认组已有 S01）
    expect(created).toHaveBeenCalledOnce()
    expect(created.mock.calls[0][0]).toMatchObject({ episode_group: 'group-custom', season: 1 })
    // remove / update / add 均触发订阅变更通知
    expect(revision.value).toBe(initialRevision + 3)

    // 跨调用后 episodeGroup 自动复位，后续普通新增不再残留 group-custom
    created.mockClear()
    await fireEvent.click(screen.getByRole('button', { name: 'add-normal' }))
    await waitFor(() => expect(created).toHaveBeenCalledOnce())
    expect(created.mock.calls[0][0]).toMatchObject({ episode_group: '' })
  })

  it('notifies subscribe refresh after standalone removeSubscribe succeeds and passes empty episode_group for default TV group', async () => {
    const media = createSubscribeTv({ season: 1, title: '默认组退订通知剧', tmdb_id: 121 })
    const deleted = vi.fn()
    const revision = useSubscribeRefresh()
    const initialRevision = revision.value
    server.use(deleteSubscribeByMediaHandler('tmdb:121', { success: true }, 200, url => deleted(url)))

    await renderSubscribeHarness({
      actionSeason: 1,
      isSubscribed: true,
      media,
      seasonsMap: { 1: true },
      useSeasonMap: true,
    })

    await fireEvent.click(screen.getByRole('button', { name: 'remove' }))

    await waitFor(() => expect(deleted).toHaveBeenCalledOnce())
    expect((deleted.mock.calls[0][0] as URL).searchParams.get('episode_group')).toBe('')
    expect((deleted.mock.calls[0][0] as URL).searchParams.get('type')).toBe('电视剧')
    expect(revision.value).toBe(initialRevision + 1)
  })

  it('silently ignores request cancellation errors without showing error toast in addSubscribe and removeSubscribe (UP-23b)', async () => {
    const media = createSubscribeMovie({ title: '取消请求不误报电影', tmdb_id: 122 })
    const canceledError = Object.assign(new Error('canceled'), {
      code: 'ERR_CANCELED',
      name: 'CanceledError',
    })
    const postSpy = vi.spyOn(api, 'post').mockRejectedValueOnce(canceledError)
    const deleteSpy = vi.spyOn(api, 'delete').mockRejectedValueOnce(canceledError)
    const consoleErrSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    await renderSubscribeHarness({ media })

    await fireEvent.click(screen.getByRole('button', { name: 'add-normal' }))
    await waitFor(() => expect(postSpy).toHaveBeenCalledOnce())
    await waitFor(() => expect(mocks.doneProgress).toHaveBeenCalledOnce())
    expect(mocks.toastError).not.toHaveBeenCalled()
    expect(consoleErrSpy).not.toHaveBeenCalled()

    await fireEvent.click(screen.getByRole('button', { name: 'remove' }))
    await waitFor(() => expect(deleteSpy).toHaveBeenCalledOnce())
    await waitFor(() => expect(mocks.doneProgress).toHaveBeenCalledTimes(2))
    expect(mocks.toastError).not.toHaveBeenCalled()
    expect(consoleErrSpy).not.toHaveBeenCalled()

    postSpy.mockRestore()
    deleteSpy.mockRestore()
    consoleErrSpy.mockRestore()
  })
})
