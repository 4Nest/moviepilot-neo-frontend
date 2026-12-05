import type { SubscribeShare } from '@/api/types'
import ForkSubscribeDialog from '@/components/dialog/ForkSubscribeDialog.vue'
import { useSubscribeRefresh } from '@/composables/useSubscribeRefresh'
import { screen, waitFor, within } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { createSubscribeShare } from '@tests/support/factories/subscribe'
import {
  deleteSubscribeShareHandler,
  followSubscriberHandler,
  followSubscribersSettingHandler,
  forkSubscribeHandler,
  unfollowSubscriberHandler,
} from '@tests/support/msw/handlers/subscribe'
import { server } from '@tests/support/msw/server'
import { renderWithProviders } from '@tests/support/render'
import { flushPromises } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  routerPush: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
  toastSuccess: vi.fn(),
}))

vi.mock('@/composables/useConfirm', () => ({
  useConfirm: () => mocks.confirm,
}))

vi.mock('@/router', () => ({
  default: {
    push: (...args: unknown[]) => mocks.routerPush(...args),
  },
}))

vi.mock('@/api/nprogress', () => ({
  doneNProgress: vi.fn(),
  startNProgress: vi.fn(),
}))

vi.mock('vue-toastification', () => ({
  useToast: () => ({ error: mocks.toastError, info: mocks.toastInfo, success: mocks.toastSuccess }),
}))

const DialogCloseButtonStub = defineComponent({
  name: 'VDialogCloseBtn',
  emits: ['click'],
  setup(_props, { emit }) {
    return () => h('button', { type: 'button', onClick: () => emit('click') }, '关闭')
  },
})

const PosterStub = defineComponent({
  name: 'VImg',
  props: { src: { type: String, default: '' } },
  setup(props) {
    return () => h('img', { src: props.src })
  },
})

function createDeferred() {
  let resolve!: () => void
  const promise = new Promise<void>(done => {
    resolve = done
  })
  return { promise, resolve }
}

async function renderDialog(
  media: SubscribeShare = createSubscribeShare(),
  settings: Record<string, unknown> = {},
  superUser = true,
) {
  const events = {
    close: vi.fn(),
    delete: vi.fn(),
    fork: vi.fn(),
  }
  const result = await renderWithProviders(ForkSubscribeDialog, {
    global: {
      components: {
        VDialogCloseBtn: DialogCloseButtonStub,
      },
      stubs: {
        VImg: PosterStub,
      },
    },
    initialState: {
      globalSettings: {
        data: {
          GLOBAL_IMAGE_CACHE: false,
          SUBSCRIBE_SHARE_MANAGE: false,
          USER_UNIQUE_ID: 'current-user',
          ...settings,
        },
      },
      user: {
        superUser,
      },
    },
    props: {
      media,
      modelValue: true,
      onClose: events.close,
      onDelete: events.delete,
      onFork: events.fork,
    },
  })
  await flushPromises()
  await flushPromises()

  return { ...result, events, media }
}

