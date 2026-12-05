import type { DownloadingInfo } from '@/api/types'
import DownloadingListView from '@/views/reorganize/DownloadingListView.vue'
import { fireEvent, screen, waitFor } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { downloadingListHandler } from '@tests/support/msw/handlers/download'
import { server } from '@tests/support/msw/server'
import { defineComponent, ref, type PropType, type Ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const refreshMocks = vi.hoisted(() => ({
  registrations: [] as Array<{
    callback: () => Promise<void> | void
    condition: Ref<boolean>
    id: string
    immediate: boolean
    interval: number
    kind: 'conditional' | 'unconditional'
  }>,
}))

vi.mock('@/composables/useBackground', async () => {
  const { computed, onMounted, ref, watch } = await import('vue')

  function register(
    kind: 'conditional' | 'unconditional',
    id: string,
    callback: () => Promise<void> | void,
    condition: Ref<boolean>,
    interval: number,
    immediate: boolean,
  ) {
    refreshMocks.registrations.push({ callback, condition, id, immediate, interval, kind })
    if (kind === 'conditional') {
      onMounted(() => {
        if (condition.value && immediate) void callback()
      })
      watch(condition, active => {
        if (active && immediate) void callback()
      })
    }
    return {
      isActive: ref(condition.value),
      loading: ref(false),
      refresh: callback,
      start: vi.fn(),
      stop: vi.fn(),
    }
  }

  return {
    useBackground: () => ({
      useConditionalDataRefresh: (
        id: string,
        callback: () => Promise<void> | void,
        condition: Ref<boolean>,
        interval: number,
        immediate = true,
      ) => register('conditional', id, callback, condition, interval, immediate),
      useDataRefresh: (id: string, callback: () => Promise<void> | void, interval: number) =>
        register(
          'unconditional',
          id,
          callback,
          computed(() => true),
          interval,
          true,
        ),
    }),
  }
})

const LoadingBannerStub = defineComponent({
  template: '<div data-testid="loading-banner">loading</div>',
})

const NoDataFoundStub = defineComponent({
  template: '<div data-testid="no-data">empty</div>',
})

const DownloadingCardStub = defineComponent({
  props: {
    downloaderName: String,
    info: Object,
  },
  emits: ['remove'],
  template: `
    <article :data-testid="\`download-\${info.hash}\`">
      <span>{{ info.title }}|{{ downloaderName }}</span>
      <button type="button" @click="$emit('remove', info.hash)">remove-{{ info.hash }}</button>
    </article>
  `,
})

const ProgressiveCardGridStub = defineComponent({
  props: {
    getItemKey: {
      type: Function as PropType<(item: DownloadingInfo) => string | undefined>,
      required: true,
    },
    items: {
      type: Array as PropType<DownloadingInfo[]>,
      default: () => [],
    },
  },
  template: `
    <div data-testid="grid">
      <div v-for="item in items" :key="getItemKey(item)" :data-item-key="getItemKey(item)">
        <slot :item="item" />
      </div>
    </div>
  `,
})

function downloading(hash: string, title: string, overrides: Partial<DownloadingInfo> = {}): DownloadingInfo {
  return {
    dlspeed: '2 MiB',
    hash,
    left_time: '1 小时',
    media: { title },
    name: title,
    progress: 20,
    size: 1024,
    state: 'downloading',
    title,
    upspeed: '1 MiB',
    userid: 'tester',
    username: 'tester',
    ...overrides,
  }
}

async function renderList(
  props: { active?: boolean; name?: string } = {},
  options: {
    onRequest?: (url: URL) => void
    response?: DownloadingInfo[] | ((url: URL) => DownloadingInfo[] | Promise<DownloadingInfo[]>)
    status?: number
  } = {},
) {
  server.use(downloadingListHandler(options.response ?? [], options.status ?? 200, options.onRequest))
  return renderWithProviders(DownloadingListView, {
    props: {
      active: props.active ?? true,
      name: props.name ?? 'primary',
    },
    global: {
      stubs: {
        DownloadingCard: DownloadingCardStub,
        LoadingBanner: LoadingBannerStub,
        NoDataFound: NoDataFoundStub,
        ProgressiveCardGrid: ProgressiveCardGridStub,
      },
    },
  })
}

async function runRegisteredRefreshes() {
  const jobsById = new Map(refreshMocks.registrations.map(registration => [registration.id, registration]))
  await Promise.all(
    [...jobsById.values()]
      .filter(registration => registration.condition.value)
      .map(registration => registration.callback()),
  )
}

beforeEach(() => {
  refreshMocks.registrations.length = 0
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('DownloadingListView loading and listing', () => {
  it('queries the selected downloader and shows every task', async () => {
    const requested = vi.fn()
    await renderList(
      { name: 'qb-main' },
      {
        onRequest: requested,
        response: [
          downloading('own-id', 'Own by id', { userid: 'tester', username: 'other' }),
          downloading('', 'Own by name', { userid: 'other', username: 'tester' }),
          downloading('other', 'Other task', { userid: 'other', username: 'other' }),
        ],
      },
    )

    expect(await screen.findByText('Own by id|qb-main')).toBeInTheDocument()
    expect(screen.getByText('Own by name|qb-main')).toBeInTheDocument()
    expect(screen.getByText('Own by id|qb-main').closest('[data-item-key]')).toHaveAttribute('data-item-key', 'own-id')
    expect(screen.getByText('Own by name|qb-main').closest('[data-item-key]')).toHaveAttribute(
      'data-item-key',
      'Own by name',
    )
    expect(screen.getByText('Other task|qb-main')).toBeInTheDocument()
    expect(requested).toHaveBeenCalledOnce()
    expect(requested.mock.calls[0][0].searchParams.get('name')).toBe('qb-main')

    // 删除任务后立即释放网格槽位，无需等待 3 秒轮询
    await fireEvent.click(screen.getByRole('button', { name: 'remove-own-id' }))
    expect(screen.queryByText('Own by id|qb-main')).not.toBeInTheDocument()
    expect(screen.getByText('Other task|qb-main')).toBeInTheDocument()
    expect(requested).toHaveBeenCalledOnce()
  })

  it('replaces the loading state with the successful empty state', async () => {
    let resolveResponse: ((value: DownloadingInfo[]) => void) | undefined
    await renderList(
      {},
      {
        response: () =>
          new Promise<DownloadingInfo[]>(resolve => {
            resolveResponse = resolve
          }),
      },
    )
    expect(screen.getByTestId('loading-banner')).toBeInTheDocument()

    await waitFor(() => expect(resolveResponse).toBeTypeOf('function'))
    resolveResponse?.([])
    expect(await screen.findByTestId('no-data')).toBeInTheDocument()
    expect(screen.queryByTestId('loading-banner')).not.toBeInTheDocument()
  })

  it('does not misrepresent an HTTP failure as a successful empty snapshot and supports retry', async () => {
    await renderList({}, { status: 503 })

    await waitFor(() => expect(screen.getByTestId('downloading-load-error')).toBeInTheDocument())
    expect(screen.queryByTestId('no-data')).not.toBeInTheDocument()
    expect(screen.queryByTestId('loading-banner')).not.toBeInTheDocument()

    // 切回 200 并点击重试按钮后应恢复列表展示
    server.use(downloadingListHandler(() => [downloading('recovered-1', 'Recovered Task')], 200))
    await fireEvent.click(screen.getByRole('button', { name: /重试/ }))
    expect(await screen.findByText('Recovered Task|primary')).toBeInTheDocument()
    expect(screen.queryByTestId('downloading-load-error')).not.toBeInTheDocument()
  })

  it('prevents an in-flight poll response from resurrecting an optimistically removed task', async () => {
    let callIndex = 0
    let resolveInFlightPoll: ((value: DownloadingInfo[]) => void) | undefined

    await renderList(
      { name: 'qb-race' },
      {
        response: () => {
          callIndex += 1
          if (callIndex === 1) {
            return [downloading('hash-a', 'Task A'), downloading('hash-b', 'Task B')]
          }
          if (callIndex === 2) {
            return new Promise<DownloadingInfo[]>(resolve => {
              resolveInFlightPoll = resolve
            })
          }
          return [downloading('hash-b', 'Task B')]
        },
      },
    )

    expect(await screen.findByText('Task A|qb-race')).toBeInTheDocument()
    expect(screen.getByText('Task B|qb-race')).toBeInTheDocument()

    // 发起第 2 次后台轮询（尚未返回），在途期间用户乐观删除 Task A
    const inflightPromise = runRegisteredRefreshes()
    await waitFor(() => expect(resolveInFlightPoll).toBeTypeOf('function'))

    await fireEvent.click(screen.getByRole('button', { name: 'remove-hash-a' }))
    expect(screen.queryByText('Task A|qb-race')).not.toBeInTheDocument()

    // 在途旧轮询返回仍含 Task A 的快照，不应把 Task A 写回页面
    resolveInFlightPoll?.([downloading('hash-a', 'Task A'), downloading('hash-b', 'Task B')])
    await inflightPromise
    expect(screen.queryByText('Task A|qb-race')).not.toBeInTheDocument()
    expect(screen.getByText('Task B|qb-race')).toBeInTheDocument()

    // 下一轮轮询返回真实已删除后的快照，正常刷新
    await runRegisteredRefreshes()
    expect(screen.queryByText('Task A|qb-race')).not.toBeInTheDocument()
    expect(screen.getByText('Task B|qb-race')).toBeInTheDocument()
  })

  it('restores a task when a subsequent authoritative poll still contains the hash (delete failed or re-added)', async () => {
    let serverSnapshot: DownloadingInfo[] = [downloading('hash-x', 'Task X'), downloading('hash-y', 'Task Y')]

    await renderList(
      { name: 'qb-readd' },
      {
        response: () => serverSnapshot,
      },
    )

    expect(await screen.findByText('Task X|qb-readd')).toBeInTheDocument()

    // 本地乐观移除 Task X
    await fireEvent.click(screen.getByRole('button', { name: 'remove-hash-x' }))
    expect(screen.queryByText('Task X|qb-readd')).not.toBeInTheDocument()

    // 下一轮权威轮询（发起于删除之后）仍包含 hash-x（如后端删种失败或用户重下同一 hash）
    await runRegisteredRefreshes()
    expect(await screen.findByText('Task X|qb-readd')).toBeInTheDocument()
    expect(screen.getByText('Task Y|qb-readd')).toBeInTheDocument()

    // 再次真实移除并服务端同步消失后正常消失
    await fireEvent.click(screen.getByRole('button', { name: 'remove-hash-x' }))
    serverSnapshot = [downloading('hash-y', 'Task Y')]
    await runRegisteredRefreshes()
    expect(screen.queryByText('Task X|qb-readd')).not.toBeInTheDocument()
    expect(screen.getByText('Task Y|qb-readd')).toBeInTheDocument()
  })

  it('ignores empty hash removal and stale out-of-order poll responses', async () => {
    let callIndex = 0
    let resolveSlow: ((value: DownloadingInfo[]) => void) | undefined

    await renderList(
      { name: 'qb-stale' },
      {
        response: () => {
          callIndex += 1
          if (callIndex === 1) {
            return [downloading('', 'No Hash Task'), downloading('h1', 'Initial Task')]
          }
          if (callIndex === 2) {
            return new Promise<DownloadingInfo[]>(resolve => {
              resolveSlow = resolve
            })
          }
          return [downloading('h2', 'Fresh Task')]
        },
      },
    )

    expect(await screen.findByText('Initial Task|qb-stale')).toBeInTheDocument()
    // 空 hash 删除直接忽略，不影响当前列表
    await fireEvent.click(screen.getByRole('button', { name: 'remove-' }))
    expect(screen.getByText('No Hash Task|qb-stale')).toBeInTheDocument()

    // 慢请求在途期间新请求率先完成，慢请求晚到时应被丢弃
    const slowPoll = runRegisteredRefreshes()
    await waitFor(() => expect(resolveSlow).toBeTypeOf('function'))
    await runRegisteredRefreshes()
    expect(await screen.findByText('Fresh Task|qb-stale')).toBeInTheDocument()

    resolveSlow?.([downloading('h-old', 'Stale Task')])
    await slowPoll
    expect(screen.queryByText('Stale Task|qb-stale')).not.toBeInTheDocument()
    expect(screen.getByText('Fresh Task|qb-stale')).toBeInTheDocument()
  })
})

describe('DownloadingListView refresh ownership', () => {
  it('uses downloader-scoped identities and refreshes only the active downloader snapshot', async () => {
    const requested = vi.fn()
    const snapshots: Record<string, DownloadingInfo[]> = {
      alpha: [downloading('alpha-old', 'Alpha old')],
      beta: [downloading('beta-old', 'Beta old')],
    }
    server.use(downloadingListHandler(url => snapshots[url.searchParams.get('name') || ''] ?? [], 200, requested))

    const Host = defineComponent({
      components: { DownloadingListView },
      setup() {
        const activeName = ref('alpha')
        return { activeName }
      },
      template: `
        <button type="button" @click="activeName = 'beta'">activate beta</button>
        <DownloadingListView name="alpha" :active="activeName === 'alpha'" />
        <DownloadingListView name="beta" :active="activeName === 'beta'" />
      `,
    })
    await renderWithProviders(Host, {
      global: {
        stubs: {
          DownloadingCard: DownloadingCardStub,
          LoadingBanner: LoadingBannerStub,
          NoDataFound: NoDataFoundStub,
          ProgressiveCardGrid: ProgressiveCardGridStub,
        },
      },
    })

    expect(await screen.findByText('Alpha old|alpha')).toBeInTheDocument()
    expect(await screen.findByText('Beta old|beta')).toBeInTheDocument()
    expect(requested).toHaveBeenCalledTimes(2)
    expect(requested.mock.calls.map(call => call[0].searchParams.get('name')).sort()).toEqual(['alpha', 'beta'])
    snapshots.alpha = [downloading('alpha-new', 'Alpha new')]
    snapshots.beta = [downloading('beta-new', 'Beta new')]

    await runRegisteredRefreshes()

    await waitFor(() => expect(screen.getByText('Alpha new|alpha')).toBeInTheDocument())
    expect(screen.queryByText('Alpha old|alpha')).not.toBeInTheDocument()
    expect(screen.getByText('Beta old|beta')).toBeInTheDocument()
    expect(screen.queryByText('Beta new|beta')).not.toBeInTheDocument()
    expect(requested).toHaveBeenCalledTimes(3)
    expect(requested.mock.calls.filter(call => call[0].searchParams.get('name') === 'alpha')).toHaveLength(2)
    expect(requested.mock.calls.filter(call => call[0].searchParams.get('name') === 'beta')).toHaveLength(1)

    snapshots.alpha = [downloading('alpha-later', 'Alpha later')]
    snapshots.beta = [downloading('beta-activated', 'Beta activated')]
    await fireEvent.click(screen.getByRole('button', { name: 'activate beta' }))

    await waitFor(() => expect(screen.getByText('Beta activated|beta')).toBeInTheDocument())
    expect(requested).toHaveBeenCalledTimes(4)
    expect(requested.mock.calls.filter(call => call[0].searchParams.get('name') === 'alpha')).toHaveLength(2)
    expect(requested.mock.calls.filter(call => call[0].searchParams.get('name') === 'beta')).toHaveLength(2)

    snapshots.beta = [downloading('beta-new', 'Beta new')]
    await runRegisteredRefreshes()

    await waitFor(() => expect(screen.getByText('Beta new|beta')).toBeInTheDocument())
    expect(screen.getByText('Alpha new|alpha')).toBeInTheDocument()
    expect(screen.queryByText('Alpha later|alpha')).not.toBeInTheDocument()
    expect(requested).toHaveBeenCalledTimes(5)
    expect(requested.mock.calls.filter(call => call[0].searchParams.get('name') === 'alpha')).toHaveLength(2)
    expect(requested.mock.calls.filter(call => call[0].searchParams.get('name') === 'beta')).toHaveLength(3)
    expect(refreshMocks.registrations).toEqual([
      expect.objectContaining({
        id: 'downloading-list-alpha',
        immediate: false,
        interval: 3000,
        kind: 'conditional',
      }),
      expect.objectContaining({
        id: 'downloading-list-beta',
        immediate: false,
        interval: 3000,
        kind: 'conditional',
      }),
    ])
  })
})
