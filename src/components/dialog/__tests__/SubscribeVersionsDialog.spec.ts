import type { Subscribe, SubscribeVersionProgress, SubscribeVersionRule } from '@/api/types'
import SubscribeVersionsDialog from '@/components/dialog/SubscribeVersionsDialog.vue'
import DialogCloseBtn from '@/@core/components/DialogCloseBtn.vue'
import { fireEvent, screen, waitFor } from '@testing-library/vue'
import { createSubscribe } from '@tests/support/factories/subscribe'
import { updateSubscribeHandler } from '@tests/support/msw/handlers/subscribe'
import { server } from '@tests/support/msw/server'
import { renderWithProviders } from '@tests/support/render'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}))

vi.mock('vue-toastification', () => ({
  useToast: () => ({ error: mocks.toastError, success: mocks.toastSuccess }),
}))

vi.mock('@/composables/useConfirm', () => ({
  useConfirm: () => mocks.confirm,
}))

function makeRule(
  id: string,
  name: string,
  enabled = true,
  settings: Partial<SubscribeVersionRule['settings']> = {},
): SubscribeVersionRule {
  return { id, name, enabled, settings: { ...settings } as SubscribeVersionRule['settings'] }
}

function makeProgress(overrides: Partial<SubscribeVersionProgress> = {}): SubscribeVersionProgress {
  return { completed: false, episode_priority: {}, ...overrides }
}

async function renderDialog(versionRules: SubscribeVersionRule[], mediaOverrides: Partial<Subscribe> = {}) {
  const events = {
    add: vi.fn(),
    close: vi.fn(),
    save: vi.fn(),
    select: vi.fn(),
  }
  const subscribe = createSubscribe({
    id: 900,
    name: '多版本测试剧',
    type: '电视剧',
    version_mode: 'all',
    version_rules: versionRules,
    ...mediaOverrides,
  })
  const result = await renderWithProviders(SubscribeVersionsDialog, {
    props: {
      modelValue: true,
      subscribe,
      onAdd: events.add,
      onClose: events.close,
      onSave: events.save,
      onSelect: events.select,
    },
    global: {
      components: {
        VDialogCloseBtn: DialogCloseBtn,
      },
    },
  })
  return { ...result, events, subscribe }
}

