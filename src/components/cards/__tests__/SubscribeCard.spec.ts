import { formatDateDifference } from '@/@core/utils/formatters'
import type { Subscribe } from '@/api/types'
import SubscribeCard from '@/components/cards/SubscribeCard.vue'
import { fireEvent, screen, waitFor } from '@testing-library/vue'
import { createSubscribe } from '@tests/support/factories/subscribe'
import {
  deleteSubscribeByIdHandler,
  subscribeRecoveryActionHandler,
  searchSubscribeByIdHandler,
  updateSubscribeStatusHandler,
} from '@tests/support/msw/handlers/subscribe'
import { server } from '@tests/support/msw/server'
import { renderWithProviders } from '@tests/support/render'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  openSharedDialog: vi.fn(),
  routerPush: vi.fn(),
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

vi.mock('@/router', () => ({
  default: { push: (...args: unknown[]) => mocks.routerPush(...args) },
}))

function setViewport(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width, writable: true })
  window.dispatchEvent(new Event('resize'))
}

function observeElementsImmediately() {
  class ImmediateIntersectionObserver {
    readonly root = null
    readonly rootMargin = '0px'
    readonly thresholds = [0]

    constructor(private readonly callback: IntersectionObserverCallback) {}

    disconnect() {}

    observe(target: Element) {
      this.callback([{ intersectionRatio: 1, isIntersecting: true, target } as IntersectionObserverEntry], this)
    }

    takeRecords(): IntersectionObserverEntry[] {
      return []
    }

    unobserve() {}
  }

  vi.stubGlobal('IntersectionObserver', ImmediateIntersectionObserver)
}

async function renderCard(
  mediaOverrides: Partial<Subscribe> = {},
  props: Partial<{ batchMode: boolean; selected: boolean; sortable: boolean }> = {},
  globalImageCache = false,
  superUser = true,
) {
  const media = createSubscribe({
    backdrop: 'https://images.example.com/backdrop.jpg',
    id: 2501,
    last_update: '2026-07-16 12:00:00',
    name: '卡片测试媒体',
    poster: 'https://images.example.com/poster.jpg',
    ...mediaOverrides,
  })
  const result = await renderWithProviders(SubscribeCard, {
    initialState: {
      globalSettings: {
        data: { GLOBAL_IMAGE_CACHE: globalImageCache },
        initialized: true,
        loading: false,
      },
      user: {
        superUser,
        userID: superUser ? 1 : 2,
        userName: superUser ? 'admin' : 'emby_alice',
        avatar: '',
        level: 1,
        wizard: false,
        permissions: {},
      },
    },
    props: { media, ...props },
  })
  return { ...result, media }
}

function getMenuButton(container: Element) {
  const selector = window.innerWidth < 600 ? '.subscribe-card-mobile-menu' : '.absolute.top-1.right-4 .v-btn'
  const button = container.querySelector<HTMLButtonElement>(selector)
  expect(button).not.toBeNull()
  return button as HTMLButtonElement
}

async function openMenu(container: Element) {
  await fireEvent.click(getMenuButton(container))
}

async function chooseMenuItem(container: Element, label: string) {
  await openMenu(container)
  await fireEvent.click(await screen.findByText(label))
}

function getDialogCall(index = 0) {
  const [, props, events, options] = mocks.openSharedDialog.mock.calls[index] as [
    unknown,
    Record<string, unknown>,
    Record<string, (...args: unknown[]) => void>,
    Record<string, unknown>,
  ]
  return { events, options, props }
}

