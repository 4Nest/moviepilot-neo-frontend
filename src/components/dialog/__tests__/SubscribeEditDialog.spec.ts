import type { Subscribe, SubscribeVersionRule } from '@/api/types'
import SubscribeEditDialog from '@/components/dialog/SubscribeEditDialog.vue'
import DialogCloseBtn from '@/@core/components/DialogCloseBtn.vue'
import { fireEvent, screen, waitFor } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import {
  createSubscribe,
  createSubscribeDirectory,
  createSubscribeDownloader,
  createSubscribeRuleGroup,
  createSubscribeSite,
} from '@tests/support/factories/subscribe'
import {
  defaultSubscribeConfigHandler,
  deleteSubscribeByIdHandler,
  saveDefaultSubscribeConfigHandler,
  subscribeApiUrls,
  subscribeDetailsHandler,
  subscribeDialogOptionHandlers,
  type SubscribeDialogOptions,
  type SubscribeMediaType,
  updateSubscribeHandler,
} from '@tests/support/msw/handlers/subscribe'
import { server } from '@tests/support/msw/server'
import { renderWithProviders } from '@tests/support/render'
import { HttpResponse, http } from 'msw'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  routerPush: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
  toastSuccess: vi.fn(),
}))

vi.mock('vue-router', async importOriginal => {
  const actual = await importOriginal<typeof import('vue-router')>()
  return {
    ...actual,
    useRouter: () => ({ push: mocks.routerPush }),
  }
})

vi.mock('vue-toastification', () => ({
  useToast: () => ({ error: mocks.toastError, info: mocks.toastInfo, success: mocks.toastSuccess }),
}))

vi.mock('@/composables/useConfirm', () => ({
  useConfirm: () => mocks.confirm,
}))

interface DialogProps {
  default?: boolean
  subid?: number
  type?: SubscribeMediaType
  versionId?: string
  addVersion?: boolean
}

async function renderDialog(props: DialogProps, globalSettingsData: Record<string, unknown> = {}) {
  const events = {
    close: vi.fn(),
    remove: vi.fn(),
    save: vi.fn(),
  }
  const result = await renderWithProviders(SubscribeEditDialog, {
    props: {
      modelValue: true,
      ...props,
      onClose: events.close,
      onRemove: events.remove,
      onSave: events.save,
    },
    initialState: {
      globalSettings: {
        data: globalSettingsData,
        initialized: true,
      },
    },
    global: {
      components: {
        VDialogCloseBtn: DialogCloseBtn,
      },
    },
  })
  return { ...result, events }
}

function useDialogOptions(options: SubscribeDialogOptions = {}) {
  server.use(...subscribeDialogOptionHandlers(options))
}