describe('SubscribeVersionsDialog', () => {
  beforeEach(() => {
    mocks.confirm.mockResolvedValue(true)
  })

  it('shows the loading banner until the subscribe payload arrives', async () => {
    await renderWithProviders(SubscribeVersionsDialog, {
      props: { modelValue: true, subscribe: undefined },
      global: { components: { VDialogCloseBtn: DialogCloseBtn } },
    })

    // VDialog 内容 teleport 到 body,查询需落在 document 上
    expect(document.querySelector('.initial-loading-container')).toBeTruthy()
    expect(document.querySelector('.v-list-item')).toBeNull()
  })

  it('emits select with the version id when a version row is clicked', async () => {
    const { events } = await renderDialog([makeRule('v-a', '桜都'), makeRule('v-b', 'NEST')])

    await fireEvent.click(await screen.findByText('NEST'))

    expect(events.select).toHaveBeenCalledWith('v-b')
  })

  it('emits select when Enter is pressed on a focused row', async () => {
    const { events } = await renderDialog([makeRule('v-a', '桜都'), makeRule('v-b', 'NEST')])

    const row = (await screen.findByText('NEST')).closest('.v-list-item') as HTMLElement
    await fireEvent.keyDown(row, { key: 'Enter' })

    // VListItem 内部已将 Enter 合成为 click:只应触发一次 select,弹窗不得叠开
    expect(events.select).toHaveBeenCalledOnce()
    expect(events.select).toHaveBeenCalledWith('v-b')
  })

  it('renders the two-line row: name, status chip, progress text and progress bar', async () => {
    await renderDialog(
      [
        makeRule('v-a', '桜都', true, { total_episode: 12 }),
        makeRule('v-b', 'NEST', true, { total_episode: 10 }),
        makeRule('v-c', '暂停组', false, { total_episode: 8 }),
      ],
      {
        version_progress: {
          'v-a': makeProgress({ lack_episode: 4, note: [1, 2, 3, 4, 5, 6, 7, 8] }),
          'v-b': makeProgress({ completed: true, lack_episode: 0, note: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] }),
          'v-c': makeProgress({ lack_episode: 5, note: [1, 2, 3] }),
        },
      },
    )

    // 第 1 行:版本名 + 状态 Chip(仅完成/停用展示)，版本名不挂冗余原生 title 避免与编辑提示双气泡
    const nameA = await screen.findByText('桜都')
    expect(nameA).not.toHaveAttribute('title')
    expect(screen.getByText('已完成')).toBeTruthy()
    expect(screen.getByText('已停用')).toBeTruthy()

    // 运行中的版本不出状态 Chip:除完成/停用外没有第三个 chip
    const chips = document.querySelectorAll('.v-list-item .v-chip')
    expect(chips).toHaveLength(2)

    // 第 2 行:进度文案(复用 subscribeProgressTooltip 语义)+ 进度条
    expect(screen.getByText('已下载 8 · 共 12 集')).toBeTruthy()
    expect(screen.getByText('已下载 3 · 共 8 集')).toBeTruthy()
    const bars = screen.getAllByRole('progressbar')
    expect(bars).toHaveLength(3)
    expect(bars[0]).toHaveAttribute('aria-valuenow', '67')
    expect(bars[2]).toHaveAttribute('aria-valuenow', '38')
  })

  it('maps running / completed / disabled states to distinct indicator icons', async () => {
    await renderDialog([makeRule('v-a', '运行组'), makeRule('v-b', '完成组'), makeRule('v-c', '暂停组', false)], {
      version_progress: { 'v-b': makeProgress({ completed: true }) },
    })
    // 图标经 iconify 渲染为 svg,按 SubscribeCard 约定用 data 属性断言状态图标映射
    const stateIcons = Array.from(document.querySelectorAll('.v-list-item__prepend [data-version-state-icon]')).map(
      icon => icon.getAttribute('data-version-state-icon'),
    )
    expect(stateIcons).toEqual(['mdi-rss', 'mdi-check-circle', 'mdi-pause-circle-outline'])
  })

  it('colors progress bars success for running and secondary for disabled versions', async () => {
    await renderDialog(
      [makeRule('v-a', '运行组', true, { total_episode: 12 }), makeRule('v-b', '暂停组', false, { total_episode: 12 })],
      { version_progress: { 'v-a': makeProgress({ lack_episode: 4 }), 'v-b': makeProgress({ lack_episode: 4 }) } },
    )

    const bars = document.querySelectorAll('.v-progress-linear__determinate')
    expect(bars[0].className).toContain('bg-success')
    expect(bars[1].className).toContain('bg-secondary')
  })

  it('shows the completed / total summary in the footer', async () => {
    await renderDialog([makeRule('v-a', '桜都'), makeRule('v-b', 'NEST')], {
      version_progress: { 'v-a': makeProgress({ completed: true }) },
    })

    expect(await screen.findByText('已完成 1 / 2')).toBeTruthy()
  })

  it('shows each version release group and warns when unset', async () => {
    const withGroup = { ...makeRule('v-a', '喵萌'), release_group: '喵萌奶茶屋' }
    await renderDialog([withGroup, makeRule('v-b', '无字幕组版本')])

    expect(await screen.findByText('喵萌奶茶屋')).toBeTruthy()
    const emptyHint = await screen.findByText('未设字幕组，可匹配任意资源')
    expect(emptyHint.className).toContain('subscribe-version-group--empty')
  })

  it('hides the progress line for versions without a server progress entry', async () => {
    await renderDialog(
      [
        makeRule('v-a', '有进度', true, { total_episode: 12 }),
        makeRule('v-new', '新版本', true, { total_episode: 12 }),
      ],
      { version_progress: { 'v-a': makeProgress({ lack_episode: 4, note: [1, 2, 3, 4, 5, 6, 7, 8] }) } },
    )

    expect(await screen.findByText('已下载 8 · 共 12 集')).toBeTruthy()
    // 新版本没有 version_progress 条目:不渲染第二行,避免满格「已下载 Y·共 Y」与运行态图标矛盾
    expect(screen.queryByText('已下载 12 · 共 12 集')).toBeNull()
    expect(document.querySelectorAll('.v-list-item')).toHaveLength(2)
    expect(screen.getAllByRole('progressbar')).toHaveLength(1)
  })

  it('uses recorded episodes when legacy missing counts are out of range', async () => {
    await renderDialog(
      [
        makeRule('v-under', '负数缺失', true, { total_episode: 12 }),
        makeRule('v-over', '超额缺失', true, { total_episode: 12 }),
      ],
      {
        version_progress: {
          'v-under': makeProgress({ lack_episode: -3, note: [1, 1, 2, 0, 13, 'invalid'] }),
          'v-over': makeProgress({ lack_episode: 20 }),
        },
      },
    )

    // 不再让无范围的旧缺集计数伪造完成进度，只统计范围内、去重后的集号。
    expect(await screen.findByText('已下载 2 · 共 12 集')).toBeTruthy()
    expect(screen.getByText('已下载 0 · 共 12 集')).toBeTruthy()
    const bars = screen.getAllByRole('progressbar')
    expect(bars[0]).toHaveAttribute('aria-valuenow', '17')
    expect(bars[1]).toHaveAttribute('aria-valuenow', '0')
  })

  it('uses current automatic totals and known library episodes without truncating stale version settings', async () => {
    await renderDialog([makeRule('v-a', 'ADWeb', true, { total_episode: 25, manual_total_episode: 0 })], {
      total_episode: 37,
      version_progress: {
        'v-a': makeProgress({
          lack_episode: 11,
          note: [26],
          known_episodes: Array.from({ length: 26 }, (_, i) => i + 1),
        }),
      },
    })

    expect(await screen.findByText('已下载 26 · 共 37 集')).toBeTruthy()
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '70')
  })

  it('keeps completed episode counts stable when the parent target grows', async () => {
    const { rerender, subscribe } = await renderDialog([makeRule('v-a', 'ADWeb', true, { total_episode: 0 })], {
      total_episode: 25,
      version_progress: {
        'v-a': makeProgress({
          completed: true,
          lack_episode: 0,
          note: [25],
          known_episodes: Array.from({ length: 25 }, (_, i) => i + 1),
        }),
      },
    })

    expect(await screen.findByText('已下载 25 · 共 25 集')).toBeTruthy()
    await rerender({ subscribe: { ...subscribe, total_episode: 37 } })

    expect(await screen.findByText('已下载 25 · 共 37 集')).toBeTruthy()
    expect(Number(screen.getByRole('progressbar').getAttribute('aria-valuenow'))).toBeCloseTo(68)
  })

  it('keeps a longer automatic version independent of the shorter parent total', async () => {
    await renderDialog(
      [
        makeRule('short', '短分组', true, { total_episode: 12, episode_group: 'short-group', manual_total_episode: 0 }),
        makeRule('long', '长分组', true, { total_episode: 24, episode_group: 'long-group', manual_total_episode: 0 }),
      ],
      {
        total_episode: 12,
        version_progress: {
          short: makeProgress({ note: Array.from({ length: 12 }, (_, i) => i + 1), completed: true }),
          long: makeProgress({ note: Array.from({ length: 12 }, (_, i) => i + 1), lack_episode: 12 }),
        },
      },
    )

    expect(await screen.findByText('已下载 12 · 共 12 集')).toBeTruthy()
    expect(screen.getByText('已下载 12 · 共 24 集')).toBeTruthy()
    expect(screen.getAllByRole('progressbar')[1]).toHaveAttribute('aria-valuenow', '50')
  })

  it.each([
    ['long-group', 0, 30],
    ['old-group', 0, 24],
    ['long-group', 1, 24],
  ])(
    'uses the parsed version total only for the same automatic episode group (%s, %s)',
    async (group, manual, total) => {
      await renderDialog(
        [
          makeRule('long', '独立分组', true, {
            total_episode: 24,
            episode_group: 'long-group',
            manual_total_episode: manual,
          }),
        ],
        {
          total_episode: 12,
          episode_group: 'parent-group',
          version_progress: {
            long: makeProgress({ note: [1, 2], total_episode: 30, episode_group: group }),
          },
        },
      )

      expect(await screen.findByText(`已下载 2 · 共 ${total} 集`)).toBeTruthy()
    },
  )

  it('treats an explicitly cleared episode group as independent of the parent group', async () => {
    await renderDialog([makeRule('v-a', '默认分组', true, { total_episode: 24, episode_group: '' })], {
      total_episode: 12,
      episode_group: 'parent-group',
      version_progress: { 'v-a': makeProgress({ note: [1, 2], total_episode: 30, episode_group: null }) },
    })

    expect(await screen.findByText('已下载 2 · 共 30 集')).toBeTruthy()
  })

  it('restricts progress to the manually configured version range', async () => {
    await renderDialog(
      [makeRule('v-a', 'ADWeb', true, { start_episode: 26, total_episode: 30, manual_total_episode: 1 })],
      {
        total_episode: 37,
        version_progress: {
          'v-a': makeProgress({ note: [26, 31], known_episodes: Array.from({ length: 27 }, (_, i) => i + 1) }),
        },
      },
    )

    expect(await screen.findByText('已下载 27 · 共 30 集')).toBeTruthy()
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '90')
  })

  it.each([
    [[], 11, 37],
    [[12, 13, 14, 15, 16], 16, 53],
    [[1, 11, 12, 12, 13, 14, 15, 16, 31], 16, 53],
  ])('includes episodes before the inherited start with facts %s', async (note, completed, percent) => {
    const { rerender, subscribe } = await renderDialog([makeRule('v-a', '主版本')], {
      start_episode: 12,
      total_episode: 30,
      version_progress: { 'v-a': makeProgress({ note }) },
    })

    expect(await screen.findByText(`已下载 ${completed} · 共 30 集`)).toBeTruthy()
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', String(percent))
    expect(screen.queryByText(/第12集起/)).not.toBeInTheDocument()

    await rerender({ subscribe: { ...subscribe, total_episode: 16 } })
    expect(await screen.findByText(`已下载 ${completed} · 共 16 集`)).toBeTruthy()
  })

  it.each([
    [undefined, 25],
    [0, 37],
  ])('inherits the parent manual flag only when the version flag is %s', async (manualTotal, expectedTotal) => {
    await renderDialog([makeRule('v-a', 'ADWeb', true, { total_episode: 25, manual_total_episode: manualTotal })], {
      total_episode: 37,
      manual_total_episode: 1,
      version_progress: { 'v-a': makeProgress({ note: [1, 2] }) },
    })

    expect(await screen.findByText(`已下载 2 · 共 ${expectedTotal} 集`)).toBeTruthy()
  })

  it.each(['skip_library', 'best_version', 'multiple', 'disabled_sibling'])(
    'ignores shared library snapshots in %s mode',
    async mode => {
      const rule = makeRule('v-a', 'ADWeb', true, { total_episode: 37, best_version: mode === 'best_version' ? 1 : 0 })
      const rules = [rule]
      if (mode === 'multiple' || mode === 'disabled_sibling') rules.push(makeRule('v-b', '其他', mode === 'multiple'))
      await renderDialog(rules, {
        total_episode: 37,
        skip_library_check: mode === 'skip_library' ? 1 : 0,
        version_progress: {
          'v-a': makeProgress({ note: [26], known_episodes: Array.from({ length: 26 }, (_, i) => i + 1) }),
        },
      })

      expect(
        await screen.findByText(mode === 'best_version' ? '已洗版 0 · 已下载 1 · 共 37 集' : '已下载 1 · 共 37 集'),
      ).toBeTruthy()
    },
  )

  it('preserves completed movie progress without requiring television episode facts', async () => {
    await renderDialog([makeRule('v-a', '电影版本', true, { total_episode: 1 })], {
      type: '电影',
      version_progress: { 'v-a': makeProgress({ completed: true, lack_episode: 0 }) },
    })

    expect(await screen.findByText('已下载 1 · 共 1 集')).toBeTruthy()
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100')
  })

  it('offers an inline add-version button in the empty state', async () => {
    const { events } = await renderDialog([])

    expect(await screen.findByText('暂无订阅版本')).toBeTruthy()
    const buttons = screen.getAllByRole('button', { name: '新增版本' })
    expect(buttons.length).toBeGreaterThanOrEqual(2)

    await fireEvent.click(buttons[0])

    expect(events.add).toHaveBeenCalledOnce()
  })

  it('renders a passive chevron that selects the row like any other row area', async () => {
    const { events } = await renderDialog([makeRule('v-a', '桜都')])

    const chevron = document.querySelector('.v-list-item__append .text-disabled svg')
    expect(chevron).toBeTruthy()

    await fireEvent.click(chevron as Element)

    expect(events.select).toHaveBeenCalledWith('v-a')
  })

  it('emits add from the add-version action', async () => {
    const { events } = await renderDialog([makeRule('v-a', '默认版本')])

    await fireEvent.click(screen.getByRole('button', { name: '新增版本' }))

    expect(events.add).toHaveBeenCalledOnce()
  })

  it('persists a disabled version immediately and notifies the parent', async () => {
    const updated = vi.fn()
    server.use(updateSubscribeHandler({ success: true }, 200, updated))
    const { events } = await renderDialog([makeRule('v-a', '桜都'), makeRule('v-b', 'NEST')])

    // 启停是行尾图标按钮；停用第二个版本（NEST）
    const toggles = await screen.findAllByRole('button', { name: '暂停' })
    await fireEvent.click(toggles[1])

    await waitFor(() => expect(updated).toHaveBeenCalledOnce())
    const payload = updated.mock.calls[0][0] as { version_rules: SubscribeVersionRule[]; version_mode: string }
    expect(payload.version_mode).toBe('all')
    expect(payload.version_rules.map(rule => [rule.id, rule.enabled])).toEqual([
      ['v-a', true],
      ['v-b', false],
    ])
    await waitFor(() => expect(events.save).toHaveBeenCalledOnce())
  })

  it('does not emit select when the toggle or delete buttons are clicked', async () => {
    const updated = vi.fn()
    server.use(updateSubscribeHandler({ success: true }, 200, updated))
    const { events } = await renderDialog([makeRule('v-a', '桜都'), makeRule('v-b', 'NEST')])

    await fireEvent.click((await screen.findAllByRole('button', { name: '暂停' }))[0])
    await waitFor(() => expect(updated).toHaveBeenCalledOnce())
    expect(events.select).not.toHaveBeenCalled()

    await fireEvent.click((await screen.findAllByRole('button', { name: '删除版本' }))[0])
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalled())
    expect(events.select).not.toHaveBeenCalled()
  })

  it('disables every action while a toggle is being persisted', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>(resolve => {
      release = resolve
    })
    server.use(
      updateSubscribeHandler({ success: true }, 200, async () => {
        await gate
      }),
    )
    const { events } = await renderDialog([makeRule('v-a', '桜都'), makeRule('v-b', 'NEST')])

    await fireEvent.click((await screen.findAllByRole('button', { name: '暂停' }))[0])

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '新增版本' })).toBeDisabled()
    })
    for (const button of screen.getAllByRole('button', { name: '暂停' })) expect(button).toBeDisabled()
    for (const button of screen.getAllByRole('button', { name: '删除版本' })) expect(button).toBeDisabled()
    expect(document.querySelector('.v-card > .v-progress-linear.v-progress-linear--absolute')).toBeTruthy()

    // pointer-events 挡不住键盘 Enter:saving 期间 select/add 由守卫拦截
    const row = (await screen.findByText('NEST')).closest('.v-list-item') as HTMLElement
    await fireEvent.keyDown(row, { key: 'Enter' })
    expect(events.select).not.toHaveBeenCalled()
    expect(events.add).not.toHaveBeenCalled()

    release()
  })

  it('keeps versions unchanged and reports the error when persisting fails', async () => {
    const updated = vi.fn()
    server.use(updateSubscribeHandler({ message: '后端拒绝', success: false }, 200, updated))
    const { events } = await renderDialog([makeRule('v-a', '桜都'), makeRule('v-b', 'NEST')])

    await fireEvent.click((await screen.findAllByRole('button', { name: '暂停' }))[0])

    await waitFor(() => expect(updated).toHaveBeenCalledOnce())
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('后端拒绝'))
    // 失败时本地版本数组不回写、不通知父级刷新:两行仍在且保持启用态
    expect(events.save).not.toHaveBeenCalled()
    expect(document.querySelectorAll('.v-list-item')).toHaveLength(2)
    expect(screen.getAllByRole('button', { name: '暂停' })).toHaveLength(2)
  })

  it('blocks deleting the last remaining version', async () => {
    const updated = vi.fn()
    server.use(updateSubscribeHandler({ success: true }, 200, updated))
    await renderDialog([makeRule('v-a', '默认版本')])

    await fireEvent.click(screen.getByRole('button', { name: '删除版本' }))

    expect(mocks.toastError).toHaveBeenCalledWith('至少保留一个版本')
    expect(mocks.confirm).not.toHaveBeenCalled()
    expect(updated).not.toHaveBeenCalled()
  })

  it('deletes a version after confirmation without touching download data', async () => {
    const updated = vi.fn()
    server.use(updateSubscribeHandler({ success: true }, 200, updated))
    const { events } = await renderDialog([makeRule('v-a', '桜都'), makeRule('v-b', 'NEST')])

    await fireEvent.click((await screen.findAllByRole('button', { name: '删除版本' }))[0])

    expect(mocks.confirm).toHaveBeenCalledOnce()
    await waitFor(() => expect(updated).toHaveBeenCalledOnce())
    const payload = updated.mock.calls[0][0] as { version_rules: SubscribeVersionRule[] }
    expect(payload.version_rules.map(rule => rule.id)).toEqual(['v-b'])
    await waitFor(() => expect(events.save).toHaveBeenCalledOnce())
  })

  it('does not persist when the delete confirmation is cancelled', async () => {
    mocks.confirm.mockResolvedValue(false)
    const updated = vi.fn()
    server.use(updateSubscribeHandler({ success: true }, 200, updated))
    await renderDialog([makeRule('v-a', '桜都'), makeRule('v-b', 'NEST')])

    await fireEvent.click((await screen.findAllByRole('button', { name: '删除版本' }))[0])

    await waitFor(() => expect(mocks.confirm).toHaveBeenCalled())
    expect(updated).not.toHaveBeenCalled()
  })

  it('syncs local subscribe copy across sequential mutations without sending stale parent fields', async () => {
    const payloads: Record<string, unknown>[] = []
    server.use(
      updateSubscribeHandler({ success: true }, 200, payload => {
        payloads.push(payload as Record<string, unknown>)
      }),
    )
    await renderDialog([makeRule('v-a', '桜都'), makeRule('v-b', 'NEST'), makeRule('v-c', '喵萌')], {
      sites: [1, 2],
      total_episode: 12,
    })

    // 第一次操作：停用 v-b
    await fireEvent.click((await screen.findAllByRole('button', { name: '暂停' }))[1])
    await waitFor(() => expect(payloads).toHaveLength(1))

    // 第二次操作（弹窗未关闭、props.subscribe 仍是旧快照）：删除 v-c，应保留 v-b 已停用且不携带陈旧顶层字段
    await fireEvent.click((await screen.findAllByRole('button', { name: '删除版本' }))[2])
    await waitFor(() => expect(payloads).toHaveLength(2))

    expect(payloads[0]).not.toHaveProperty('total_episode')
    expect(payloads[0]).not.toHaveProperty('sites')
    expect(payloads[1]).toEqual({
      id: 900,
      version_mode: 'all',
      version_rules: [
        expect.objectContaining({ id: 'v-a', enabled: true }),
        expect.objectContaining({ id: 'v-b', enabled: false }),
      ],
    })
  })

  it('shows wash badge and counts episode_priority == 100 for best_version rules instead of full 12/12 bar', async () => {
    await renderDialog(
      [
        makeRule('v-wash', '洗版组', true, {
          best_version: 1,
          best_version_full: 0,
          total_episode: 12,
        }),
      ],
      {
        version_progress: {
          'v-wash': makeProgress({
            completed: false,
            episode_priority: { '1': 100, '2': 100, '3': 100, '4': 50 },
            note: Array.from({ length: 12 }, (_, i) => i + 1),
          }),
        },
      },
    )

    expect(await screen.findByText('洗版')).toBeTruthy()
    expect(screen.getByText('已洗版 3 · 已下载 12 · 共 12 集')).toBeTruthy()
    const progress = screen.getByRole('progressbar')
    expect(progress).toHaveAttribute('aria-valuenow', '25')
    expect(progress.querySelector('.v-progress-linear__buffer')).toHaveStyle({ width: '100%' })
  })

  it('locks concurrent delete confirmations and guards against deleting the last remaining version', async () => {
    let resolveConfirm!: (value: boolean) => void
    mocks.confirm.mockImplementationOnce(
      () =>
        new Promise<boolean>(resolve => {
          resolveConfirm = resolve
        }),
    )
    const updated = vi.fn()
    server.use(updateSubscribeHandler({ success: true }, 200, updated))
    const { rerender, subscribe } = await renderDialog([makeRule('v-a', '版本A'), makeRule('v-b', '版本B')])

    const deleteBtns = await screen.findAllByRole('button', { name: '删除版本' })
    await fireEvent.click(deleteBtns[0])

    // 确认框挂起期间，另一个删除按钮应已被锁禁，强行触发点击也不会弹出第二个确认框
    expect(deleteBtns[1]).toBeDisabled()
    deleteBtns[1].removeAttribute('disabled')
    await fireEvent.click(deleteBtns[1])
    expect(mocks.confirm).toHaveBeenCalledOnce()

    // 模拟在确认框等待期间，列表因外部同步已缩减为仅剩 1 个版本
    await rerender({ subscribe: { ...subscribe, version_rules: [makeRule('v-a', '版本A')] } })

    // 即使用户点击确认，二次剩余数量守卫也必须阻断删空最后一个版本
    resolveConfirm(true)
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('至少保留一个版本'))
    expect(updated).not.toHaveBeenCalled()
  })

  it('scopes the edit tooltip to the version main block so append action buttons do not nest tooltips', async () => {
    await renderDialog([makeRule('v-a', '独立主区版本')])

    const mainBlock = document.querySelector('.subscribe-version-main') as HTMLElement
    const pauseBtn = await screen.findByRole('button', { name: '暂停' })
    const deleteBtn = screen.getByRole('button', { name: '删除版本' })

    expect(mainBlock).not.toBeNull()
    expect(mainBlock.contains(pauseBtn)).toBe(false)
    expect(mainBlock.contains(deleteBtn)).toBe(false)

    await fireEvent.mouseEnter(mainBlock)
    expect(await screen.findByText('编辑此版本')).toBeInTheDocument()
  })
})