describe('ForkSubscribeDialog follow behavior', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  it('loads the followed users and shows the current action', async () => {
    const media = createSubscribeShare({ share_uid: 'followed-user' })
    const requested = vi.fn()
    server.use(followSubscribersSettingHandler(['followed-user'], 200, requested))

    await renderDialog(media)

    expect(await screen.findByRole('button', { name: '取消关注' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '关注' })).not.toBeInTheDocument()
    expect(requested).toHaveBeenCalledOnce()
  })

  it('renders recognition words in a collapsible panel', async () => {
    server.use(followSubscribersSettingHandler([]))
    const { media } = await renderDialog(
      createSubscribeShare({
        custom_words: '#九门2026\n【ADWeb】\n^The.Mystic.Nine => 九门.The.Mystic.Nine',
      }),
    )

    const toggle = screen.getByRole('button', { name: /识别词/ })
    expect(toggle).toBeInTheDocument()

    // 默认折叠
    const content = document.querySelector('.share-words__content')
    expect(content).not.toBeVisible()

    // 展开后显示识别词
    await userEvent.click(toggle)
    expect(content).toBeVisible()
    expect(content).toHaveTextContent(media.custom_words!.replaceAll('\n', ' '))
  })

  it('展示分享的过滤参数，正则表达式和联合字幕组连接符保持原样', async () => {
    const include = '^三明治摆烂组&LoliHouse.*\\b1080p\\b\n(?i)HEVC|H265'
    const exclude = '先行|合集|<script>alert(1)</script>'
    server.use(followSubscribersSettingHandler([]))
    const { media } = await renderDialog(
      createSubscribeShare({
        keyword: 'Tensei Shitara Ken Deshita',
        include,
        exclude,
        quality: 'WEB-DL|WebRip',
        resolution: '1080p',
        effect: 'HDR|DV',
      }),
    )
    const parameters = within(screen.getByLabelText('订阅参数'))

    for (const [label, value] of [
      ['关键词', media.keyword],
      ['包含', include],
      ['排除', exclude],
      ['质量', 'WEB-DL|WebRip'],
      ['分辨率', '1080p'],
      ['特效', 'HDR|DV'],
    ]) {
      const row = parameters.getByText(label!).closest('div')!
      expect(row.querySelector('dd')?.textContent).toBe(value)
    }
    expect(parameters.getByText('排除').closest('div')!.querySelector('script')).toBeNull()
    expect(media.include).toBe(include)
    expect(media.exclude).toBe(exclude)
  })

  it.each([{}, { keyword: '', include: '  ', exclude: '\n', quality: '', resolution: '\t', effect: '' }])(
    '缺失或空白参数不展示空区域，兼容旧分享记录 %j',
    async overrides => {
      server.use(followSubscribersSettingHandler([]))
      await renderDialog(createSubscribeShare(overrides))

      expect(screen.queryByLabelText('订阅参数')).not.toBeInTheDocument()
    },
  )

  it('只展示已设置的参数，切换分享记录后立即更新', async () => {
    server.use(followSubscribersSettingHandler([]))
    const { rerender } = await renderDialog(createSubscribeShare({ include: 'LoliHouse', exclude: ' ' }))

    expect(screen.getByText('包含')).toBeInTheDocument()
    expect(screen.queryByText('排除')).not.toBeInTheDocument()
    expect(screen.queryByText('质量')).not.toBeInTheDocument()

    await rerender({ media: createSubscribeShare({ exclude: '先行', resolution: '2160p' }) })

    expect(screen.queryByText('包含')).not.toBeInTheDocument()
    expect(screen.queryByText('LoliHouse')).not.toBeInTheDocument()
    expect(screen.getByText('先行')).toBeInTheDocument()
    expect(screen.getByText('2160p')).toBeInTheDocument()
  })

  it('follows a share user and refreshes the action from the server setting', async () => {
    const media = createSubscribeShare({ share_uid: 'new-follow-user' })
    const users: string[] = []
    const writeRequest = vi.fn((url: URL) => {
      users.push(url.searchParams.get('share_uid') || '')
    })
    server.use(followSubscribersSettingHandler(users), followSubscriberHandler({ success: true }, 200, writeRequest))
    const user = userEvent.setup()
    await renderDialog(media)

    await user.click(await screen.findByRole('button', { name: '关注' }))

    expect(await screen.findByRole('button', { name: '取消关注' })).toBeInTheDocument()
    expect(writeRequest).toHaveBeenCalledOnce()
    expect(writeRequest.mock.calls[0][0].pathname).toBe('/api/v1/subscribe/follow')
    expect(writeRequest.mock.calls[0][0].searchParams.get('share_uid')).toBe('new-follow-user')
  })

  it('unfollows a share user and refreshes the action from the server setting', async () => {
    const media = createSubscribeShare({ share_uid: 'old-follow-user' })
    const users = ['old-follow-user']
    const writeRequest = vi.fn((url: URL) => {
      users.splice(users.indexOf(url.searchParams.get('share_uid') || ''), 1)
    })
    server.use(followSubscribersSettingHandler(users), unfollowSubscriberHandler({ success: true }, 200, writeRequest))
    const user = userEvent.setup()
    await renderDialog(media)

    await user.click(await screen.findByRole('button', { name: '取消关注' }))

    expect(await screen.findByRole('button', { name: '关注' })).toBeInTheDocument()
    expect(writeRequest).toHaveBeenCalledOnce()
    expect(writeRequest.mock.calls[0][0].pathname).toBe('/api/v1/subscribe/follow')
    expect(writeRequest.mock.calls[0][0].searchParams.get('share_uid')).toBe('old-follow-user')
  })

  it('does not show follow actions when the share has no UID', async () => {
    const media = createSubscribeShare({ share_uid: undefined })
    server.use(followSubscribersSettingHandler([]))

    await renderDialog(media)
    await waitFor(() => expect(screen.getByRole('button', { name: '订阅' })).toBeInTheDocument())

    expect(screen.queryByRole('button', { name: '关注' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '取消关注' })).not.toBeInTheDocument()
  })

  it('shows visible feedback when the followed-user list request fails', async () => {
    server.use(followSubscribersSettingHandler([], 500))

    await renderDialog(createSubscribeShare())

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('请求失败，请稍后重试'))
  })

  it('keeps the follow action and shows feedback when the follow request fails', async () => {
    const media = createSubscribeShare({ share_uid: 'failed-follow-user' })
    server.use(followSubscribersSettingHandler([]), followSubscriberHandler({ success: true }, 500))
    const user = userEvent.setup()
    await renderDialog(media)

    await user.click(await screen.findByRole('button', { name: '关注' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('请求失败，请稍后重试'))
    expect(screen.getByRole('button', { name: '关注' })).toBeInTheDocument()
  })

  it('keeps the unfollow action and shows feedback when the unfollow request fails', async () => {
    const media = createSubscribeShare({ share_uid: 'failed-unfollow-user' })
    server.use(
      followSubscribersSettingHandler(['failed-unfollow-user']),
      unfollowSubscriberHandler({ success: true }, 500),
    )
    const user = userEvent.setup()
    await renderDialog(media)

    await user.click(await screen.findByRole('button', { name: '取消关注' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('请求失败，请稍后重试'))
    expect(screen.getByRole('button', { name: '取消关注' })).toBeInTheDocument()
  })
})

describe('ForkSubscribeDialog fork, delete, and navigation behavior', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.confirm.mockResolvedValue(true)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  it('keeps the fork button pending and emits the created subscription ID on success', async () => {
    const media = createSubscribeShare({
      id: 6101,
      share_title: '待复用分享',
      include: '三明治摆烂组&LoliHouse',
      exclude: '先行|合集',
      quality: 'WebRip',
      resolution: '1080p',
      effect: 'HDR',
    })
    const deferred = createDeferred()
    const forkPayload = vi.fn(() => deferred.promise)
    server.use(
      followSubscribersSettingHandler([]),
      forkSubscribeHandler({ data: { id: 7101 }, success: true }, 200, forkPayload),
    )
    const user = userEvent.setup()
    const { events } = await renderDialog(media)
    const forkButton = screen.getByRole('button', { name: '订阅' })

    await user.click(forkButton)
    await waitFor(() => expect(forkPayload).toHaveBeenCalledOnce())
    expect(forkButton).toBeDisabled()
    expect(events.fork).not.toHaveBeenCalled()

    deferred.resolve()
    await waitFor(() => expect(events.fork).toHaveBeenCalledWith(7101))
    expect(forkPayload).toHaveBeenCalledWith(media)
    expect(mocks.toastSuccess).toHaveBeenCalledWith('添加待复用分享成功！')
  })

  it('reports a fork business failure and does not emit', async () => {
    server.use(followSubscribersSettingHandler([]), forkSubscribeHandler({ message: '订阅已存在', success: false }))
    const user = userEvent.setup()
    const { events } = await renderDialog(createSubscribeShare({ share_title: '冲突分享' }))

    await user.click(screen.getByRole('button', { name: '订阅' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('添加冲突分享失败：订阅已存在！'))
    expect(events.fork).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: '订阅' })).not.toBeDisabled()
  })

  it('reports an HTTP fork failure, restores the action, and does not emit', async () => {
    server.use(followSubscribersSettingHandler([]), forkSubscribeHandler({ success: true }, 500))
    const user = userEvent.setup()
    const { events } = await renderDialog(createSubscribeShare())

    await user.click(screen.getByRole('button', { name: '订阅' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(expect.stringContaining('请求失败')))
    expect(events.fork).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: '订阅' })).not.toBeDisabled()
  })

  it.each([
    ['the owner superuser', 'owned-share', false, true, true],
    ['a share manager superuser', 'other-user', true, true, true],
    ['another ordinary superuser', 'other-user', false, true, false],
    ['a non-superuser even when share_uid matches', 'owned-share', true, false, false],
  ])('shows delete permission for %s', async (_case, shareUid, canManage, superUser, visible) => {
    server.use(followSubscribersSettingHandler([]))

    await renderDialog(
      createSubscribeShare({ share_uid: shareUid }),
      {
        SUBSCRIBE_SHARE_MANAGE: canManage,
        USER_UNIQUE_ID: 'owned-share',
      },
      superUser,
    )
    await waitFor(() => expect(screen.getByRole('button', { name: '订阅' })).toBeInTheDocument())

    if (visible) expect(screen.getByRole('button', { name: '取消分享' })).toBeInTheDocument()
    else expect(screen.queryByRole('button', { name: '取消分享' })).not.toBeInTheDocument()
  })

  it('requires confirmation and sends the target record share_uid when deleting', async () => {
    const media = createSubscribeShare({ id: 6201, share_uid: 'author-uid-99' })
    const deferred = createDeferred()
    const deleteRequest = vi.fn((_url: URL) => deferred.promise)
    server.use(
      followSubscribersSettingHandler([]),
      deleteSubscribeShareHandler(6201, { success: true }, 200, deleteRequest),
    )
    const user = userEvent.setup()
    const { events } = await renderDialog(media, {
      SUBSCRIBE_SHARE_MANAGE: true,
      USER_UNIQUE_ID: 'admin-local-uid',
    })
    const deleteButton = screen.getByRole('button', { name: '取消分享' })

    // 取消二次确认时不发送删除请求
    mocks.confirm.mockResolvedValueOnce(false)
    await user.click(deleteButton)
    expect(mocks.confirm).toHaveBeenCalledOnce()
    expect(deleteRequest).not.toHaveBeenCalled()

    // 确认后携带被删记录自身的 share_uid 发起删除
    mocks.confirm.mockResolvedValueOnce(true)
    await user.click(deleteButton)
    await waitFor(() => expect(deleteRequest).toHaveBeenCalledOnce())
    expect(deleteButton).toBeDisabled()
    expect(deleteRequest.mock.calls[0][0].pathname).toBe('/api/v1/subscribe/share/6201')
    expect(deleteRequest.mock.calls[0][0].searchParams.get('share_uid')).toBe('author-uid-99')

    deferred.resolve()
    await waitFor(() => expect(events.delete).toHaveBeenCalledOnce())
    expect(events.delete).toHaveBeenCalledWith()
    expect(mocks.toastSuccess).toHaveBeenCalledWith('已取消分享！')
  })

  it('reports a delete business failure and does not emit', async () => {
    const media = createSubscribeShare({ id: 6202, share_uid: 'owned-share' })
    server.use(
      followSubscribersSettingHandler([]),
      deleteSubscribeShareHandler(6202, { message: '没有删除权限', success: false }),
    )
    const user = userEvent.setup()
    const { events } = await renderDialog(media, { USER_UNIQUE_ID: 'owned-share' })

    await user.click(screen.getByRole('button', { name: '取消分享' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('取消分享失败：没有删除权限！'))
    expect(events.delete).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: '取消分享' })).not.toBeDisabled()
  })

  it('reports an HTTP delete failure, restores the action, and does not emit', async () => {
    const media = createSubscribeShare({ id: 6203, share_uid: 'owned-share' })
    server.use(followSubscribersSettingHandler([]), deleteSubscribeShareHandler(6203, { success: true }, 500))
    const user = userEvent.setup()
    const { events } = await renderDialog(media, { USER_UNIQUE_ID: 'owned-share' })

    await user.click(screen.getByRole('button', { name: '取消分享' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(expect.stringContaining('请求失败')))
    expect(events.delete).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: '取消分享' })).not.toBeDisabled()
  })

  it('emits close from the dialog close control', async () => {
    server.use(followSubscribersSettingHandler([]))
    const user = userEvent.setup()
    const { events } = await renderDialog(createSubscribeShare())

    await user.click(screen.getByRole('button', { name: '关闭' }))

    expect(events.close).toHaveBeenCalledOnce()
  })

  it('navigates to /media and closes dialog when clicking the hero poster', async () => {
    server.use(followSubscribersSettingHandler([]))
    const user = userEvent.setup()
    const { events, media } = await renderDialog(
      createSubscribeShare({ name: '黑客帝国', tmdbid: 6301, type: '电影', year: '1999' }),
    )

    const posterBtn = screen.getByRole('button', { name: '媒体详情' })
    await user.click(posterBtn)

    expect(events.close).toHaveBeenCalledOnce()
    expect(mocks.routerPush).toHaveBeenCalledWith({
      path: '/media',
      query: {
        mediaid: 'tmdb:6301',
        title: media.name,
        type: '电影',
        year: '1999',
      },
    })
  })

  it('encodes special share_uid on follow, falls back empty share_title, guards missing result.data.id, and notifies subscribe refresh', async () => {
    const specialUid = 'user+a&b=1#x'
    const rawUrls: string[] = []
    const revision = useSubscribeRefresh()
    const initialRevision = revision.value
    server.use(
      followSubscribersSettingHandler([]),
      followSubscriberHandler({ success: true }, 200, url => {
        rawUrls.push(url.href)
      }),
      forkSubscribeHandler({ data: {}, success: true }),
    )
    const user = userEvent.setup()
    const { events } = await renderDialog(
      createSubscribeShare({
        name: '空标题回退剧',
        share_title: '',
        share_uid: specialUid,
      }),
    )

    // share_title 为空时标题回退到 name，不展示 undefined
    expect(screen.getByRole('heading', { name: '空标题回退剧' })).toBeInTheDocument()

    // follow 携带特殊字符 share_uid 经 encodeURIComponent 编码
    await user.click(await screen.findByRole('button', { name: '关注' }))
    await waitFor(() => expect(rawUrls).toHaveLength(1))
    expect(rawUrls[0]).toContain(`share_uid=${encodeURIComponent(specialUid)}`)

    // fork 成功但 data.id 缺失时：触发订阅刷新通知、不带 undefined emit fork，而是安全关闭弹窗
    await user.click(screen.getByRole('button', { name: '订阅' }))
    await waitFor(() => expect(events.close).toHaveBeenCalledOnce())
    expect(events.fork).not.toHaveBeenCalled()
    expect(mocks.toastSuccess).toHaveBeenCalledWith('添加空标题回退剧成功！')
    expect(revision.value).toBe(initialRevision + 1)
  })

  it('展示媒体评分与集数事实，避免标题重复季号，并支持一键复制参数与识别词', async () => {
    server.use(followSubscribersSettingHandler([]))
    const user = userEvent.setup()
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined)

    await renderDialog(
      createSubscribeShare({
        share_title: '不为人知的故事 S01',
        type: '电视剧',
        year: '2026',
        season: 1,
        total_episode: 21,
        vote: 8.8,
        include: '^(?=.*HQ)(?=.*ADWeb).*$',
        custom_words: '#注释\nA => B\n\n',
      }),
    )

    expect(screen.getByText('8.8')).toBeInTheDocument()
    expect(screen.getByText('共 21 集')).toBeInTheDocument()
    // 标题已含 S01，事实条不再重复展示 S01
    expect(document.querySelector('.share-hero__facts')?.textContent).not.toContain('S01')
    // 识别词有效行数过滤空行（2 条而非 4 条）
    expect(document.querySelector('.share-words__count')?.textContent?.trim()).toBe('2 条')

    await user.click(screen.getByRole('button', { name: '复制包含' }))
    expect(writeText).toHaveBeenCalledWith('^(?=.*HQ)(?=.*ADWeb).*$')

    await user.click(screen.getByRole('button', { name: '复制词表' }))
    expect(writeText).toHaveBeenCalledWith('#注释\nA => B\n\n')
  })

  it('覆盖电影/隐式剧集季号展示、无海报兜底、待审订阅提示与取消删除确认', async () => {
    server.use(
      followSubscribersSettingHandler([]),
      forkSubscribeHandler({ data: { pending_approval: true }, message: '已进入审核队列', success: true }),
    )
    const user = userEvent.setup()
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new Error('denied'))

    // 1. 无海报 + 无 type 但有 season + 标题不含 S02 + 待审响应 + 取消删除确认
    mocks.confirm.mockResolvedValueOnce(false)
    const { events, unmount } = await renderDialog(
      createSubscribeShare({
        id: 7001,
        share_title: '迷宫饭',
        name: '',
        type: '',
        season: 2,
        poster: '',
        backdrop: '',
        vote: 0,
        date: '2026-12-04 10:00:00',
        include: '1080p',
        share_uid: 'owner-uid',
        tmdbid: undefined,
      }),
      { USER_UNIQUE_ID: 'owner-uid' },
      true,
    )

    expect(document.querySelector('.share-hero__poster-fallback')).toBeInTheDocument()
    expect(document.querySelector('.share-hero__type-badge')?.textContent?.trim()).toBe('电视剧')
    expect(document.querySelector('.share-hero__facts')?.textContent).toContain('S02')

    // 复制失败时安全捕获不崩溃
    await user.click(screen.getByRole('button', { name: '复制包含' }))
    expect(writeText).toHaveBeenCalledWith('1080p')

    // 删除二次确认取消时不发删除请求
    await user.click(screen.getByRole('button', { name: '取消分享' }))
    expect(mocks.confirm).toHaveBeenCalledOnce()
    expect(events.delete).not.toHaveBeenCalled()

    // 复用返回待审态时提示 info 并关闭弹窗
    await user.click(screen.getByRole('button', { name: '订阅' }))
    await waitFor(() => expect(events.close).toHaveBeenCalledOnce())
    expect(events.fork).not.toHaveBeenCalled()
    unmount()

    // 2. 电影类型展示“电影”徽章
    await renderDialog(
      createSubscribeShare({
        share_title: '星际穿越',
        type: 'movie',
        season: undefined,
        poster: '',
        backdrop: 'https://img.example/backdrop.jpg',
        share_user: '',
      }),
    )
    expect(document.querySelector('.share-hero__type-badge')?.textContent?.trim()).toBe('电影')
    expect(screen.getByText('未知')).toBeInTheDocument()
  })
})