describe('SubscribeEditDialog', () => {
  beforeEach(() => {
    mocks.confirm.mockResolvedValue(true)
  })

  it('loads a TV subscription, normalizes flags, and exposes episode groups', async () => {
    const record = createSubscribe({
      best_version: 1,
      best_version_full: 1,
      id: 801,
      name: '季度测试剧',
      search_imdbid: 0,
      season: 2,
      tmdbid: 8010,
      type: '电视剧',
    })
    const episodeGroupsRequested = vi.fn()
    server.use(subscribeDetailsHandler(801, record))
    useDialogOptions({
      episodeGroups: [{ episode_count: 24, group_count: 2, id: 99, name: '官方特别排序' }],
      onEpisodeGroups: episodeGroupsRequested,
      tmdbId: 8010,
    })
    const user = userEvent.setup()
    await renderDialog({ subid: 801 })

    expect(await screen.findByText('季度测试剧 S02')).toBeInTheDocument()
    expect(screen.getByLabelText('洗版')).toBeChecked()
    expect(screen.getByLabelText('全集洗版')).toBeChecked()
    expect(screen.getByLabelText('使用 ImdbID 搜索')).not.toBeChecked()
    await waitFor(() => expect(episodeGroupsRequested).toHaveBeenCalledOnce())

    await user.click(screen.getByRole('tab', { name: '进阶' }))
    await user.click(screen.getByLabelText('指定剧集组'))
    expect(await screen.findByText('官方特别排序')).toBeInTheDocument()
    expect(screen.getByText('2 季 • 24 集')).toBeInTheDocument()
  })

  it('binds the release-group field to the active version selected from the versions dialog', async () => {
    const record = createSubscribe({
      id: 812,
      name: '字幕组版本剧',
      season: 1,
      tmdbid: 8120,
      type: '电视剧',
      version_rules: [
        {
          id: 'v-a',
          name: '默认版本',
          enabled: true,
          release_group: 'VCB-Studio',
          settings: {} as SubscribeVersionRule['settings'],
        },
        {
          id: 'v-b',
          name: '字幕组B',
          enabled: true,
          release_group: 'LoliHouse',
          settings: {} as SubscribeVersionRule['settings'],
        },
      ],
    })
    const updated = vi.fn()
    server.use(subscribeDetailsHandler(812, record), updateSubscribeHandler({ success: true }, 200, updated))
    useDialogOptions({ tmdbId: 8120 })
    const user = userEvent.setup()
    await renderDialog({ subid: 812, versionId: 'v-b' })
    await screen.findByText('字幕组版本剧 S01')

    await user.click(screen.getByRole('tab', { name: '进阶' }))
    // 字段跟随 versionId 指定的活动版本
    const releaseGroup = screen.getByLabelText('字幕组')
    expect(releaseGroup).toHaveValue('LoliHouse')

    // 输入直写 activeVersion.release_group,随保存提交且不串扰其他版本
    await user.clear(releaseGroup)
    await user.type(releaseGroup, 'NEST')
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(updated).toHaveBeenCalledOnce())
    const payload = updated.mock.calls[0][0] as Subscribe
    expect(payload.version_rules?.find(rule => rule.id === 'v-b')?.release_group).toBe('NEST')
    expect(payload.version_rules?.find(rule => rule.id === 'v-a')?.release_group).toBe('VCB-Studio')
  })

  it('starts a newly added version with an empty release group', async () => {
    const record = createSubscribe({
      id: 813,
      name: '新增版本字幕组电影',
      tmdbid: 8130,
      type: '电影',
      version_rules: [
        {
          id: 'v-a',
          name: '默认版本',
          enabled: true,
          release_group: 'VCB-Studio',
          settings: {} as SubscribeVersionRule['settings'],
        },
      ],
    })
    const updated = vi.fn()
    server.use(subscribeDetailsHandler(813, record), updateSubscribeHandler({ success: true }, 200, updated))
    useDialogOptions()
    const user = userEvent.setup()
    await renderDialog({ addVersion: true, subid: 813 })
    await screen.findByText('新增版本字幕组电影')

    await user.click(screen.getByRole('tab', { name: '进阶' }))
    // 字幕组是版本的身份依据，新增版本不再继承当前版本的字幕组，由用户显式填写
    const releaseGroup = screen.getByLabelText('字幕组')
    expect(releaseGroup).toHaveValue('')
    await user.type(releaseGroup, '桜都')
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(updated).toHaveBeenCalledOnce())
    const payload = updated.mock.calls[0][0] as Subscribe
    expect(payload.version_rules).toHaveLength(2)
    expect(payload.version_rules?.find(rule => rule.id === 'v-a')?.release_group).toBe('VCB-Studio')
    expect(payload.version_rules?.find(rule => rule.id !== 'v-a')?.release_group).toBe('桜都')
  })

  it('keeps movie titles free of season suffixes and skips episode groups', async () => {
    const record = createSubscribe({ id: 802, name: '电影测试项', season: undefined, tmdbid: 8020, type: '电影' })
    const episodeGroupsRequested = vi.fn()
    server.use(subscribeDetailsHandler(802, record))
    useDialogOptions({ onEpisodeGroups: episodeGroupsRequested, tmdbId: 8020 })
    await renderDialog({ subid: 802 })

    expect(await screen.findByText('电影测试项')).toBeInTheDocument()
    expect(screen.queryByText(/电影测试项 S\d+/)).not.toBeInTheDocument()
    expect(episodeGroupsRequested).not.toHaveBeenCalled()
  })

  it('skips episode groups for a non-TMDB subscription with an auxiliary TMDB ID', async () => {
    const record = createSubscribe({
      anilistid: 154587,
      id: 810,
      media_id: '154587',
      media_source: 'anilist',
      name: 'AniList 编辑测试剧',
      season: 1,
      tmdbid: 8100,
      type: '电视剧',
    })
    const episodeGroupsRequested = vi.fn()
    server.use(subscribeDetailsHandler(810, record))
    useDialogOptions({ onEpisodeGroups: episodeGroupsRequested, tmdbId: 8100 })

    await renderDialog({ subid: 810 })

    expect(await screen.findByText('AniList 编辑测试剧 S01')).toBeInTheDocument()
    expect(episodeGroupsRequested).not.toHaveBeenCalled()
  })

  it('shows enabled sites and stable downloader, directory, and rule options', async () => {
    const activeSite = createSubscribeSite({ id: 1, is_active: true, name: '启用站点' })
    const inactiveSite = createSubscribeSite({ id: 2, is_active: false, name: '停用站点' })
    const requests = {
      directories: vi.fn(),
      downloaders: vi.fn(),
      rules: vi.fn(),
      sites: vi.fn(),
    }
    server.use(defaultSubscribeConfigHandler('电影', createSubscribe({ id: 0, type: '电影' })))
    useDialogOptions({
      directories: [
        createSubscribeDirectory({ download_path: '/downloads', name: '目录一' }),
        createSubscribeDirectory({ download_path: '/downloads', name: '目录二' }),
        createSubscribeDirectory({ download_path: undefined, name: '空目录' }),
      ],
      downloaders: [createSubscribeDownloader({ name: '下载器 A' })],
      filterRuleGroups: [createSubscribeRuleGroup({ name: '高优先级' })],
      onDirectories: requests.directories,
      onDownloaders: requests.downloaders,
      onFilterRuleGroups: requests.rules,
      onSites: requests.sites,
      sites: [activeSite, inactiveSite],
    })
    const user = userEvent.setup()
    await renderDialog({ default: true, type: '电影' })
    await waitFor(() => expect(requests.sites).toHaveBeenCalledOnce())
    await waitFor(() => expect(requests.downloaders).toHaveBeenCalledOnce())
    await waitFor(() => expect(requests.directories).toHaveBeenCalledOnce())
    await waitFor(() => expect(requests.rules).toHaveBeenCalledOnce())

    await user.click(screen.getByLabelText('订阅站点'))
    expect(await screen.findByText('启用站点')).toBeInTheDocument()
    expect(screen.queryByText('停用站点')).not.toBeInTheDocument()
    await user.keyboard('{Escape}')

    await user.click(screen.getByLabelText('下载器'))
    expect(await screen.findByText('下载器 A')).toBeInTheDocument()
    expect(screen.getAllByText('默认').length).toBeGreaterThanOrEqual(1)
    await user.keyboard('{Escape}')

    await user.click(screen.getByLabelText('保存路径'))
    expect(await screen.findAllByRole('option', { name: '目录一 / 目录二 (/downloads)' })).toHaveLength(1)
    expect(screen.queryByText('undefined')).not.toBeInTheDocument()
    await user.keyboard('{Escape}')

    await user.click(screen.getByRole('tab', { name: '进阶' }))
    await user.click(screen.getByLabelText('优先级规则组'))
    expect(await screen.findByText('高优先级')).toBeInTheDocument()
  })

  describe('save path combobox', () => {
    async function renderWithDirectories(
      directories: ReturnType<typeof createSubscribeDirectory>[],
      saved = '' as string | null,
    ) {
      const record = createSubscribe({
        id: 830,
        name: '目录测试剧',
        save_path: saved as string,
        tmdbid: 8300,
        type: '电影',
      })
      const updated = vi.fn()
      server.use(subscribeDetailsHandler(830, record), updateSubscribeHandler({ success: true }, 200, updated))
      useDialogOptions({ directories, tmdbId: 8300 })
      const user = userEvent.setup()
      const { events } = await renderDialog({ subid: 830 })
      await screen.findByText('目录测试剧')
      return { events, updated, user }
    }

    async function save(user: ReturnType<typeof userEvent.setup>, updated: ReturnType<typeof vi.fn>) {
      await user.click(screen.getByRole('button', { name: '保存' }))
      await waitFor(() => expect(updated).toHaveBeenCalledOnce())
      return updated.mock.calls[0][0] as Record<string, unknown>
    }

    it('shows alias labels in the list but displays and submits the plain path after selection', async () => {
      const { updated, user } = await renderWithDirectories([
        createSubscribeDirectory({ download_path: '/downloads/movies', name: '电影库' }),
        createSubscribeDirectory({ download_path: '/downloads/blank', name: ' ' }),
      ])

      await user.click(screen.getByLabelText('保存路径'))
      expect(await screen.findByRole('option', { name: '/downloads/blank' })).toBeInTheDocument()
      await user.click(await screen.findByRole('option', { name: '电影库 (/downloads/movies)' }))

      expect(screen.getByLabelText('保存路径')).toHaveValue('/downloads/movies')
      expect((await save(user, updated)).save_path).toBe('/downloads/movies')
    })

    it('appends a typed sub-path after selection without leaking the alias into the value', async () => {
      const { updated, user } = await renderWithDirectories([
        createSubscribeDirectory({ download_path: '/downloads/movies', name: '电影库' }),
      ])

      await user.click(screen.getByLabelText('保存路径'))
      await user.click(await screen.findByRole('option', { name: '电影库 (/downloads/movies)' }))
      await user.type(screen.getByLabelText('保存路径'), '/2026')

      expect(screen.getByLabelText('保存路径')).toHaveValue('/downloads/movies/2026')
      expect((await save(user, updated)).save_path).toBe('/downloads/movies/2026')
    })

    it('filters the list by an alias fragment', async () => {
      const { user } = await renderWithDirectories([
        createSubscribeDirectory({ download_path: '/downloads/movies', name: '电影库' }),
        createSubscribeDirectory({ download_path: '/downloads/anime', name: '动漫库' }),
      ])

      await user.click(screen.getByLabelText('保存路径'))
      await user.type(screen.getByLabelText('保存路径'), '动漫')

      expect(await screen.findByRole('option', { name: '动漫库 (/downloads/anime)' })).toBeInTheDocument()
      expect(screen.queryByRole('option', { name: '电影库 (/downloads/movies)' })).not.toBeInTheDocument()
    })

    it('keeps a stored free-form path unchanged on save', async () => {
      const { updated, user } = await renderWithDirectories(
        [createSubscribeDirectory({ download_path: '/downloads/movies', name: '电影库' })],
        '/custom/stored',
      )

      expect(screen.getByLabelText('保存路径')).toHaveValue('/custom/stored')
      expect((await save(user, updated)).save_path).toBe('/custom/stored')
    })

    it('sends an explicit null save_path after the field is cleared', async () => {
      const { updated, user } = await renderWithDirectories(
        [createSubscribeDirectory({ download_path: '/downloads/movies', name: '电影库' })],
        '/downloads/movies',
      )

      await user.clear(screen.getByLabelText('保存路径'))

      expect(await save(user, updated)).toHaveProperty('save_path', null)
    })
  })

  it.each(['电影', '电视剧'] as const)('loads and saves %s default configuration', async type => {
    const configRequested = vi.fn()
    const saved = vi.fn()
    server.use(
      defaultSubscribeConfigHandler(
        type,
        createSubscribe({ id: 0, show_edit_dialog: false, type }),
        200,
        configRequested,
      ),
      saveDefaultSubscribeConfigHandler(type, { success: true }, 200, saved),
    )
    useDialogOptions()
    const user = userEvent.setup()
    const { events } = await renderDialog({ default: true, type })
    await waitFor(() => expect(configRequested).toHaveBeenCalledOnce())
    await waitFor(() => expect(screen.getByLabelText('订阅时编辑更多规则')).not.toBeChecked())

    await user.click(screen.getByLabelText('订阅时编辑更多规则'))

    await fireEvent.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(saved).toHaveBeenCalledOnce())
    const payload = saved.mock.calls[0][0] as Record<string, unknown>
    expect(payload).toMatchObject({ show_edit_dialog: true })
    // 默认配置白名单严禁写入 id / name / tmdbid / episode_group / type 等实体脏字段
    expect(payload).not.toHaveProperty('id')
    expect(payload).not.toHaveProperty('name')
    expect(payload).not.toHaveProperty('tmdbid')
    expect(payload).not.toHaveProperty('episode_group')
    expect(payload).not.toHaveProperty('type')
    expect(payload).not.toHaveProperty('state')
    expect(events.save).toHaveBeenCalledOnce()
    expect(mocks.toastSuccess).toHaveBeenCalledWith(`${type}订阅默认规则保存成功`)
  })

  it('submits the complete TV editing form and exposes the close action', async () => {
    const record = createSubscribe({
      best_version: 1,
      best_version_full: 0,
      id: 809,
      name: '完整表单测试剧',
      search_imdbid: 0,
      season: 1,
      tmdbid: 8090,
      type: '电视剧',
    })
    const updated = vi.fn()
    server.use(subscribeDetailsHandler(809, record), updateSubscribeHandler({ success: true }, 200, updated))
    useDialogOptions({
      directories: [createSubscribeDirectory({ download_path: '/完整目录' })],
      downloaders: [createSubscribeDownloader({ name: '完整下载器' })],
      episodeGroups: [{ episode_count: 12, group_count: 1, id: 8091, name: '完整剧集组' }],
      filterRuleGroups: [createSubscribeRuleGroup({ name: '完整规则组' })],
      sites: [createSubscribeSite({ id: 8092, name: '完整站点' })],
      tmdbId: 8090,
    })
    const user = userEvent.setup()
    const { events } = await renderDialog({ subid: 809 })
    await screen.findByText('完整表单测试剧 S01')

    const chooseOption = async (label: string, option: string) => {
      await user.click(screen.getByLabelText(label))
      await user.click(await screen.findByText(option, {}, { timeout: 2_000 }))
    }

    await user.type(screen.getByLabelText('总集数'), '24')
    await user.type(screen.getByLabelText('开始集数'), '2')
    await chooseOption('质量', 'Remux')
    await chooseOption('分辨率', '1080p')
    await chooseOption('特效', 'HDR')
    await chooseOption('订阅站点', '完整站点')
    await user.keyboard('{Escape}')
    await chooseOption('下载器', '完整下载器')
    await chooseOption('保存路径', '测试目录 (/完整目录)')
    await user.click(screen.getByLabelText('全集洗版'))
    await user.click(screen.getByLabelText('使用 ImdbID 搜索'))

    await user.click(screen.getByRole('tab', { name: '进阶' }))
    await user.type(screen.getByLabelText('包含（关键字、正则式）'), '国语')
    await user.type(screen.getByLabelText('排除（关键字、正则式）'), '预告')
    await chooseOption('优先级规则组', '完整规则组')
    await user.keyboard('{Escape}')
    await chooseOption('指定剧集组', '完整剧集组')
    await chooseOption('指定季', '第 2 季')
    await user.type(screen.getByLabelText('自定义识别词'), '测试词 => 正式词')

    const closeButton = document.querySelector<HTMLButtonElement>('.v-card-item button')
    expect(closeButton).not.toBeNull()
    await user.click(closeButton as HTMLButtonElement)
    expect(events.close).toHaveBeenCalledOnce()

    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(updated).toHaveBeenCalledOnce())
    expect(updated.mock.calls[0][0]).toMatchObject({
      best_version_full: true,
      custom_words: '测试词 => 正式词',
      downloader: '完整下载器',
      effect: '[\\s.]+HDR[\\s.]+|HDR10|HDR10\\+',
      episode_group: 8091,
      exclude: '预告',
      filter_groups: ['完整规则组'],
      include: '国语',
      quality: 'Remux',
      resolution: '1080[pi]|x1080',
      save_path: '/完整目录',
      search_imdbid: true,
      season: 2,
      sites: [8092],
      start_episode: 2,
      total_episode: 24,
    })
    expect(events.save).toHaveBeenCalledWith(expect.objectContaining({ season: 2 }))
  })

  it.each([
    ['business failure', 200, { message: 'rejected', success: false }, '电影订阅默认规则保存失败：rejected！'],
    ['HTTP failure', 500, { message: 'server down', success: false }, '电影订阅默认规则保存失败：server down！'],
  ])('keeps a default dialog open after a %s', async (_case, status, response, expectedMessage) => {
    const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {})
    server.use(
      defaultSubscribeConfigHandler('电影', createSubscribe({ id: 0, type: '电影' })),
      saveDefaultSubscribeConfigHandler('电影', response, status),
    )
    useDialogOptions()
    const { events } = await renderDialog({ default: true, type: '电影' })
    await screen.findByText('电影')
    const saveButton = screen.getByRole('button', { name: '保存' })
    await waitFor(() => expect(saveButton).not.toBeDisabled())

    await fireEvent.click(saveButton)

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(expectedMessage))
    expect(events.save).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: '保存' })).toBeInTheDocument()
    consoleLog.mockRestore()
  })

  it('updates an edited subscription and clears full-season mode when versioning is disabled', async () => {
    const record = createSubscribe({
      best_version: 1,
      best_version_full: 1,
      id: 803,
      keyword: '旧关键词',
      name: '编辑测试剧',
      season: 1,
      tmdbid: 8030,
      type: '电视剧',
    })
    const updated = vi.fn()
    server.use(subscribeDetailsHandler(803, record), updateSubscribeHandler({ success: true }, 200, updated))
    useDialogOptions({ tmdbId: 8030 })
    const user = userEvent.setup()
    const { events } = await renderDialog({ subid: 803 })
    await screen.findByText('编辑测试剧 S01')

    const keyword = screen.getByLabelText('搜索关键词')
    await user.clear(keyword)
    await user.type(keyword, '新关键词')
    await user.click(screen.getByLabelText('洗版'))
    await waitFor(() => expect(screen.queryByLabelText('全集洗版')).not.toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(updated).toHaveBeenCalledOnce())
    expect(updated.mock.calls[0][0]).toMatchObject({
      best_version: false,
      best_version_full: false,
      id: 803,
      keyword: '新关键词',
    })
    expect(events.save).toHaveBeenCalledWith(expect.objectContaining({ id: 803, keyword: '新关键词' }))
    expect(mocks.toastSuccess).toHaveBeenCalledWith('编辑测试剧 S01 更新成功！')
  })

  it.each([
    ['business failure', 200, { message: 'invalid', success: false }, '失败编辑项 更新失败：invalid！'],
    ['HTTP failure', 500, { message: 'server down', success: false }, '失败编辑项 更新失败：server down！'],
  ])('keeps an edit dialog usable after an update %s', async (_case, status, response, expectedMessage) => {
    const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {})
    const record = createSubscribe({ id: 804, name: '失败编辑项', tmdbid: 8040 })
    server.use(subscribeDetailsHandler(804, record), updateSubscribeHandler(response, status))
    useDialogOptions({ tmdbId: 8040 })
    const { events } = await renderDialog({ subid: 804 })
    await screen.findByText('失败编辑项')

    await fireEvent.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(expectedMessage))
    expect(events.save).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: '保存' })).toBeInTheDocument()
    consoleLog.mockRestore()
  })

  it('does not delete when confirmation is cancelled', async () => {
    const record = createSubscribe({ id: 805, name: '保留订阅', tmdbid: 8050 })
    const deleted = vi.fn()
    server.use(subscribeDetailsHandler(805, record), deleteSubscribeByIdHandler(805, { success: true }, 200, deleted))
    useDialogOptions({ tmdbId: 8050 })
    mocks.confirm.mockResolvedValue(false)
    const { events } = await renderDialog({ subid: 805 })
    await screen.findByText('保留订阅')

    await fireEvent.click(screen.getByRole('button', { name: '取消订阅' }))

    expect(deleted).not.toHaveBeenCalled()
    expect(events.remove).not.toHaveBeenCalled()
  })

  it('emits remove only after a successful deletion', async () => {
    const record = createSubscribe({ id: 806, name: '删除订阅', tmdbid: 8060 })
    const deleted = vi.fn()
    server.use(subscribeDetailsHandler(806, record), deleteSubscribeByIdHandler(806, { success: true }, 200, deleted))
    useDialogOptions({ tmdbId: 8060 })
    const { events } = await renderDialog({ subid: 806 })
    await screen.findByText('删除订阅')

    await fireEvent.click(screen.getByRole('button', { name: '取消订阅' }))

    await waitFor(() => expect(deleted).toHaveBeenCalledOnce())
    expect(events.remove).toHaveBeenCalledOnce()
    expect(mocks.toastSuccess).toHaveBeenCalledWith('删除订阅 已取消订阅！')
  })

  it.each([
    ['business failure', 200, { message: 'not allowed', success: false }, '删除失败项 取消订阅失败：not allowed！'],
    ['HTTP failure', 500, { message: 'server down', success: false }, '删除失败项 取消订阅失败：server down！'],
  ])('keeps the subscription after a delete %s', async (_case, status, response, expectedMessage) => {
    const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {})
    const record = createSubscribe({ id: 807, name: '删除失败项', tmdbid: 8070 })
    server.use(subscribeDetailsHandler(807, record), deleteSubscribeByIdHandler(807, response, status))
    useDialogOptions({ tmdbId: 8070 })
    const { events } = await renderDialog({ subid: 807 })
    await screen.findByText('删除失败项')

    await fireEvent.click(screen.getByRole('button', { name: '取消订阅' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(expectedMessage))
    expect(events.remove).not.toHaveBeenCalled()
    expect(screen.getByText('删除失败项')).toBeInTheDocument()
    consoleLog.mockRestore()
  })

  it('remains editable when an auxiliary options request fails', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const record = createSubscribe({ id: 808, keyword: '仍可编辑', name: '部分失败项', tmdbid: 8080 })
    const updated = vi.fn()
    server.use(subscribeDetailsHandler(808, record), updateSubscribeHandler({ success: true }, 200, updated))
    useDialogOptions({ tmdbId: 8080 })
    server.use(
      http.get(subscribeApiUrls.downloaders, () =>
        HttpResponse.json({ message: 'unavailable', success: false }, { status: 500 }),
      ),
    )
    await renderDialog({ subid: 808 })

    expect(await screen.findByDisplayValue('仍可编辑')).toBeInTheDocument()
    await waitFor(() => expect(consoleError).toHaveBeenCalled())
    await fireEvent.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(updated).toHaveBeenCalledOnce())
    consoleError.mockRestore()
  })

  it.each([
    ['secure context', true],
    ['insecure context without crypto.randomUUID', false],
  ])(
    'opens in add-version mode with its own title and saves default + new version together (%s)',
    async (_case, hasRandomUuid) => {
      if (!hasRandomUuid) vi.stubGlobal('crypto', { ...globalThis.crypto, randomUUID: undefined })
      const record = createSubscribe({
        id: 820,
        name: '新增版本测试剧',
        tmdbid: 8200,
        version_mode: 'any',
        version_rules: [],
      })
      const updated = vi.fn()
      server.use(subscribeDetailsHandler(record.id, record), updateSubscribeHandler({ success: true }, 200, updated))
      useDialogOptions({ tmdbId: 8200 })
      const { events } = await renderDialog({ subid: record.id, addVersion: true })

      // 新增版本模式使用独立标题
      await screen.findByText('新增版本')
      // 等待订阅加载并创建默认版本 + 新版本（副标题显示当前版本名）
      const versionLabel = await screen.findByText('新版本')

      // 副标题版本名点击后就地编辑，改名后失焦生效
      await fireEvent.click(versionLabel)
      const nameInput = await screen.findByLabelText('版本名称')
      await fireEvent.update(nameInput, 'NEST')
      await fireEvent.blur(nameInput)

      await fireEvent.click(screen.getByRole('button', { name: '保存' }))
      await waitFor(() => expect(updated).toHaveBeenCalledOnce())
      const payload = updated.mock.calls[0][0] as {
        version_mode?: string
        version_rules?: { name: string; enabled: boolean }[]
      }
      expect(payload.version_mode).toBe('all')
      expect(payload.version_rules?.map(rule => rule.name)).toEqual(['默认版本', 'NEST'])
      expect(events.save).toHaveBeenCalledOnce()
    },
  )

  it('notifies when a legacy subscription gains its first extra version', async () => {
    const record = createSubscribe({
      id: 821,
      name: '旧订阅提示剧',
      tmdbid: 8210,
      version_mode: 'any',
      version_rules: [],
    })
    server.use(subscribeDetailsHandler(record.id, record), updateSubscribeHandler({ success: true }))
    useDialogOptions({ tmdbId: 8210 })
    await renderDialog({ subid: record.id, addVersion: true })

    await screen.findByText('新增版本')
    await waitFor(() =>
      expect(mocks.toastInfo).toHaveBeenCalledWith(
        '已保留原订阅设置为「默认版本」，请记得为每个版本单独设置字幕组等过滤条件',
      ),
    )
  })

  it('does not inherit the release group when adding a version', async () => {
    const existingRule: SubscribeVersionRule = {
      id: 'v-existing',
      name: '喵萌',
      enabled: true,
      release_group: '喵萌奶茶屋',
      settings: {} as SubscribeVersionRule['settings'],
    }
    const record = createSubscribe({
      id: 822,
      name: '版本继承测试剧',
      tmdbid: 8220,
      version_mode: 'all',
      version_rules: [existingRule],
    })
    const updated = vi.fn()
    server.use(subscribeDetailsHandler(record.id, record), updateSubscribeHandler({ success: true }, 200, updated))
    useDialogOptions({ tmdbId: 8220 })
    await renderDialog({ subid: record.id, addVersion: true })
    await screen.findByText('新版本')

    await fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(updated).toHaveBeenCalledOnce())
    const payload = updated.mock.calls[0][0] as { version_rules?: { name: string; release_group?: string }[] }
    expect(payload.version_rules?.map(rule => rule.name)).toEqual(['喵萌', '新版本'])
    expect(payload.version_rules?.[0].release_group).toBe('喵萌奶茶屋')
    // 新版本不应静默继承当前版本的字幕组，避免误匹配其它制作组资源
    expect(payload.version_rules?.[1].release_group).toBeUndefined()
  })

  it('renders segmented rule tabs and grouped switch settings card', async () => {
    const record = createSubscribe({ id: 899, name: '分组排版电影', tmdbid: 8990, type: '电影' })
    server.use(subscribeDetailsHandler(899, record))
    useDialogOptions()
    await renderDialog({ subid: 899 })
    await screen.findByText('分组排版电影')

    expect(document.querySelector('.mp-segmented-tabs')).not.toBeNull()
    expect(document.querySelector('.mp-settings-card')).not.toBeNull()
  })

  it('preserves boolean true flags in version_rules and keeps first version settings intact in addVersion mode', async () => {
    const firstRule: SubscribeVersionRule = {
      id: 'v-first',
      name: '简日洗版',
      enabled: true,
      release_group: 'LoliHouse',
      settings: {
        include: 'CHS',
        best_version: true,
        best_version_full: true,
        search_imdbid: true,
        sites: [1],
        filter_groups: [],
      },
    }
    const record = createSubscribe({
      id: 905,
      name: '多版本布尔开关测试剧',
      tmdbid: 9050,
      type: '电视剧',
      include: 'STALE_TOP_LEVEL',
      best_version: 0,
      search_imdbid: 0,
      version_mode: 'all',
      version_rules: [firstRule],
    })
    const updated = vi.fn()
    server.use(subscribeDetailsHandler(record.id, record), updateSubscribeHandler({ success: true }, 200, updated))
    useDialogOptions({ tmdbId: 9050 })
    await renderDialog({ subid: record.id, addVersion: true })
    await screen.findByText('新版本')

    await fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(updated).toHaveBeenCalledOnce())
    const payload = updated.mock.calls[0][0] as Subscribe
    // addVersion 保存时同样不将新版本设置覆写到父行顶层
    expect(payload.include).toBe('STALE_TOP_LEVEL')
    expect(payload.best_version).toBe(0)
    expect(payload.search_imdbid).toBe(0)
    expect(payload.version_rules?.[0].settings.include).toBe('CHS')
    expect(payload.version_rules?.[0].settings.best_version).toBe(true)
    expect(payload.version_rules?.[0].settings.best_version_full).toBe(true)
    expect(payload.version_rules?.[0].settings.search_imdbid).toBe(true)
    expect(payload.version_rules?.[1].settings.best_version).toBe(true)
    expect(payload.version_rules?.[1].settings.search_imdbid).toBe(true)
  })

  it('keeps a legacy single subscription without version_rules unwrapped when edited and saved', async () => {
    const record = createSubscribe({
      best_version: 0,
      id: 910,
      keyword: '旧单订阅词',
      name: '普通单订阅剧',
      season: 1,
      tmdbid: 9100,
      total_episode: 12,
      type: '电视剧',
      version_rules: [],
    })
    const updated = vi.fn()
    server.use(subscribeDetailsHandler(record.id, record), updateSubscribeHandler({ success: true }, 200, updated))
    useDialogOptions({ tmdbId: 9100 })
    const user = userEvent.setup()
    await renderDialog({ subid: record.id })
    await screen.findByText('普通单订阅剧 S01')

    expect(screen.queryByText('默认版本')).not.toBeInTheDocument()
    const keyword = screen.getByLabelText('搜索关键词')
    await user.clear(keyword)
    await user.type(keyword, '新单订阅词')
    await user.click(screen.getByRole('tab', { name: '进阶' }))
    expect(screen.getByLabelText('字幕组')).toHaveValue('')

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(updated).toHaveBeenCalledOnce())
    const payload = updated.mock.calls[0][0] as Subscribe
    expect(payload.keyword).toBe('新单订阅词')
    expect(payload.version_rules).toBeUndefined()
    expect(payload.version_mode).toBeUndefined()
  })

  it('allows setting release_group on a new single subscription and creates a single default version rule on save', async () => {
    const record = createSubscribe({
      best_version: 0,
      id: 9101,
      keyword: '新订阅词',
      name: '新加单订阅番剧',
      season: 1,
      tmdbid: 9101,
      total_episode: 12,
      type: '电视剧',
      version_rules: [],
    })
    const updated = vi.fn()
    server.use(subscribeDetailsHandler(record.id, record), updateSubscribeHandler({ success: true }, 200, updated))
    useDialogOptions({ tmdbId: 9101 })
    const user = userEvent.setup()
    await renderDialog({ subid: record.id })
    await screen.findByText('新加单订阅番剧 S01')

    await user.click(screen.getByRole('tab', { name: '进阶' }))
    const releaseGroupInput = screen.getByLabelText('字幕组')
    await fireEvent.update(releaseGroupInput, '[bad')
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(updated).not.toHaveBeenCalled()

    await fireEvent.update(releaseGroupInput, 'LoliHouse')
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(updated).toHaveBeenCalledOnce())

    const payload = updated.mock.calls[0][0] as Subscribe
    expect(payload.version_mode).toBe('all')
    expect(payload.version_rules).toHaveLength(1)
    expect(payload.version_rules?.[0].name).toBe('默认版本')
    expect(payload.version_rules?.[0].release_group).toBe('LoliHouse')
  })

  it('preserves parent top-level fields and updates version manual_total_episode when editing a specific version', async () => {
    const record = createSubscribe({
      best_version: 0,
      best_version_full: 0,
      episode_group: 'eg-parent',
      id: 911,
      manual_total_episode: 0,
      name: '多版本解耦测试剧',
      save_path: '/downloads/parent',
      season: 1,
      sites: [1],
      start_episode: 1,
      tmdbid: 9110,
      total_episode: 12,
      type: '电视剧',
      version_mode: 'all',
      version_rules: [
        {
          id: 'v-1',
          name: '版本一',
          enabled: true,
          release_group: 'GroupA',
          settings: {
            best_version: 0,
            best_version_full: 0,
            episode_group: 'eg-parent',
            filter_groups: [],
            manual_total_episode: 0,
            save_path: '/downloads/parent',
            sites: [1],
            start_episode: 1,
            total_episode: 12,
          },
        },
        {
          id: 'v-2',
          name: '版本二',
          enabled: true,
          release_group: 'GroupB',
          settings: {
            best_version: 1,
            best_version_full: 1,
            episode_group: 'eg-v2',
            filter_groups: [],
            manual_total_episode: 0,
            save_path: '/downloads/v2',
            sites: [2],
            start_episode: 2,
            total_episode: 24,
          },
        },
      ],
    })
    const updated = vi.fn()
    server.use(subscribeDetailsHandler(record.id, record), updateSubscribeHandler({ success: true }, 200, updated))
    useDialogOptions({ tmdbId: 9110 })
    const user = userEvent.setup()
    await renderDialog({ subid: record.id, versionId: 'v-2' })
    await screen.findByText('多版本解耦测试剧 S01')

    const totalInput = screen.getByLabelText('总集数')
    expect(totalInput).toHaveValue('24')
    await user.clear(totalInput)
    await user.type(totalInput, '30')
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(updated).toHaveBeenCalledOnce())
    const payload = updated.mock.calls[0][0] as Subscribe
    // 父行顶层字段保持原有值，不被 v-2 覆写
    expect(payload).toMatchObject({
      best_version: 0,
      best_version_full: 0,
      episode_group: 'eg-parent',
      manual_total_episode: 0,
      save_path: '/downloads/parent',
      sites: [1],
      start_episode: 1,
      total_episode: 12,
    })
    const v1 = payload.version_rules?.find(rule => rule.id === 'v-1')
    const v2 = payload.version_rules?.find(rule => rule.id === 'v-2')
    expect(v1?.settings.total_episode).toBe(12)
    expect(v2?.settings.total_episode).toBe(30)
    expect(v2?.settings.manual_total_episode).toBe(1)
  })

  it('resets version manual_total_episode to 0 and submits null when clearing total_episode in a version', async () => {
    const record = createSubscribe({
      id: 912,
      name: '清空总集数版本剧',
      season: 1,
      tmdbid: 9120,
      total_episode: 12,
      type: '电视剧',
      version_mode: 'all',
      version_rules: [
        {
          id: 'v-1',
          name: '手动集数版',
          enabled: true,
          settings: {
            filter_groups: [],
            manual_total_episode: 1,
            sites: [],
            start_episode: 2,
            total_episode: 24,
          },
        },
      ],
    })
    const updated = vi.fn()
    server.use(subscribeDetailsHandler(record.id, record), updateSubscribeHandler({ success: true }, 200, updated))
    useDialogOptions({ tmdbId: 9120 })
    const user = userEvent.setup()
    await renderDialog({ subid: record.id, versionId: 'v-1' })
    await screen.findByText('清空总集数版本剧 S01')

    await user.clear(screen.getByLabelText('总集数'))
    await user.clear(screen.getByLabelText('开始集数'))
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(updated).toHaveBeenCalledOnce())
    const payload = updated.mock.calls[0][0] as Subscribe
    const v1 = payload.version_rules?.[0]
    expect(v1?.settings.total_episode).toBeNull()
    expect(v1?.settings.start_episode).toBeNull()
    expect(v1?.settings.manual_total_episode).toBe(0)
  })

  it('normalizes cleared episode fields to null on single subscription save and blocks invalid numbers or ranges', async () => {
    const record = createSubscribe({
      id: 913,
      name: '集数校验测试剧',
      season: 1,
      start_episode: 2,
      tmdbid: 9130,
      total_episode: 12,
      type: '电视剧',
    })
    const updated = vi.fn()
    server.use(subscribeDetailsHandler(record.id, record), updateSubscribeHandler({ success: true }, 200, updated))
    useDialogOptions({ tmdbId: 9130 })
    const user = userEvent.setup()
    await renderDialog({ subid: record.id })
    await screen.findByText('集数校验测试剧 S01')

    const totalInput = screen.getByLabelText('总集数')
    const startInput = screen.getByLabelText('开始集数')

    for (const invalidValue of ['   ', '12.5', '-3']) {
      await user.clear(totalInput)
      await user.type(totalInput, invalidValue)
      await user.click(screen.getByRole('button', { name: '保存' }))
      expect(await screen.findByText('请输入有效的非负整数')).toBeInTheDocument()
      expect(updated).not.toHaveBeenCalled()
    }

    // 开始集数大于总集数时阻断提交
    await user.clear(totalInput)
    await user.type(totalInput, '12')
    await user.clear(startInput)
    await user.type(startInput, '20')
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect((await screen.findAllByText('开始集数不能大于总集数')).length).toBeGreaterThanOrEqual(1)
    expect(updated).not.toHaveBeenCalled()

    // 清空输入框后归一化为 null 提交
    await user.clear(totalInput)
    await user.clear(startInput)
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(updated).toHaveBeenCalledOnce())
    const payload = updated.mock.calls[0][0] as Subscribe
    expect(payload.total_episode).toBeNull()
    expect(payload.start_episode).toBeNull()
  })

  it('blocks saving when release_group, include, or exclude contains an invalid regex', async () => {
    const record = createSubscribe({
      id: 914,
      name: '正则校验测试剧',
      season: 1,
      tmdbid: 9140,
      type: '电视剧',
      version_rules: [
        {
          id: 'v-regex',
          name: '版本一',
          enabled: true,
          release_group: 'LoliHouse',
          settings: { filter_groups: [], sites: [] },
        },
      ],
    })
    const updated = vi.fn()
    server.use(subscribeDetailsHandler(record.id, record), updateSubscribeHandler({ success: true }, 200, updated))
    useDialogOptions({ tmdbId: 9140 })
    const user = userEvent.setup()
    await renderDialog({ subid: record.id, versionId: 'v-regex' })
    await screen.findByText('正则校验测试剧 S01')

    await user.click(screen.getByRole('tab', { name: '进阶' }))
    const releaseGroupInput = screen.getByLabelText('字幕组')
    await fireEvent.update(releaseGroupInput, '[unclosed')

    // 切回基础 tab 后点保存也应自动跳回进阶 tab 并拦截非法正则
    await user.click(screen.getByRole('tab', { name: '基础' }))
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('请输入有效的正则表达式')).toBeInTheDocument()
    expect(updated).not.toHaveBeenCalled()

    // 修正字幕组后在包含/排除项填入非法正则同样拦截
    await fireEvent.update(releaseGroupInput, 'LoliHouse')
    const includeInput = screen.getByLabelText('包含（关键字、正则式）')
    await fireEvent.update(includeInput, '*invalid')
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('请输入有效的正则表达式')).toBeInTheDocument()
    expect(updated).not.toHaveBeenCalled()

    await fireEvent.update(includeInput, '')
    const excludeInput = screen.getByLabelText('排除（关键字、正则式）')
    await fireEvent.update(excludeInput, '(broken')
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('请输入有效的正则表达式')).toBeInTheDocument()
    expect(updated).not.toHaveBeenCalled()
  })

  it('displays FastAPI 422 detail error messages via getApiErrorMessage', async () => {
    const record = createSubscribe({ id: 915, name: '422报错测试项', tmdbid: 9150 })
    server.use(
      subscribeDetailsHandler(record.id, record),
      http.put(subscribeApiUrls.update, () =>
        HttpResponse.json(
          {
            detail: [{ loc: ['body', 'total_episode'], msg: 'Input should be a valid integer' }],
          },
          { status: 422 },
        ),
      ),
    )
    useDialogOptions({ tmdbId: 9150 })
    await renderDialog({ subid: record.id })
    await screen.findByText('422报错测试项')

    await fireEvent.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith('422报错测试项 更新失败：Input should be a valid integer！'),
    )
  })

  it('allows clearing episode_group back to default and supports string episode group IDs', async () => {
    const record = createSubscribe({
      episode_group: '5f03f2f3c42a320033881111',
      id: 916,
      name: '剧集组清空测试剧',
      season: 1,
      tmdbid: 9160,
      type: '电视剧',
    })
    const updated = vi.fn()
    server.use(subscribeDetailsHandler(record.id, record), updateSubscribeHandler({ success: true }, 200, updated))
    useDialogOptions({
      episodeGroups: [{ episode_count: 12, group_count: 1, id: '5f03f2f3c42a320033881111', name: 'BD 排序' }],
      tmdbId: 9160,
    })
    const user = userEvent.setup()
    await renderDialog({ subid: record.id })
    await screen.findByText('剧集组清空测试剧 S01')

    await user.click(screen.getByRole('tab', { name: '进阶' }))
    const episodeGroupField = screen.getByLabelText('指定剧集组').closest('.v-autocomplete')
    expect(episodeGroupField).not.toBeNull()
    const clearBtn = episodeGroupField?.querySelector<HTMLElement>(
      '.v-field__clearable button, .v-field__clearable .v-icon',
    )
    expect(clearBtn).not.toBeNull()
    await fireEvent.click(clearBtn as HTMLElement)

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(updated).toHaveBeenCalledOnce())
    expect((updated.mock.calls[0][0] as Subscribe).episode_group).toBe('')
  })

  it('shows error alert and disables save/cancel when default config or subscribe detail fails to load', async () => {
    const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {})
    const saved = vi.fn()
    server.use(
      defaultSubscribeConfigHandler('电影', {}, 500),
      saveDefaultSubscribeConfigHandler('电影', { success: true }, 200, saved),
    )
    useDialogOptions()
    const defaultView = await renderDialog({ default: true, type: '电影' })

    expect(await screen.findByTestId('subscribe-edit-load-error')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled()
    expect(saved).not.toHaveBeenCalled()
    defaultView.unmount()

    const deleted = vi.fn()
    server.use(
      http.get(subscribeApiUrls.details(917), () => HttpResponse.json({ message: '订阅不存在' }, { status: 404 })),
      deleteSubscribeByIdHandler(917, { success: true }, 200, deleted),
    )
    useDialogOptions()
    await renderDialog({ subid: 917 })

    expect(await screen.findByTestId('subscribe-edit-load-error')).toHaveTextContent('订阅不存在')
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '取消订阅' })).toBeDisabled()
    expect(deleted).not.toHaveBeenCalled()
    consoleLog.mockRestore()
  })

  it('renders inactive and removed site IDs with muted labels instead of raw numbers', async () => {
    const record = createSubscribe({
      id: 918,
      name: '停用站点展示剧',
      sites: [1, 2, 999],
      tmdbid: 9180,
      type: '电影',
    })
    server.use(subscribeDetailsHandler(record.id, record))
    useDialogOptions({
      sites: [
        createSubscribeSite({ id: 1, is_active: true, name: '启用站点A' }),
        createSubscribeSite({ id: 2, is_active: false, name: '旧站点B' }),
      ],
      tmdbId: 9180,
    })

    await renderDialog({ subid: record.id })
    await screen.findByText('停用站点展示剧')

    expect(await screen.findByText('启用站点A')).toBeInTheDocument()
    expect(screen.getByText('旧站点B（已停用）')).toBeInTheDocument()
    expect(screen.getByText('已停用/移除站点 #999')).toBeInTheDocument()
  })

  it('reloads data and unlocks save button when switching single, multi-version, and default config props on the same instance', async () => {
    const singleRecord = createSubscribe({
      id: 920,
      name: '特别季单订阅',
      season: 0,
      tmdbid: 9200,
      type: '电视剧',
    })
    const multiRecord = createSubscribe({
      id: 921,
      name: '多版本切换剧',
      season: 1,
      tmdbid: 9210,
      type: '电视剧',
      version_rules: [
        {
          id: 'v-alpha',
          name: '版本甲',
          enabled: true,
          release_group: 'AlphaSub',
          settings: { filter_groups: [], sites: [] },
        },
        {
          id: 'v-beta',
          name: '版本乙',
          enabled: true,
          release_group: 'BetaSub',
          settings: { filter_groups: [], sites: [] },
        },
      ],
    })
    const singleFetches = vi.fn()
    const multiFetches = vi.fn()
    const defaultFetches = vi.fn()
    server.use(
      subscribeDetailsHandler(920, singleRecord, 200, singleFetches),
      subscribeDetailsHandler(921, multiRecord, 200, multiFetches),
      defaultSubscribeConfigHandler(
        '电影',
        createSubscribe({ id: 0, show_edit_dialog: true, type: '电影' }),
        200,
        defaultFetches,
      ),
    )
    useDialogOptions({ tmdbId: 9200 })

    // 1. 首次渲染单订阅（season=0 展示「特别篇」而非 S00）
    const { rerender } = await renderDialog({ subid: 920 })
    expect(await screen.findByText('特别季单订阅 特别篇')).toBeInTheDocument()
    expect(singleFetches).toHaveBeenCalledOnce()
    expect(screen.getByRole('button', { name: '保存' })).toBeEnabled()

    // 2. 同实例切换至多版本订阅指定 versionId
    await rerender({ modelValue: true, subid: 921, versionId: 'v-beta', default: false, addVersion: false })
    expect(await screen.findByText('多版本切换剧 S01')).toBeInTheDocument()
    expect(await screen.findByText('版本乙')).toBeInTheDocument()
    expect(multiFetches).toHaveBeenCalledOnce()
    expect(screen.getByRole('button', { name: '保存' })).toBeEnabled()

    // 3. 同实例切换至默认配置模式
    await rerender({
      modelValue: true,
      subid: undefined,
      versionId: undefined,
      default: true,
      type: '电影',
      addVersion: false,
    })
    await waitFor(() => expect(defaultFetches).toHaveBeenCalledOnce())
    await waitFor(() => expect(screen.getByLabelText('订阅时编辑更多规则')).toBeChecked())
    expect(screen.getByRole('button', { name: '保存' })).toBeEnabled()
  })

  it('disables browser autofill, surfaces unknown option values cleanly, and strips dirty default-config keys', async () => {
    const dirtyRecord = createSubscribe({
      id: 925,
      name: '非标准字段测试剧',
      season: 1,
      tmdbid: 9250,
      type: '电视剧',
      resolution: '4K',
      effect: 'HDRVivid',
      downloader: 'removed-qb',
      filter_groups: ['高优先级', '已删除规则组'],
    })
    const savedDefault = vi.fn()
    server.use(
      subscribeDetailsHandler(925, dirtyRecord),
      defaultSubscribeConfigHandler('电视剧', {
        id: 0,
        name: '',
        type: '',
        username: 'legacy-dirty-user',
        resolution: '4K|2160p|x2160',
        show_edit_dialog: true,
      } as unknown as Subscribe),
      saveDefaultSubscribeConfigHandler('电视剧', { success: true }, 200, savedDefault),
    )
    useDialogOptions({
      downloaders: [createSubscribeDownloader({ name: 'qb-main' })],
      filterRuleGroups: [createSubscribeRuleGroup({ name: '高优先级' })],
      tmdbId: 9250,
    })

    const user = userEvent.setup()
    const { rerender } = await renderDialog({ subid: 925 })
    await screen.findByText('非标准字段测试剧 S01')

    // 表单及输入控件禁用浏览器自动填充，防止把登录用户名错填入关键词或过滤字段
    const form = document.querySelector('form')
    expect(form).toHaveAttribute('autocomplete', 'off')
    expect(screen.getByLabelText('搜索关键词')).toHaveAttribute('autocomplete', 'off')

    // 非标准枚举值不会静默显示空白，而是显式标注「（自定义）」
    expect(screen.getByText('4K（自定义）')).toBeInTheDocument()
    expect(screen.getByText('HDRVivid（自定义）')).toBeInTheDocument()
    expect(screen.getByText('removed-qb（自定义）')).toBeInTheDocument()

    // 已失效的优先级规则组同样可见而非静默丢失
    await user.click(screen.getByRole('tab', { name: '进阶' }))
    expect(screen.getByLabelText('包含（关键字、正则式）')).toHaveAttribute('autocomplete', 'off')
    expect(screen.getByLabelText('排除（关键字、正则式）')).toHaveAttribute('autocomplete', 'off')
    expect(screen.getByText('已删除规则组（已失效）')).toBeInTheDocument()

    // 切到默认配置模式时，历史脏键 id/name/type/username 不会污染表单或保存载荷
    await rerender({ modelValue: true, subid: undefined, default: true, type: '电视剧' })
    await waitFor(() => expect(screen.getByLabelText('订阅时编辑更多规则')).toBeChecked())
    expect(screen.getByText(/^4k$/i)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(savedDefault).toHaveBeenCalledOnce())
    const savedPayload = savedDefault.mock.calls[0][0] as Record<string, unknown>
    expect(savedPayload).not.toHaveProperty('username')
    expect(savedPayload).not.toHaveProperty('id')
    expect(savedPayload).not.toHaveProperty('type')
    expect(savedPayload.resolution).toBe('4K|2160p|x2160')
  })

  it('surfaces invalid episode_group fallback, trims spaced enums, resolves non-RssSites names, supports closing individual site chips, and hardens anti-autofill attributes', async () => {
    const record = createSubscribe({
      downloader: '  deleted-qb  ',
      effect: '  HDRVivid  ',
      episode_group: '654f1a2b3c4d5e6f7a8b9c0d',
      filter_groups: [' 高优先级 ', '', null as unknown as string, '已删规则组'],
      id: 926,
      name: '全链路脏值测试剧',
      quality: '  BDRip  ',
      resolution: ' 4K|2160p|x2160 ',
      season: 1,
      sites: ['1' as unknown as number, 5, null as unknown as number, 999],
      tmdbid: 9260,
      type: '电视剧',
    })
    const updated = vi.fn()
    server.use(subscribeDetailsHandler(926, record), updateSubscribeHandler({ success: true }, 200, updated))
    useDialogOptions({
      allSites: [
        createSubscribeSite({ id: 1, is_active: true, name: 'MTeam' }),
        createSubscribeSite({ id: 5, is_active: true, name: '非RSS启用站' }),
      ],
      downloaders: [createSubscribeDownloader({ name: 'qb-main' })],
      episodeGroups: [{ episode_count: 12, group_count: 1, id: 'other-group', name: '其它排序' }],
      filterRuleGroups: [createSubscribeRuleGroup({ name: '高优先级' })],
      sites: [createSubscribeSite({ id: 1, is_active: true, name: 'MTeam' })],
      tmdbId: 9260,
    })

    const user = userEvent.setup()
    await renderDialog({ subid: 926 })
    await screen.findByText('全链路脏值测试剧 S01')

    // 1. 带空格标准枚举命中标准项（4K），带空格非标准枚举显式标注「（自定义）」
    expect(screen.getByText(/^4k$/i)).toBeInTheDocument()
    expect(screen.getByText('BDRip（自定义）')).toBeInTheDocument()
    expect(screen.getByText('HDRVivid（自定义）')).toBeInTheDocument()
    expect(screen.getByText('deleted-qb（自定义）')).toBeInTheDocument()

    // 2. 字符串站点 ID "1" 不误标停用、非 RssSites 启用站展示原名、null 不产生 #null、失效站点 chip 支持单独关闭
    expect(await screen.findByText('MTeam')).toBeInTheDocument()
    expect(screen.getByText('非RSS启用站')).toBeInTheDocument()
    expect(screen.getByText('已停用/移除站点 #999')).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('#null')

    const removedSiteChip = screen.getByText('已停用/移除站点 #999').closest('.v-chip') as HTMLElement | null
    expect(removedSiteChip).not.toBeNull()
    const chipCloseBtn = removedSiteChip?.querySelector<HTMLElement>('.v-chip__close, button[aria-label]')
    expect(chipCloseBtn).not.toBeNull()
    await fireEvent.click(chipCloseBtn as HTMLElement)
    await waitFor(() => expect(screen.queryByText('已停用/移除站点 #999')).not.toBeInTheDocument())

    // 3. 验证基础页表单与所有下拉/输入框均携带防自动填充属性与非语义 name
    const form = document.querySelector('form') as HTMLFormElement
    expect(form).toHaveAttribute('autocomplete', 'off')
    expect(form).toHaveAttribute('data-1p-ignore')
    expect(form).toHaveAttribute('data-lpignore', 'true')
    expect(form).toHaveAttribute('data-bwignore', 'true')
    expect(form).toHaveAttribute('data-form-type', 'other')

    for (const [label, expectedName] of [
      ['搜索关键词', 'mp-subscribe-keyword'],
      ['总集数', 'mp-subscribe-total-episode'],
      ['开始集数', 'mp-subscribe-start-episode'],
      ['质量', 'mp-subscribe-quality'],
      ['分辨率', 'mp-subscribe-resolution'],
      ['特效', 'mp-subscribe-effect'],
      ['订阅站点', 'mp-subscribe-sites'],
      ['下载器', 'mp-subscribe-downloader'],
      ['保存路径', 'mp-subscribe-save-path'],
    ] as const) {
      const input = screen.getByLabelText(label)
      expect(input).toHaveAttribute('autocomplete', 'off')
      expect(input).toHaveAttribute('name', expectedName)
    }

    // 4. 切到进阶页签：失效剧集组显式显示「（已失效/未知）」而非幽灵空白；规则组过滤 null/空串并标失效
    await user.click(screen.getByRole('tab', { name: '进阶' }))
    expect(screen.getByText('654f1a2b3c4d5e6f7a8b9c0d（已失效/未知）')).toBeInTheDocument()
    expect(screen.getByText('高优先级')).toBeInTheDocument()
    expect(screen.getByText('已删规则组（已失效）')).toBeInTheDocument()
    for (const [label, expectedName] of [
      ['字幕组', 'mp-subscribe-release-group'],
      ['包含（关键字、正则式）', 'mp-subscribe-include'],
      ['排除（关键字、正则式）', 'mp-subscribe-exclude'],
      ['优先级规则组', 'mp-subscribe-filter-groups'],
      ['指定剧集组', 'mp-subscribe-episode-group'],
      ['指定季', 'mp-subscribe-season'],
      ['自定义识别词', 'mp-subscribe-custom-words'],
    ] as const) {
      const input = screen.getByLabelText(label)
      expect(input).toHaveAttribute('autocomplete', 'off')
      expect(input).toHaveAttribute('name', expectedName)
    }

    // 5. 保存时清洗后的 sites / filter_groups / trimmed 枚举干净落盘
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(updated).toHaveBeenCalledOnce())
    const saved = updated.mock.calls[0][0] as Subscribe
    expect(saved.sites).toEqual([1, 5])
    expect(saved.filter_groups).toEqual(['高优先级', '已删规则组'])
    expect(saved.resolution).toBe('4K|2160p|x2160')
    expect(saved.quality).toBe('BDRip')
    expect(saved.effect).toBe('HDRVivid')
    expect(saved.downloader).toBe('deleted-qb')
  })

  it('guards loadEpisodeGroups against stale responses when switching subscriptions and forces best_version_full=false for movie default config', async () => {
    let releaseFirstGroups!: () => void
    const firstGroupsGate = new Promise<void>(resolve => {
      releaseFirstGroups = resolve
    })
    const firstSub = createSubscribe({ id: 930, name: '旧剧A', season: 1, tmdbid: 9300, type: '电视剧' })
    const secondSub = createSubscribe({ id: 931, name: '新剧B', season: 1, tmdbid: 9310, type: '电视剧' })
    const savedMovieDefault = vi.fn()

    useDialogOptions({ tmdbId: 9300 })
    server.use(
      subscribeDetailsHandler(930, firstSub),
      subscribeDetailsHandler(931, secondSub),
      http.get(subscribeApiUrls.episodeGroups(9300), async () => {
        await firstGroupsGate
        return HttpResponse.json([{ episode_count: 24, group_count: 2, id: 'stale-eg', name: '旧剧过期剧集组' }])
      }),
      http.get(subscribeApiUrls.episodeGroups(9310), () =>
        HttpResponse.json([{ episode_count: 12, group_count: 1, id: 'fresh-eg', name: '新剧正确剧集组' }]),
      ),
      defaultSubscribeConfigHandler('电影', {
        best_version: true,
        best_version_full: true,
        sites: ['1' as unknown as number, null as unknown as number],
        filter_groups: [' 规则A ', ''],
      }),
      saveDefaultSubscribeConfigHandler('电影', { success: true }, 200, savedMovieDefault),
    )

    const user = userEvent.setup()
    const { rerender } = await renderDialog({ subid: 930 })
    await screen.findByText('旧剧A S01')

    // 切到新剧B，先让新剧B剧集组加载完成，再释放旧剧A延迟响应
    await rerender({ modelValue: true, subid: 931, default: false })
    await screen.findByText('新剧B S01')
    releaseFirstGroups()
    await user.click(screen.getByRole('tab', { name: '进阶' }))
    await user.click(screen.getByLabelText('指定剧集组'))
    expect(await screen.findByText('新剧正确剧集组')).toBeInTheDocument()
    expect(screen.queryByText('旧剧过期剧集组')).not.toBeInTheDocument()
    await user.keyboard('{Escape}')

    // 切换到电影默认配置：历史 best_version_full=true 在保存时强制置为 false，且清洗脏数组
    await rerender({ modelValue: true, subid: undefined, default: true, type: '电影' })
    await waitFor(() => expect(screen.getByLabelText('洗版')).toBeChecked())
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(savedMovieDefault).toHaveBeenCalledOnce())
    expect(savedMovieDefault.mock.calls[0][0]).toMatchObject({
      best_version: true,
      best_version_full: false,
      filter_groups: ['规则A'],
      include_variants: 0,
      sites: [1],
    })
  })

  it('toggles include_variants (0/1) in single, multi-version, and default modes without generating version_rules', async () => {
    const singleRecord = createSubscribe({
      id: 940,
      include_variants: 0,
      name: '衍生开关单订阅',
      season: 1,
      tmdbid: 9400,
      type: '电视剧',
      version_rules: [],
    })
    const multiRecord = createSubscribe({
      id: 941,
      include_variants: 1,
      name: '衍生开关多版本',
      season: 1,
      tmdbid: 9410,
      type: '电视剧',
      version_mode: 'all',
      version_rules: [
        {
          id: 'v-a',
          name: '版本A',
          enabled: true,
          release_group: 'GroupA',
          settings: { filter_groups: [], sites: [] },
        },
        {
          id: 'v-b',
          name: '版本B',
          enabled: true,
          release_group: 'GroupB',
          settings: { filter_groups: [], sites: [] },
        },
      ],
    })
    const updated = vi.fn()
    const savedDefault = vi.fn()
    server.use(
      subscribeDetailsHandler(940, singleRecord),
      subscribeDetailsHandler(941, multiRecord),
      updateSubscribeHandler({ success: true }, 200, updated),
      defaultSubscribeConfigHandler('电视剧', createSubscribe({ id: 0, include_variants: 0, type: '电视剧' })),
      saveDefaultSubscribeConfigHandler('电视剧', { success: true }, 200, savedDefault),
    )
    useDialogOptions({ tmdbId: 9400 })
    const user = userEvent.setup()

    const { rerender } = await renderDialog({ subid: 940 })
    await screen.findByText('衍生开关单订阅 S01')

    await user.click(screen.getByRole('tab', { name: '进阶' }))
    const switchEl = screen.getByLabelText('包含衍生内容')
    expect(switchEl).not.toBeChecked()
    await user.click(switchEl)
    expect(switchEl).toBeChecked()

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(updated).toHaveBeenCalledTimes(1))
    const singlePayload = updated.mock.calls[0][0] as Subscribe
    expect(singlePayload.include_variants).toBe(1)
    expect(singlePayload.version_rules).toBeUndefined()
    expect(singlePayload.version_mode).toBeUndefined()

    // 切换至多版本订阅：加载父订阅 include_variants=1，关闭后仅写回顶层 0 且不污染 version_rules[].settings
    await rerender({ modelValue: true, subid: 941, versionId: 'v-b', default: false, addVersion: false })
    await screen.findByText('衍生开关多版本 S01')
    await user.click(screen.getByRole('tab', { name: '进阶' }))
    const multiSwitch = screen.getByLabelText('包含衍生内容')
    expect(multiSwitch).toBeChecked()
    await user.click(multiSwitch)
    expect(multiSwitch).not.toBeChecked()

    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(updated).toHaveBeenCalledTimes(2))
    const multiPayload = updated.mock.calls[1][0] as Subscribe
    expect(multiPayload.include_variants).toBe(0)
    expect(multiPayload.version_rules?.[0].settings).not.toHaveProperty('include_variants')
    expect(multiPayload.version_rules?.[1].settings).not.toHaveProperty('include_variants')

    // 切换至默认订阅规则：保存为 1
    await rerender({ modelValue: true, subid: undefined, versionId: undefined, default: true, type: '电视剧' })
    await screen.findByText('默认订阅规则')
    await user.click(screen.getByRole('tab', { name: '进阶' }))
    const defaultSwitch = screen.getByLabelText('包含衍生内容')
    expect(defaultSwitch).not.toBeChecked()
    await user.click(defaultSwitch)
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(savedDefault).toHaveBeenCalledOnce())
    expect(savedDefault.mock.calls[0][0]).toMatchObject({ include_variants: 1 })
  })

  it('shows inline rename tip only when TV subscribe enables include_variants and template lacks variant', async () => {
    mocks.routerPush.mockReset()
    const tvSub = createSubscribe({
      id: 950,
      name: '大侦探',
      type: '电视剧',
      tmdbid: 9500,
      season: 10,
      include_variants: 0,
    })
    const movieSub = createSubscribe({
      id: 951,
      name: '测试电影',
      type: '电影',
      tmdbid: 9501,
      season: undefined,
      include_variants: 1,
    })
    server.use(subscribeDetailsHandler(950, tvSub), subscribeDetailsHandler(951, movieSub))
    useDialogOptions({ tmdbId: 9500 })
    const user = userEvent.setup()

    // 1. 剧集订阅 + 模板未含 variant：未开启不显示，开启后显示轻提示且点击「前往设置」直达目录设置并关闭弹窗
    const { events, unmount } = await renderDialog({ subid: 950 }, { TV_RENAME_FORMAT_HAS_VARIANT: false })
    await screen.findByText('大侦探 S10')
    await user.click(screen.getByRole('tab', { name: '进阶' }))
    expect(screen.queryByTestId('include-variants-rename-tip')).not.toBeInTheDocument()

    await user.click(screen.getByLabelText('包含衍生内容'))
    expect(await screen.findByTestId('include-variants-rename-tip')).toHaveTextContent('{{variant}}')

    await user.click(screen.getByRole('button', { name: '前往设置' }))
    expect(events.close).toHaveBeenCalledOnce()
    expect(mocks.routerPush).toHaveBeenCalledWith({ path: '/setting', query: { tab: 'directory' } })
    unmount()

    // 2. 模板已含 variant：开启也不显示提示
    const { unmount: unmountHasVar } = await renderDialog({ subid: 950 }, { TV_RENAME_FORMAT_HAS_VARIANT: true })
    await screen.findByText('大侦探 S10')
    await user.click(screen.getByRole('tab', { name: '进阶' }))
    await user.click(screen.getByLabelText('包含衍生内容'))
    expect(screen.queryByTestId('include-variants-rename-tip')).not.toBeInTheDocument()
    unmountHasVar()

    // 3. 电影订阅：隐藏整个剧集/综艺衍生区（开关、类型选择器与模板提示均不渲染）
    const { unmount: unmountMovie } = await renderDialog({ subid: 951 }, { TV_RENAME_FORMAT_HAS_VARIANT: false })
    await screen.findByText('测试电影')
    await user.click(screen.getByRole('tab', { name: '进阶' }))
    expect(screen.queryByLabelText('包含衍生内容')).not.toBeInTheDocument()
    expect(screen.queryByTestId('include-variant-types-select')).not.toBeInTheDocument()
    expect(screen.queryByTestId('include-variants-rename-tip')).not.toBeInTheDocument()
    unmountMovie()

    // 4. 电影默认订阅规则：同样隐藏剧集/综艺衍生区
    server.use(defaultSubscribeConfigHandler('电影', createSubscribe({ id: 0, type: '电影' })))
    await renderDialog({ default: true, type: '电影' }, { TV_RENAME_FORMAT_HAS_VARIANT: false })
    await screen.findByText('默认订阅规则')
    await user.click(screen.getByRole('tab', { name: '进阶' }))
    expect(screen.queryByLabelText('包含衍生内容')).not.toBeInTheDocument()
    expect(screen.queryByTestId('include-variant-types-select')).not.toBeInTheDocument()
  })

  it('reveals include_variant_types selector when include_variants is enabled, deduplicates case-insensitively without reordering, and emits zero Vuetify duplicate node warnings', async () => {
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const updated = vi.fn()
    const tvSub = createSubscribe({
      id: 952,
      name: '现在就出发',
      type: '电视剧',
      tmdbid: 231620,
      season: 4,
      include_variants: 0,
      include_variant_types: [],
    })
    server.use(
      subscribeDetailsHandler(952, tvSub),
      http.put('/api/v1/subscribe/', async ({ request }) => {
        updated(await request.json())
        return HttpResponse.json({ success: true })
      }),
    )
    useDialogOptions({ tmdbId: 231620 })
    const user = userEvent.setup()

    try {
      await renderDialog({ subid: 952 }, { TV_RENAME_FORMAT_HAS_VARIANT: true })
      await screen.findByText('现在就出发 S04')
      await user.click(screen.getByRole('tab', { name: '进阶' }))

      // 关闭状态隐藏衍生类型选择器
      expect(screen.queryByTestId('include-variant-types-select')).not.toBeInTheDocument()

      // 开启包含衍生内容后展示选择器，依次录入 Plus、Special、Airport，再重复输入 plus / Plus / AIRPORT
      await user.click(screen.getByLabelText('包含衍生内容'))
      const comboboxWrapper = await screen.findByTestId('include-variant-types-select')
      const input = comboboxWrapper.querySelector('input') as HTMLInputElement
      expect(input).toBeTruthy()
      await user.click(input)
      await user.type(input, 'Plus{Enter}Special{Enter}Airport{Enter}plus{Enter}Plus{Enter}AIRPORT{Enter}')

      await user.click(screen.getByRole('button', { name: '保存' }))
      await waitFor(() => expect(updated).toHaveBeenCalledTimes(1))
      const payload = updated.mock.calls[0][0] as Subscribe
      expect(payload.include_variants).toBe(1)
      // 保留首次录入形式与原始顺序，既不并存 plus/Plus，也不将重复回车的 Plus 挪到末尾
      expect(payload.include_variant_types).toEqual(['Plus', 'Special', 'Airport'])

      const allWarnings = [...consoleWarn.mock.calls, ...consoleError.mock.calls].map(args => args.join(' '))
      expect(allWarnings.filter(msg => msg.includes('Multiple nodes with the same ID'))).toEqual([])
    } finally {
      consoleWarn.mockRestore()
      consoleError.mockRestore()
    }
  })
})