describe('SubscribeCard display and progress', () => {
  beforeEach(() => {
    setViewport(1024)
    observeElementsImmediately()
    mocks.confirm.mockResolvedValue(true)
    mocks.openSharedDialog.mockReturnValue({ close: vi.fn(), id: 1, updateProps: vi.fn() })
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  it('renders stable movie metadata and omits episode progress without a total', async () => {
    const { container, media } = await renderCard({ total_episode: undefined, type: '电影', year: '2025' }, {}, true)

    expect(screen.getByText(media.name)).toBeInTheDocument()
    expect(screen.getByText('2025')).toBeInTheDocument()
    // 管理员模式下卡片展示订阅用户名
    expect(screen.getByText(media.username)).toBeInTheDocument()
    const image = container.querySelector<HTMLImageElement>('img')
    expect(image).not.toBeNull()
    expect((image as HTMLImageElement).src).toContain('system/cache/image?url=')
    expect((image as HTMLImageElement).src).toContain(encodeURIComponent(media.backdrop || ''))
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    expect(screen.queryByText(/\d+ \/ \d+/)).not.toBeInTheDocument()
  })

  it.each([
    ['regular progress', 10, 4, '6 / 10', '60'],
    ['negative missing episodes', 10, -2, '10 / 10', '100'],
    ['missing episodes above the total', 10, 12, '0 / 10', null],
    ['zero total', 0, 0, null, null],
  ])('normalizes %s', async (_case, totalEpisode, lackEpisode, expectedText, expectedProgress) => {
    await renderCard({ lack_episode: lackEpisode, season: 2, total_episode: totalEpisode, type: '电视剧' })

    if (expectedText) expect(screen.getByText(expectedText)).toBeInTheDocument()
    else expect(screen.queryByText(/\d+ \/ \d+/)).not.toBeInTheDocument()

    if (expectedProgress) expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', expectedProgress)
    else expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    expect(screen.getByText(/卡片测试媒体 S02/)).toBeInTheDocument()
  })

  it.each([480, 1024])('counts skipped episodes as complete on a %s px card', async width => {
    setViewport(width)
    const { media, rerender } = await renderCard({
      type: '电视剧',
      start_episode: 12,
      total_episode: 30,
      lack_episode: 14,
    })
    expect(screen.getByText('16 / 30')).toBeInTheDocument()
    expect(screen.queryByText('第12集起')).not.toBeInTheDocument()
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '53')

    await rerender({ media: { ...media, total_episode: 16, lack_episode: 0 } })
    expect(screen.getByText('16 / 16')).toBeInTheDocument()
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100')
  })

  it.each([
    [19, 30, '11 / 30'],
    [0, 10, '10 / 10'],
  ])('counts the skipped prefix with %s missing and end %s', async (lack, total, text) => {
    await renderCard({ type: '电视剧', start_episode: 12, total_episode: total, lack_episode: lack })
    expect(screen.getByText(text)).toBeInTheDocument()
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', total === 30 ? '37' : '100')
  })

  it.each([480, 1024])('uses the single version progress on a %s px card', async width => {
    setViewport(width)
    await renderCard({
      type: '电视剧',
      start_episode: 1,
      total_episode: 30,
      completed_episode: 16,
      version_rules: [
        { id: 'main', name: '主版本', enabled: true, settings: { start_episode: 12, sites: [], filter_groups: [] } },
      ],
    })
    expect(screen.getByText('16 / 30')).toBeInTheDocument()
    expect(screen.queryByText('第12集起')).not.toBeInTheDocument()
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '53')
  })

  it('includes the skipped prefix in downloaded and washed progress', async () => {
    await renderCard({
      type: '电视剧',
      start_episode: 12,
      total_episode: 30,
      lack_episode: 14,
      best_version: 1,
      completed_episode: 13,
    })
    expect(screen.getByText('16 / 30')).toBeInTheDocument()
    const progress = screen.getByRole('progressbar')
    expect(progress).toHaveAttribute('aria-valuenow', '43')
    expect(progress.querySelector('.v-progress-linear__buffer')).toHaveStyle({ width: '53%' })
  })

  it.each([
    ['boolean flag with tv type', true, false, 3, 'tv', 30, true, false],
    ['numeric flags with negative completed episodes', 1, 1, -2, '电视剧', 0, true, true],
    ['string flags with completed episodes above the total', '1', '1', 12, '电影', 100, true, true],
    ['disabled flag', false, true, 3, '电视剧', 80, false, false],
  ])(
    'normalizes %s for wash progress and badges',
    async (
      _case,
      bestVersion,
      bestVersionFull,
      completedEpisode,
      type,
      expectedProgress,
      expectedWash,
      expectedFull,
    ) => {
      const { container } = await renderCard({
        best_version: bestVersion,
        best_version_full: bestVersionFull,
        completed_episode: completedEpisode,
        lack_episode: 2,
        total_episode: 10,
        type,
      })
      const image = container.querySelector<HTMLImageElement>('img')
      expect(image).not.toBeNull()
      await fireEvent.load(image as HTMLImageElement)

      const progress = screen.getByRole('progressbar')
      expect(progress).toHaveAttribute('aria-valuenow', String(expectedProgress))
      expect(progress.querySelector('.v-progress-linear__buffer')).toHaveStyle({ width: expectedWash ? '80%' : '0%' })
      expect(Boolean(container.querySelector('.best-version-badge'))).toBe(expectedWash)
      expect(Boolean(container.querySelector('.best-version-badge-full'))).toBe(expectedFull)
      expect(container.querySelector('.subscribe-card')).not.toHaveClass('subscribe-card-best-version-tint')
    },
  )

  it('keeps mobile wash progress compact while preserving P, S, and R metadata', async () => {
    setViewport(480)
    const { container, media, rerender } = await renderCard({
      best_version: true,
      completed_episode: 3,
      lack_episode: 2,
      season: 1,
      state: 'P',
      total_episode: 10,
      type: '电视剧',
    })
    const lastUpdateText = formatDateDifference(media.last_update)

    expect(screen.getByLabelText('待定中')).toBeInTheDocument()
    expect(screen.getByText('8 / 10')).toBeInTheDocument()
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '30')
    expect(screen.getByText(lastUpdateText)).toBeInTheDocument()
    expect(document.querySelector('.subscribe-card-mobile-menu')).toBeInTheDocument()
    expect(document.querySelector('.subscribe-card-mobile-media')).toContainElement(screen.getByText(/卡片测试媒体/))
    expect(document.querySelector('.subscribe-card-mobile-image-meta__updated')).toHaveTextContent(lastUpdateText)
    expect(document.querySelector('.subscribe-card-mobile-body')).not.toHaveTextContent('卡片测试媒体')
    expect(document.querySelector('.subscribe-card-mobile-season')).toHaveTextContent('S01')
    expect(document.querySelector('.subscribe-card-mobile-title-text')).toHaveTextContent('卡片测试媒体S01')
    expect(document.querySelector('.subscribe-card-mobile-best-version-badge')).not.toBeInTheDocument()
    expect(container.querySelector('.subscribe-card')).toHaveClass('subscribe-card-pending-tint')
    expect(container.querySelector('.subscribe-card')).not.toHaveClass('subscribe-card-best-version-tint')

    await rerender({ media: { ...media, state: 'S' } })
    expect(screen.getByLabelText('已暂停')).toBeInTheDocument()
    expect(screen.getByText(lastUpdateText)).toBeInTheDocument()
    expect(container.querySelector('.subscribe-card')).not.toHaveClass('subscribe-card-best-version-tint')

    await rerender({ media: { ...media, state: 'R' } })
    expect(screen.getByLabelText('订阅中')).toBeInTheDocument()
    expect(screen.getByText(lastUpdateText)).toBeInTheDocument()
    expect(container.querySelector('.subscribe-card')).toHaveClass('subscribe-card-best-version-tint')
  })

  it('applies mobile wash visuals to movies without episode progress', async () => {
    setViewport(480)
    const { container } = await renderCard({
      best_version: true,
      state: 'R',
      total_episode: undefined,
      type: '电影',
    })

    expect(container.querySelector('.subscribe-card')).toHaveClass('subscribe-card-best-version-tint')
    expect(container.querySelector('[data-subscribe-state-icon="mdi-shimmer"]')).toBeInTheDocument()
    expect(container.querySelector('.subscribe-card-mobile-state')).toHaveStyle({
      color: 'rgb(var(--v-theme-success))',
    })
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
  })

  it('synchronizes desktop P, S, and R state from updated media props', async () => {
    const { container, media, rerender } = await renderCard({ state: 'P' })
    const lastUpdateText = formatDateDifference(media.last_update)

    expect(screen.getByText('待定中')).toBeInTheDocument()
    expect(screen.queryByText(lastUpdateText)).not.toBeInTheDocument()

    await rerender({ media: { ...media, state: 'S' } })
    expect(screen.getByText('已暂停')).toBeInTheDocument()
    expect(container.querySelector('.subscribe-card')).toHaveClass('subscribe-card-paused')

    await rerender({ media: { ...media, state: 'R' } })
    expect(screen.getByText(lastUpdateText)).toBeInTheDocument()
    expect(screen.queryByText('已暂停')).not.toBeInTheDocument()
    expect(container.querySelector('.subscribe-card')).not.toHaveClass('subscribe-card-paused')
  })
})

describe('SubscribeCard interaction boundaries', () => {
  beforeEach(() => {
    setViewport(1024)
    observeElementsImmediately()
    mocks.confirm.mockResolvedValue(true)
    mocks.openSharedDialog.mockReturnValue({ close: vi.fn(), id: 1, updateProps: vi.fn() })
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  it('routes normal, batch, selected, and sortable card clicks without overlap', async () => {
    const { container, emitted, media, rerender } = await renderCard()
    const card = container.querySelector('.subscribe-card') as HTMLElement

    await fireEvent.click(card)
    expect(mocks.openSharedDialog).toHaveBeenCalledOnce()

    await rerender({ batchMode: true, media, selected: true })
    await fireEvent.click(card)
    expect(emitted('select')).toHaveLength(1)
    expect(container.querySelector('.subscribe-card-shell')).toHaveClass('subscribe-card-shell--selected')
    expect(mocks.openSharedDialog).toHaveBeenCalledOnce()
    expect(container.querySelector('.absolute.top-1.right-4 .v-btn')).toBeInTheDocument()

    await rerender({ batchMode: true, media, selected: true, sortable: true })
    await fireEvent.click(card)
    expect(emitted('select')).toHaveLength(1)
    expect(mocks.openSharedDialog).toHaveBeenCalledOnce()
    expect(container.querySelector('.absolute.top-1.right-4 .v-btn')).not.toBeInTheDocument()
  })

  it('routes multi-version cards through the version picker and shows the version badge', async () => {
    const versionRules = [
      { id: 'v-sakura', name: '桜都', enabled: true, settings: {} },
      { id: 'v-nest', name: 'NEST', enabled: true, settings: {} },
    ] as Subscribe['version_rules']
    const { container, media } = await renderCard({ version_rules: versionRules, version_mode: 'all' })
    const card = container.querySelector('.subscribe-card') as HTMLElement
    // 卡片在元信息带提示多版本完成度
    expect(screen.getByText('0 / 2')).toBeInTheDocument()

    // 点击卡片打开版本选择页而非直接编辑
    await fireEvent.click(card)
    await waitFor(() => expect(mocks.openSharedDialog).toHaveBeenCalledOnce())
    const picker = getDialogCall()
    expect(picker.props).toEqual({ subscribe: media })
    expect(picker.options).toEqual({ closeOn: ['close', 'select', 'add'] })

    // 选择版本后进入对应版本的编辑页
    picker.events.select('v-nest')
    await waitFor(() => expect(mocks.openSharedDialog).toHaveBeenCalledTimes(2))
    expect(getDialogCall(1).props).toEqual({ subid: media.id, versionId: 'v-nest', addVersion: false })
  })

  it('opens the edit dialog in add-version mode from the card menu', async () => {
    const { container, media } = await renderCard()

    await chooseMenuItem(container, '新增版本')

    expect(getDialogCall().props).toEqual({ subid: media.id, versionId: undefined, addVersion: true })
  })

  it('opens page-selected editing and forwards only save and remove events', async () => {
    const { emitted, media } = await renderCard({ page_open: true })

    await waitFor(() => expect(mocks.openSharedDialog).toHaveBeenCalledOnce())
    const dialog = getDialogCall()
    expect(dialog.props).toEqual({ subid: media.id, versionId: undefined, addVersion: false })
    expect(dialog.options).toEqual({ closeOn: ['close', 'save', 'remove'] })

    dialog.events.save()
    dialog.events.remove()
    expect(emitted('save')).toHaveLength(1)
    expect(emitted('remove')).toEqual([[media.id]])
  })

  it('passes exact file and share data for both TV and movie subscriptions when superuser', async () => {
    const { container, media, rerender } = await renderCard({ season: 1, total_episode: 12, type: '电视剧' })

    await chooseMenuItem(container, '分享')
    expect(getDialogCall().props).toEqual({ sub: media })
    expect(getDialogCall().options).toEqual({ closeOn: ['close'] })

    await chooseMenuItem(container, '文件统计')
    expect(getDialogCall(1).props).toEqual({ subid: media.id })
    expect(getDialogCall(1).options).toEqual({ closeOn: ['close'] })

    const movieMedia = { ...media, season: undefined, total_episode: undefined, type: '电影' }
    await rerender({ media: movieMedia })
    await chooseMenuItem(container, '分享')
    expect(getDialogCall(2).props).toEqual({ sub: movieMedia })
  })

  it.each([
    ['TMDB before all fallbacks', { bangumiid: 33, doubanid: '22', mediaid: 'custom:44', tmdbid: 11 }, 'tmdb:11'],
    ['Douban before Bangumi', { bangumiid: 33, doubanid: '22', mediaid: 'custom:44', tmdbid: 0 }, 'douban:22'],
    ['Bangumi before custom', { bangumiid: 33, doubanid: undefined, mediaid: 'custom:44', tmdbid: 0 }, 'bangumi:33'],
    [
      'AniList before legacy custom',
      { anilistid: 55, bangumiid: undefined, mediaid: 'custom:44', tmdbid: 0 },
      'anilist:55',
    ],
    ['selected primary identity', { media_id: '66', media_source: 'anilist', tmdbid: 11 }, 'anilist:66'],
    [
      'custom media ID last',
      { bangumiid: undefined, doubanid: undefined, mediaid: 'custom:44', tmdbid: 0 },
      'custom:44',
    ],
  ])('routes media details with %s', async (_case, identifiers, expectedMediaId) => {
    const { container, media } = await renderCard(identifiers)

    await chooseMenuItem(container, '媒体详情')

    expect(mocks.routerPush).toHaveBeenCalledWith({
      path: '/media',
      query: {
        mediaid: expectedMediaId,
        title: media.name,
        type: media.type,
        year: media.year,
      },
    })
  })
})

describe('SubscribeCard item operations', () => {
  beforeEach(() => {
    setViewport(1024)
    observeElementsImmediately()
    mocks.confirm.mockResolvedValue(true)
    mocks.openSharedDialog.mockReturnValue({ close: vi.fn(), id: 1, updateProps: vi.fn() })
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  it.each([
    ['success', 200, { success: true }, 'success', '卡片测试媒体 提交搜索请求成功！'],
    ['business failure', 200, { message: 'rejected', success: false }, 'error', 'rejected'],
    ['HTTP failure', 500, { message: 'server down', success: false }, 'error', 'server down'],
  ] as const)('reports search %s through the exact endpoint', async (_case, status, response, toastType, message) => {
    const requested = vi.fn()
    const { container, media } = await renderCard()
    server.use(searchSubscribeByIdHandler(media.id, response, status, requested))

    await chooseMenuItem(container, '搜索')

    await waitFor(() => expect(requested).toHaveBeenCalledOnce())
    const toast = toastType === 'success' ? mocks.toastSuccess : mocks.toastError
    await waitFor(() => expect(toast).toHaveBeenCalledWith(message))
  })

  it('pauses and enables only after confirmed successful status responses', async () => {
    const requested: URL[] = []
    const { container, emitted, media } = await renderCard({ state: 'R' })
    server.use(
      updateSubscribeStatusHandler(media.id, { success: true }, 200, url => {
        requested.push(url)
      }),
    )

    await chooseMenuItem(container, '暂停')
    await waitFor(() => expect(requested).toHaveLength(1))
    expect(requested[0].searchParams.get('state')).toBe('S')
    expect(container.querySelector('.subscribe-card')).toHaveClass('subscribe-card-paused')
    expect(mocks.toastSuccess).toHaveBeenCalledWith(`${media.name} 已暂停！`)

    await chooseMenuItem(container, '启用')
    await waitFor(() => expect(requested).toHaveLength(2))
    expect(requested[1].searchParams.get('state')).toBe('R')
    expect(container.querySelector('.subscribe-card')).not.toHaveClass('subscribe-card-paused')
    expect(mocks.toastSuccess).toHaveBeenCalledWith(`${media.name} 已启用！`)
    expect(emitted('save')).toHaveLength(2)
  })

  it.each([
    ['confirmation cancellation', false, 200, { success: true }, null],
    ['business failure', true, 200, { message: 'rejected', success: false }, '暂停失败：rejected'],
    ['HTTP failure', true, 500, { message: 'server down', success: false }, 'server down'],
  ] as const)('keeps status unchanged after %s', async (_case, confirmed, status, response, expectedError) => {
    const requested = vi.fn()
    mocks.confirm.mockResolvedValue(confirmed)
    const { container, emitted, media } = await renderCard({ state: 'R' })
    server.use(updateSubscribeStatusHandler(media.id, response, status, requested))

    await chooseMenuItem(container, '暂停')
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledOnce())

    if (confirmed) await waitFor(() => expect(requested).toHaveBeenCalledOnce())
    else expect(requested).not.toHaveBeenCalled()
    if (expectedError) await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(expectedError))
    else expect(mocks.toastError).not.toHaveBeenCalled()
    expect(container.querySelector('.subscribe-card')).not.toHaveClass('subscribe-card-paused')
    expect(emitted('save') ?? []).toHaveLength(0)
  })

  it.each([
    ['success', true, 200, { success: true }, 'success', '订阅进度已清空'],
    ['confirmation cancellation', false, 200, { success: true }, null, null],
    ['business failure', true, 200, { message: 'rejected', success: false }, 'error', 'rejected'],
    ['HTTP failure', true, 500, { message: 'server down', success: false }, 'error', 'server down'],
  ] as const)(
    'handles clear-progress %s without speculative state',
    async (_case, confirmed, status, response, toastType, message) => {
      const requested = vi.fn()
      mocks.confirm.mockResolvedValue(confirmed)
      const { container, emitted, media } = await renderCard({ state: 'S' })
      server.use(subscribeRecoveryActionHandler(media.id, 'clear-progress', response, status, requested))

      await chooseMenuItem(container, '清空订阅进度')
      await waitFor(() =>
        expect(mocks.confirm).toHaveBeenCalledWith({
          title: '清空订阅进度',
          content: '将清空已下载记录、版本进度和完成状态；未入库内容可能再次下载。是否继续？',
        }),
      )

      if (confirmed) await waitFor(() => expect(requested).toHaveBeenCalledOnce())
      else expect(requested).not.toHaveBeenCalled()
      if (toastType && message) {
        const toast = toastType === 'success' ? mocks.toastSuccess : mocks.toastError
        await waitFor(() => expect(toast).toHaveBeenCalledWith(message))
      } else {
        expect(mocks.toastSuccess).not.toHaveBeenCalled()
        expect(mocks.toastError).not.toHaveBeenCalled()
      }

      if (_case === 'success') {
        expect(container.querySelector('.subscribe-card')).not.toHaveClass('subscribe-card-paused')
        expect(emitted('save')).toHaveLength(1)
      } else {
        expect(container.querySelector('.subscribe-card')).toHaveClass('subscribe-card-paused')
        expect(emitted('save') ?? []).toHaveLength(0)
      }
    },
  )

  it.each([
    ['重新计算进度', 'recompute-progress', '进度已重新计算'],
    ['强制重新搜索一次', 'force-search', '已提交强制搜索'],
  ] as const)('submits %s through its dedicated endpoint', async (label, action, successMessage) => {
    const requested = vi.fn()
    mocks.confirm.mockResolvedValue(true)
    const { container, emitted, media } = await renderCard({ state: 'S' })
    server.use(subscribeRecoveryActionHandler(media.id, action, { success: true }, 200, requested))

    await chooseMenuItem(container, label)

    await waitFor(() => expect(requested).toHaveBeenCalledOnce())
    expect(mocks.toastSuccess).toHaveBeenCalledWith(successMessage)
    expect(container.querySelector('.subscribe-card')).toHaveClass('subscribe-card-paused')
    expect(emitted('save')).toHaveLength(1)
  })

  it.each([
    ['success', true, 200, { success: true }, true, null],
    ['confirmation cancellation', false, 200, { success: true }, false, null],
    ['business failure', true, 200, { message: '权限不足', success: false }, false, '取消订阅失败：权限不足！'],
    ['HTTP failure', true, 500, { message: 'server down', success: false }, false, 'server down'],
  ] as const)(
    'handles unsubscribe %s with confirmation and business-failure feedback and zero DOM prop pollution',
    async (_case, confirmed, status, response, removed, error) => {
      const requested = vi.fn()
      mocks.confirm.mockResolvedValueOnce(confirmed)
      const { container, emitted, media } = await renderCard({ total_episode: 12, type: '电视剧' })
      expect(container.querySelector('[media]')).toBeNull()
      server.use(deleteSubscribeByIdHandler(media.id, response, status, requested))

      await chooseMenuItem(container, '取消订阅')
      await waitFor(() => expect(mocks.confirm).toHaveBeenCalledOnce())

      if (confirmed) await waitFor(() => expect(requested).toHaveBeenCalledOnce())
      else expect(requested).not.toHaveBeenCalled()
      expect(emitted('remove') ?? []).toEqual(removed ? [[media.id]] : [])
      if (error) await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(error))
      else expect(mocks.toastError).not.toHaveBeenCalled()
    },
  )

  it('hides subscriber badge and admin actions for non-superuser and navigates to media detail on click', async () => {
    const { container, media } = await renderCard(
      { username: 'emby_alice', tmdbid: 157336, type: '电影', year: '2014' },
      {},
      false,
      false,
    )

    expect(screen.queryByText('emby_alice')).not.toBeInTheDocument()

    await fireEvent.click(container.querySelector('.subscribe-card') as Element)
    expect(mocks.openSharedDialog).not.toHaveBeenCalled()
    expect(mocks.routerPush).toHaveBeenCalledWith({
      path: '/media',
      query: {
        mediaid: 'tmdb:157336',
        title: media.name,
        year: '2014',
        type: '电影',
      },
    })

    await openMenu(container)
    expect(await screen.findByText('暂停')).toBeInTheDocument()
    expect(screen.getByText('媒体详情')).toBeInTheDocument()
    expect(screen.getByText('取消订阅')).toBeInTheDocument()
    expect(screen.queryByText('编辑')).not.toBeInTheDocument()
    expect(screen.queryByText('重新计算进度')).not.toBeInTheDocument()
  })

  it('counts only enabled versions, falls back to latest enabled version decision_summary, defaults missing state to R, and opens versions dialog for multi-version page_open', async () => {
    const versionRules = [
      { id: 'v-1', name: '启用A', enabled: true, settings: {} },
      { id: 'v-2', name: '启用B', enabled: true, settings: {} },
      { id: 'v-3', name: '停用C', enabled: false, settings: {} },
    ] as Subscribe['version_rules']

    const { container, media } = await renderCard({
      decision_summary: undefined,
      page_open: true,
      state: undefined as unknown as string,
      version_mode: 'all',
      version_progress: {
        'v-1': {
          completed: true,
          decision_summary: {
            downloaded: 1,
            matched: 2,
            reason: '旧摘要',
            result: 'downloaded',
            searched: 5,
            target: 'S01E01',
            updated_at: '2026-07-16 10:00:00',
          },
          episode_priority: {},
        },
        'v-2': {
          completed: false,
          decision_summary: {
            downloaded: 0,
            matched: 1,
            reason: '等待洗版',
            result: 'skipped',
            searched: 8,
            target: 'S01E02',
            updated_at: '2026-07-16 12:00:00',
          },
          episode_priority: {},
        },
        'v-3': {
          completed: true,
          decision_summary: {
            downloaded: 1,
            matched: 1,
            reason: '已停用更新',
            result: 'downloaded',
            searched: 1,
            target: 'S01E03',
            updated_at: '2026-07-16 23:00:00',
          },
          episode_priority: {},
        },
      },
      version_rules: versionRules,
    })

    // 仅统计 2 个启用版本（1 / 2），不计入已停用的 v-3
    expect(screen.getByText('1 / 2')).toBeInTheDocument()
    // state 缺省兜底运行态 R，不误标为待定中 P
    expect(screen.queryByText('待定中')).not.toBeInTheDocument()
    expect(container.querySelector('.subscribe-card')).not.toHaveClass('subscribe-card-pending-tint')
    // 多版本卡片 page_open 打开版本选择弹窗而非直接编辑
    await waitFor(() => expect(mocks.openSharedDialog).toHaveBeenCalledOnce())
    expect(getDialogCall().props).toEqual({ subscribe: media })

    // 顶层 decision_summary 为空时从启用版本取最新 updated_at（v-2 而非已停用的 v-3）
    const decisionTrigger = container.querySelector('[data-testid="subscribe-card-decision-trigger"]') as HTMLElement
    expect(decisionTrigger).not.toBeNull()
    await fireEvent.mouseEnter(decisionTrigger)
    expect(await screen.findByText('S01E02 · 搜索 8 · 匹配 1 · 下载 0 · 等待洗版')).toBeInTheDocument()
  })

  it('prevents duplicate concurrent search requests while a search is in flight', async () => {
    let release!: () => void
    const pending = new Promise<void>(resolve => {
      release = resolve
    })
    const requested = vi.fn(() => pending)
    const { container, media } = await renderCard()
    server.use(searchSubscribeByIdHandler(media.id, { success: true }, 200, requested))

    await chooseMenuItem(container, '搜索')
    await waitFor(() => expect(requested).toHaveBeenCalledOnce())
    await chooseMenuItem(container, '搜索')
    expect(requested).toHaveBeenCalledOnce()

    release()
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledOnce())
  })

  it('renders safely with corrupt version_rules, NaN/Infinity/negative episode counts, season=NaN, and hides 0 / 0 badge when all versions disabled', async () => {
    // 1. 脏 version_rules: [null, null] 与 NaN completed_episode 不崩溃、不产出 aria-valuenow="NaN" 或 SNaN
    const dirtyView = await renderCard({
      best_version: 1,
      completed_episode: Number.NaN,
      lack_episode: 2,
      season: Number.NaN,
      total_episode: 12,
      type: '电视剧',
      version_rules: [null, null] as unknown as Subscribe['version_rules'],
    })
    expect(dirtyView.container.textContent).not.toContain('SNaN')
    expect(dirtyView.container.textContent).not.toContain('NaN')
    const washProgress = screen.getByRole('progressbar')
    expect(washProgress).toHaveAttribute('aria-valuenow', '0')
    dirtyView.unmount()

    // 2. 负数 total_episode (-5) 与 Infinity 不渲染 0 / -5 或 Infinity / Infinity
    for (const badTotal of [-5, Number.POSITIVE_INFINITY]) {
      const badView = await renderCard({
        total_episode: badTotal,
        lack_episode: 0,
        type: '电视剧',
        version_rules: '{}' as unknown as Subscribe['version_rules'],
      })
      expect(badView.container.textContent).not.toContain('-5')
      expect(badView.container.textContent).not.toContain('Infinity')
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
      badView.unmount()
    }

    // 3. 全停用多版本（桌面端 + 移动端）不显示无意义的 0 / 0 徽标
    const allDisabledRules = [
      { id: 'v1', name: '版本一', enabled: false, settings: {} },
      { id: 'v2', name: '版本二', enabled: false, settings: {} },
    ] as Subscribe['version_rules']

    setViewport(1024)
    const desktopDisabled = await renderCard({
      version_rules: allDisabledRules,
      version_mode: 'all',
    })
    expect(screen.queryByText('0 / 0')).not.toBeInTheDocument()
    desktopDisabled.unmount()

    setViewport(480)
    const mobileDisabled = await renderCard({
      version_rules: allDisabledRules,
      version_mode: 'all',
    })
    expect(mobileDisabled.container.querySelector('.subscribe-card-mobile-versions')).toBeNull()
    mobileDisabled.unmount()
  })

  it('keeps desktop card stretched to full height and reserves poster slot before backdrop loads or errors', async () => {
    setViewport(1024)
    const { container } = await renderCard({
      backdrop: 'https://images.example.com/broken-backdrop.jpg',
      poster: 'https://images.example.com/poster.jpg',
    })

    // 根节点拉满行高，避免拖拽排序模式下同行卡片高度参差
    expect(container.firstElementChild).toHaveClass('h-full')
    // 背景图尚未加载完成时小海报已固定占位，防止标题左缩右跳
    expect(container.querySelector('.subscribe-card-poster')).not.toBeNull()

    // 背景图加载失败后小海报依然稳定保留
    const backdropImg = container.querySelector<HTMLImageElement>('.v-card__image img')
    expect(backdropImg).not.toBeNull()
    await fireEvent.error(backdropImg as HTMLImageElement)
    expect(container.querySelector('.subscribe-card-poster')).not.toBeNull()
  })

  it('renders desktop best-version badge without poster/backdrop and handles mobile image error cleanly', async () => {
    setViewport(1024)
    const desktopView = await renderCard({
      backdrop: '',
      best_version: 1,
      best_version_full: 1,
      poster: '',
      type: '电视剧',
    })
    // 无海报且无背景图时桌面端依然立即展示洗版徽标，不依赖 imageLoaded
    expect(desktopView.container.querySelector('.best-version-badge')).not.toBeNull()
    expect(desktopView.container.querySelector('.best-version-badge-full')).not.toBeNull()
    desktopView.unmount()

    // 移动端背景图加载失败时触发 @error 处理且不崩溃
    setViewport(480)
    const mobileView = await renderCard({
      backdrop: 'https://images.example.com/broken.jpg',
      best_version: 1,
      poster: '',
      type: '电视剧',
    })
    const mobileImg = mobileView.container.querySelector<HTMLImageElement>('.subscribe-card-mobile-media img')
    expect(mobileImg).not.toBeNull()
    await fireEvent.error(mobileImg as HTMLImageElement)
    expect(mobileView.container.querySelector('[data-subscribe-state-icon="mdi-shimmer"]')).not.toBeNull()
  })

  it('keeps progress and decision-summary tooltip activators as non-nested sibling nodes on desktop cards', async () => {
    setViewport(1024)
    const { container } = await renderCard({
      decision_summary: {
        downloaded: 1,
        matched: 2,
        reason: '等待洗版',
        result: 'skipped',
        searched: 6,
        target: 'S01E09',
        updated_at: '2026-07-18 12:00:00',
      },
      lack_episode: 4,
      total_episode: 12,
      type: '电视剧',
    })

    const progressTrigger = container.querySelector('[data-testid="subscribe-card-progress-trigger"]') as HTMLElement
    const decisionTrigger = container.querySelector('[data-testid="subscribe-card-decision-trigger"]') as HTMLElement
    expect(progressTrigger).not.toBeNull()
    expect(decisionTrigger).not.toBeNull()
    expect(progressTrigger.contains(decisionTrigger)).toBe(false)
    expect(decisionTrigger.contains(progressTrigger)).toBe(false)

    await fireEvent.mouseEnter(progressTrigger)
    expect(await screen.findByText('已下载 8 · 共 12 集')).toBeInTheDocument()
    await fireEvent.mouseLeave(progressTrigger)

    await fireEvent.mouseEnter(decisionTrigger)
    expect(await screen.findByText('S01E09 · 搜索 6 · 匹配 2 · 下载 1 · 等待洗版')).toBeInTheDocument()
  })
})
