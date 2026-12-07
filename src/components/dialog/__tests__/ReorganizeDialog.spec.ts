import api from '@/api'
import type { ApiResponse, FileItem, StorageConf, TransferDirectoryConf } from '@/api/types'
import ReorganizeDialog from '@/components/dialog/ReorganizeDialog.vue'
import { fireEvent, screen, waitFor } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { server } from '@tests/support/msw/server'
import { renderWithProviders } from '@tests/support/render'
import { HttpResponse, http } from 'msw'
import { defineComponent, h, type PropType } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const API_BASE_URL = 'http://localhost/api/v1/'
let initializationRequestCount = 0

const mocks = vi.hoisted(() => ({
  progressControllers: [] as Array<{
    active: unknown
    handler: (event: MessageEvent) => void
    key: string
    start: ReturnType<typeof vi.fn>
    stop: ReturnType<typeof vi.fn>
    url: string
  }>,
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  toastWarning: vi.fn(),
}))

vi.mock('@/composables/useBackground', () => ({
  useBackground: () => ({
    useProgressSSE: (url: string, handler: (event: MessageEvent) => void, key: string, active: unknown) => {
      const controller = {
        active,
        handler,
        key,
        start: vi.fn(),
        stop: vi.fn(),
        url,
      }
      mocks.progressControllers.push(controller)
      return controller
    },
  }),
}))

vi.mock('vue-toastification', () => ({
  useToast: () => ({
    error: mocks.toastError,
    success: mocks.toastSuccess,
    warning: mocks.toastWarning,
  }),
}))

const DialogStub = defineComponent({
  name: 'VDialog',
  props: {
    modelValue: { type: Boolean, default: true },
    persistent: { type: Boolean, default: false },
  },
  setup(props, { slots }) {
    return () =>
      props.modelValue
        ? h('div', { 'data-persistent': String(props.persistent), role: 'dialog' }, slots.default?.())
        : null
  },
})

type SelectItem = string | number | { title: string; value: unknown }

const SelectStub = defineComponent({
  name: 'NativeSelectStub',
  props: {
    items: { type: Array as PropType<SelectItem[]>, default: () => [] },
    label: String,
    modelModifiers: { type: Object as PropType<Record<string, boolean>>, default: () => ({}) },
    modelValue: { default: null },
  },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    const itemLabel = (item: SelectItem) => (typeof item === 'object' ? item.title : String(item))
    const itemValue = (item: SelectItem) => (typeof item === 'object' ? item.value : item)

    return () => {
      const selectedIndex = props.items.findIndex(item => itemValue(item) === props.modelValue)
      return h('label', [
        props.label,
        h(
          'select',
          {
            'aria-label': props.label,
            'onChange': (event: Event) => {
              const index = Number((event.target as HTMLSelectElement).value)
              const value = itemValue(props.items[index])
              emit('update:modelValue', props.modelModifiers.number ? Number(value) : value)
            },
            'value': selectedIndex >= 0 ? String(selectedIndex) : '',
          },
          props.items.map((item, index) =>
            h('option', { key: `${itemLabel(item)}-${index}`, value: String(index) }, itemLabel(item)),
          ),
        ),
      ])
    }
  },
})

const TextFieldStub = defineComponent({
  name: 'NativeTextFieldStub',
  props: {
    appendInnerIcon: String,
    disabled: Boolean,
    label: String,
    modelModifiers: { type: Object as PropType<Record<string, boolean>>, default: () => ({}) },
    modelValue: { default: '' },
  },
  emits: ['click:append-inner', 'update:modelValue'],
  setup(props, { emit, slots }) {
    return () =>
      h('label', [
        props.label,
        h('input', {
          'aria-label': props.label,
          'disabled': props.disabled,
          'onInput': (event: Event) => {
            const value = (event.target as HTMLInputElement).value
            emit('update:modelValue', props.modelModifiers.number ? Number(value) : value)
          },
          'value': props.modelValue ?? '',
        }),
        props.appendInnerIcon
          ? h(
              'button',
              {
                disabled: props.disabled,
                onClick: () => emit('click:append-inner'),
                type: 'button',
              },
              '查询媒体编号',
            )
          : null,
        slots['append-inner']?.(),
      ])
  },
})

const SwitchStub = defineComponent({
  name: 'NativeSwitchStub',
  props: {
    label: String,
    modelValue: { type: Boolean, default: false },
  },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    return () =>
      h('label', [
        h('input', {
          'aria-label': props.label,
          'checked': props.modelValue,
          'onChange': (event: Event) => emit('update:modelValue', (event.target as HTMLInputElement).checked),
          'type': 'checkbox',
        }),
        props.label,
      ])
  },
})

const IconButtonStub = defineComponent({
  name: 'IconBtn',
  props: {
    disabled: Boolean,
    icon: String,
  },
  emits: ['click'],
  setup(props, { emit }) {
    return () =>
      h(
        'button',
        {
          'aria-label': props.icon,
          disabled: props.disabled,
          onClick: (event: MouseEvent) => emit('click', event),
          type: 'button',
        },
        props.icon,
      )
  },
})

const DialogCloseButtonStub = defineComponent({
  name: 'VDialogCloseBtn',
  props: { disabled: Boolean },
  emits: ['click'],
  setup(props, { emit }) {
    return () =>
      h('button', { disabled: props.disabled, onClick: () => !props.disabled && emit('click'), type: 'button' }, '关闭')
  },
})

const TooltipStub = defineComponent({
  name: 'VTooltip',
  setup(_props, { slots }) {
    return () => h('span', [slots.activator?.({ props: {} }), slots.default?.()])
  },
})

const ProgressDialogStub = defineComponent({
  name: 'ProgressDialog',
  props: {
    text: String,
    value: Number,
  },
  setup(props) {
    return () => h('div', { 'data-testid': 'transfer-progress' }, `${props.text}:${props.value}`)
  },
})

const MediaIdSelectorStub = defineComponent({
  name: 'MediaIdSelector',
  emits: ['close', 'select', 'update:modelValue'],
  setup(_props, { emit }) {
    return () =>
      h(
        'button',
        {
          onClick: () => {
            emit('update:modelValue', '600')
            emit('select', { type: 'tv' })
            emit('close')
          },
          type: 'button',
        },
        '选择电视剧',
      )
  },
})

function createFileItem(overrides: Partial<FileItem> = {}): FileItem {
  return {
    name: 'Movie.mkv',
    path: '/downloads/Movie.mkv',
    storage: 'local',
    type: 'file',
    ...overrides,
  }
}

function createDeferred<T>() {
  let reject!: (reason?: unknown) => void
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, reject, resolve }
}

function publicSettingHandlers({
  directories = [],
  episodeRules = [],
  historyCount = 0,
  storages = [],
}: {
  directories?: TransferDirectoryConf[]
  episodeRules?: unknown[]
  historyCount?: number
  storages?: StorageConf[]
} = {}) {
  return [
    http.get(new URL('system/setting/public/Directories', API_BASE_URL).href, () => {
      initializationRequestCount += 1
      return HttpResponse.json({ data: { value: directories }, success: true })
    }),
    http.get(new URL('system/setting/public/Storages', API_BASE_URL).href, () => {
      initializationRequestCount += 1
      return HttpResponse.json({ data: { value: storages }, success: true })
    }),
    http.get(new URL('system/setting/public/EpisodeFormatRuleTable', API_BASE_URL).href, () => {
      initializationRequestCount += 1
      return HttpResponse.json({ data: { value: episodeRules }, success: true })
    }),
    http.post(new URL('transfer/manual/history', API_BASE_URL).href, () => {
      initializationRequestCount += 1
      return HttpResponse.json({
        data: { history_count: historyCount, reorganize: historyCount > 0 },
        success: true,
      })
    }),
  ]
}

async function renderDialog({
  directories = [],
  episodeRules = [],
  historyCount = 0,
  items,
  logids,
  onClose = vi.fn(),
  onDone = vi.fn(),
  storages = [],
}: {
  directories?: TransferDirectoryConf[]
  episodeRules?: unknown[]
  historyCount?: number
  items?: FileItem[]
  logids?: number[]
  onClose?: () => void
  onDone?: () => void
  storages?: StorageConf[]
} = {}) {
  const resolvedItems = items ?? (logids?.length ? [] : [createFileItem()])
  server.use(...publicSettingHandlers({ directories, episodeRules, historyCount, storages }))
  const result = await renderWithProviders(ReorganizeDialog, {
    global: {
      stubs: {
        IconBtn: IconButtonStub,
        MediaIdSelector: MediaIdSelectorStub,
        ProgressDialog: ProgressDialogStub,
        VCombobox: SelectStub,
        VDialog: DialogStub,
        VDialogCloseBtn: DialogCloseButtonStub,
        VSelect: SelectStub,
        VSwitch: SwitchStub,
        VTextField: TextFieldStub,
        VTooltip: TooltipStub,
      },
    },
    initialState: {
      globalSettings: {
        data: {
          RECOGNIZE_SOURCE: 'themoviedb',
        },
      },
    },
    props: {
      items: resolvedItems,
      logids,
      modelValue: true,
      onClose,
      onDone,
    },
  })

  await waitFor(() => {
    expect(screen.getByRole('button', { name: /立即整理|重新整理/ })).toBeInTheDocument()
  })
  await waitFor(() => {
    expect(initializationRequestCount).toBe(logids?.length || !resolvedItems.length ? 3 : 4)
  })

  return { ...result, onClose, onDone }
}

function previewResponse(
  items: Array<{
    apply_words?: string[]
    content_variant?: string | null
    episode?: number
    episode_end?: number
    message?: string
    org_string?: string
    season?: number
    source: string
    success: boolean
    target: string
    title?: string
    type?: string
  }>,
  message = '',
) {
  return {
    data: {
      items,
      message,
      summary: {
        failed: items.filter(item => !item.success).length,
        success: items.filter(item => item.success).length,
        total: items.length,
      },
    },
    success: true,
  }
}

async function selectOption(label: string, index: number) {
  await fireEvent.change(screen.getByLabelText(label), { target: { value: String(index) } })
}

describe('ReorganizeDialog submission safety', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    initializationRequestCount = 0
    mocks.progressControllers.length = 0
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  it('keeps the dialog open when the backend reports a business failure', async () => {
    server.use(
      http.post(new URL('transfer/manual', API_BASE_URL).href, () =>
        HttpResponse.json({ message: '整理失败', success: false }),
      ),
    )
    const user = userEvent.setup()
    const { onDone } = await renderDialog()

    await user.click(screen.getByRole('button', { name: '立即整理' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('整理失败'))
    expect(onDone).not.toHaveBeenCalled()
  })

  it('shows a fallback error when a business failure has no message', async () => {
    server.use(http.post(new URL('transfer/manual', API_BASE_URL).href, () => HttpResponse.json({ success: false })))
    const user = userEvent.setup()
    const { onDone } = await renderDialog()

    await user.click(screen.getByRole('button', { name: '立即整理' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('整理请求失败'))
    expect(onDone).not.toHaveBeenCalled()
  })

  it('keeps the dialog open when the transfer request fails over HTTP', async () => {
    server.use(
      http.post(new URL('transfer/manual', API_BASE_URL).href, () =>
        HttpResponse.json({ detail: 'server error' }, { status: 500 }),
      ),
    )
    const user = userEvent.setup()
    const { onDone } = await renderDialog()

    await user.click(screen.getByRole('button', { name: '立即整理' }))

    await waitFor(() => expect(screen.queryByTestId('transfer-progress')).not.toBeInTheDocument())
    expect(onDone).not.toHaveBeenCalled()
    expect(mocks.toastError).toHaveBeenCalledTimes(1)
  })

  it('coalesces repeated submit clicks while a transfer request is pending', async () => {
    const response = createDeferred<ApiResponse>()
    let requestCount = 0
    server.use(
      http.post(new URL('transfer/manual', API_BASE_URL).href, async () => {
        requestCount += 1
        return HttpResponse.json(await response.promise)
      }),
    )
    const { onDone } = await renderDialog()
    const submitButton = screen.getByRole('button', { name: '立即整理' })

    await fireEvent.click(submitButton)
    await fireEvent.click(submitButton)

    await waitFor(() => expect(requestCount).toBe(1))
    response.resolve({ data: undefined, success: true })
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
  })

  it('disables closing while a transfer request is pending', async () => {
    const response = createDeferred<ApiResponse>()
    server.use(
      http.post(new URL('transfer/manual', API_BASE_URL).href, async () => HttpResponse.json(await response.promise)),
    )
    const { onClose } = await renderDialog()
    const closeButton = screen.getByRole('button', { name: '关闭' })

    await fireEvent.click(screen.getByRole('button', { name: '立即整理' }))
    await waitFor(() => expect(closeButton).toBeDisabled())
    await fireEvent.click(closeButton)
    expect(onClose).not.toHaveBeenCalled()

    response.resolve({ data: undefined, success: true })
    await waitFor(() => expect(closeButton).toBeEnabled())
  })

  it('does not submit or finish when log ids and file items are both empty', async () => {
    let requestCount = 0
    server.use(
      http.post(new URL('transfer/manual', API_BASE_URL).href, () => {
        requestCount += 1
        return HttpResponse.json({ success: true })
      }),
    )
    const user = userEvent.setup()
    const { onDone } = await renderDialog({ items: [], logids: [] })

    await user.click(screen.getByRole('button', { name: '立即整理' }))

    expect(requestCount).toBe(0)
    expect(onDone).not.toHaveBeenCalled()
  })
})

describe('ReorganizeDialog payloads and lifecycle', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    initializationRequestCount = 0
    mocks.progressControllers.length = 0
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  it('deduplicates selected files and submits nullable automatic target fields in one background request', async () => {
    const bodies: unknown[] = []
    const backgrounds: string[] = []
    const first = createFileItem({ name: 'Episode 1.mkv', path: '/downloads/Episode 1.mkv' })
    const second = createFileItem({ name: 'Episode 2.mkv', path: '/downloads/Episode 2.mkv' })
    server.use(
      http.post(new URL('transfer/manual', API_BASE_URL).href, async ({ request }) => {
        bodies.push(await request.json())
        backgrounds.push(new URL(request.url).searchParams.get('background') ?? '')
        return HttpResponse.json({ success: true })
      }),
    )
    const user = userEvent.setup()
    const { onDone } = await renderDialog({ items: [first, first, second] })

    await user.click(screen.getByRole('button', { name: '加入整理队列' }))

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
    expect(backgrounds).toEqual(['true'])
    expect(bodies).toEqual([
      expect.objectContaining({
        episode_group: null,
        fileitems: [first, second],
        media_id: null,
        media_source: 'themoviedb',
        target_path: null,
        target_storage: null,
        transfer_type: null,
      }),
    ])
    expect(bodies[0]).not.toHaveProperty('fileitem')
    expect(mocks.progressControllers).toHaveLength(0)
    expect(mocks.toastSuccess).toHaveBeenCalledWith('文件 共 2 项 已加入整理队列！')
  })

  it('submits mixed file and directory items separately and rotates synchronous progress streams', async () => {
    const bodies: unknown[] = []
    const directory = createFileItem({ name: 'Series', path: '/downloads/Series', type: 'dir' })
    const file = createFileItem({ name: 'Movie.mkv', path: '/downloads/Movie.mkv' })
    server.use(
      http.post(new URL('transfer/manual', API_BASE_URL).href, async ({ request }) => {
        bodies.push(await request.json())
        return HttpResponse.json({ success: true })
      }),
    )
    const user = userEvent.setup()
    const { onDone } = await renderDialog({ items: [directory, file] })

    await user.click(screen.getByRole('button', { name: '立即整理' }))

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
    expect(bodies).toEqual([
      expect.objectContaining({ fileitem: directory, logid: 0 }),
      expect.objectContaining({ fileitem: file, logid: 0 }),
    ])
    expect(mocks.progressControllers).toHaveLength(2)
    expect(mocks.progressControllers[0].key).toBe('reorganize-progress-filetransfer')
    expect(mocks.progressControllers[0].start).toHaveBeenCalledTimes(1)
    expect(mocks.progressControllers[0].stop).toHaveBeenCalledTimes(1)
    expect(mocks.progressControllers[1].start).toHaveBeenCalledTimes(1)
    expect(mocks.progressControllers[1].stop).toHaveBeenCalledTimes(1)
  })

  it('submits all historical records in one request with reorganize semantics', async () => {
    const bodies: unknown[] = []
    server.use(
      http.post(new URL('transfer/manual', API_BASE_URL).href, async ({ request }) => {
        bodies.push(await request.json())
        return HttpResponse.json({ success: true })
      }),
    )
    const user = userEvent.setup()
    const { onDone } = await renderDialog({ logids: [41, 42] })

    expect(screen.getByRole('button', { name: '重新整理' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '加入整理队列' }))

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
    expect(bodies).toEqual([
      expect.objectContaining({
        fileitem: {},
        from_history: false,
        logid: 0,
        logids: [41, 42],
        reorganize: true,
        target_path: null,
        target_storage: null,
      }),
    ])
    expect(mocks.toastSuccess).toHaveBeenCalledTimes(1)
    expect(mocks.toastSuccess).toHaveBeenCalledWith('历史记录 41、42 已加入整理队列！')
  })

  it('keeps the dialog open and reports the failure when the batched history request fails', async () => {
    let requestCount = 0
    server.use(
      http.post(new URL('transfer/manual', API_BASE_URL).href, () => {
        requestCount += 1
        return HttpResponse.json({ message: '整理记录不存在，ID：42', success: false })
      }),
    )
    const user = userEvent.setup()
    const { onDone } = await renderDialog({ logids: [41, 42] })

    await user.click(screen.getByRole('button', { name: '加入整理队列' }))

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('整理记录不存在，ID：42'))
    expect(requestCount).toBe(1)
    expect(onDone).not.toHaveBeenCalled()
  })

  it('updates synchronous progress from SSE and always stops it after success', async () => {
    const response = createDeferred<ApiResponse>()
    let payload: unknown
    server.use(
      http.post(new URL('transfer/manual', API_BASE_URL).href, async ({ request }) => {
        payload = await request.json()
        return HttpResponse.json(await response.promise)
      }),
    )
    const { onDone } = await renderDialog()

    await fireEvent.click(screen.getByRole('button', { name: '立即整理' }))
    await waitFor(() => expect(mocks.progressControllers).toHaveLength(1))
    mocks.progressControllers[0].handler(
      new MessageEvent('message', {
        data: JSON.stringify({ text: 'fallback', text_i18n: '正在写入媒体库', value: 65 }),
      }),
    )
    await waitFor(() => expect(screen.getByTestId('transfer-progress')).toHaveTextContent('正在写入媒体库:65'))

    response.resolve({ data: undefined, success: true })
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
    expect(payload).toEqual(
      expect.objectContaining({
        fileitems: [expect.objectContaining({ path: '/downloads/Movie.mkv' })],
        target_path: null,
        target_storage: null,
      }),
    )
    expect(mocks.progressControllers[0].stop).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('transfer-progress')).not.toBeInTheDocument()
  })

  it('stops the active progress stream when unmounted during a request', async () => {
    const response = createDeferred<ApiResponse>()
    const requestCompleted = createDeferred<void>()
    server.use(
      http.post(new URL('transfer/manual', API_BASE_URL).href, async () => {
        const body = await response.promise
        requestCompleted.resolve()
        return HttpResponse.json(body)
      }),
    )
    const { unmount } = await renderDialog()

    await fireEvent.click(screen.getByRole('button', { name: '立即整理' }))
    await waitFor(() => expect(mocks.progressControllers).toHaveLength(1))
    unmount()

    expect(mocks.progressControllers[0].stop).toHaveBeenCalledTimes(1)
    response.resolve({ data: undefined, success: true })
    await requestCompleted.promise
    await new Promise(resolve => setTimeout(resolve, 0))
  })

  it('applies a configured library target and can reset every derived field back to automatic', async () => {
    const bodies: unknown[] = []
    const directory: TransferDirectoryConf = {
      library_category_folder: true,
      library_path: '/library/tv',
      library_storage: 'rclone',
      library_type_folder: true,
      name: '电视剧目录',
      priority: 1,
      scraping: true,
      storage: 'local',
      transfer_type: 'copy',
    }
    server.use(
      http.post(new URL('transfer/manual', API_BASE_URL).href, async ({ request }) => {
        bodies.push(await request.json())
        return HttpResponse.json({ success: true })
      }),
    )
    const user = userEvent.setup()
    await renderDialog({
      directories: [directory],
      storages: [{ name: '远程存储', type: 'rclone' }],
    })

    expect(screen.getByRole('option', { name: '远程存储' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: '电视剧目录 (/library/tv)' })).toBeInTheDocument()
    await selectOption('目的路径', 1)
    await user.click(screen.getByRole('button', { name: '加入整理队列' }))
    await waitFor(() => expect(bodies).toHaveLength(1))

    expect(bodies[0]).toEqual(
      expect.objectContaining({
        library_category_folder: true,
        library_type_folder: true,
        scrape: true,
        target_path: '/library/tv',
        target_storage: 'rclone',
        transfer_type: 'copy',
      }),
    )

    await selectOption('目的路径', 0)
    await user.click(screen.getByRole('button', { name: '加入整理队列' }))
    await waitFor(() => expect(bodies).toHaveLength(2))
    expect(bodies[1]).toEqual(
      expect.objectContaining({
        library_category_folder: null,
        library_type_folder: null,
        scrape: null,
        target_path: null,
        target_storage: null,
        transfer_type: null,
      }),
    )
  })

  it('submits media selection, episode group, episode formatting, and folder options from the form', async () => {
    const bodies: unknown[] = []
    server.use(
      http.get(new URL('media/groups/600', API_BASE_URL).href, () =>
        HttpResponse.json([{ episode_count: 12, group_count: 1, id: 'group-1', name: '播出顺序' }]),
      ),
      http.post(new URL('transfer/manual', API_BASE_URL).href, async ({ request }) => {
        bodies.push(await request.json())
        return HttpResponse.json({ success: true })
      }),
    )
    const user = userEvent.setup()
    await renderDialog()

    await selectOption('类型', 2)
    await user.click(screen.getByRole('button', { name: '查询媒体编号' }))
    await user.click(screen.getByRole('button', { name: '选择电视剧' }))
    await waitFor(() => expect(screen.getByRole('option', { name: '播出顺序' })).toBeInTheDocument())
    await selectOption('剧集组', 1)
    await selectOption('季', 2)
    await fireEvent.input(screen.getByLabelText('集'), { target: { value: '1-3' } })
    await fireEvent.input(screen.getByLabelText('集数定位'), { target: { value: '{season_episode}' } })
    await fireEvent.input(screen.getByLabelText('集数偏移'), { target: { value: 'EP+1' } })
    await fireEvent.input(screen.getByLabelText('指定Part'), { target: { value: 'part2' } })
    await fireEvent.input(screen.getByLabelText('最小文件大小（MB）'), { target: { value: '128' } })
    await user.click(screen.getByLabelText('按类型分类'))
    await user.click(screen.getByLabelText('按类别分类'))
    await user.click(screen.getByLabelText('刮削元数据'))
    await user.click(screen.getByRole('button', { name: '加入整理队列' }))

    await waitFor(() => expect(bodies).toHaveLength(1))
    expect(bodies[0]).toEqual(
      expect.objectContaining({
        episode_detail: '1-3',
        episode_format: '{season_episode}',
        episode_group: 'group-1',
        episode_offset: 'EP+1',
        episode_part: 'part2',
        library_category_folder: true,
        library_type_folder: true,
        media_id: '600',
        media_source: 'themoviedb',
        min_filesize: 128,
        scrape: true,
        season: 2,
        type_name: '电视剧',
      }),
    )

    await selectOption('数据源', 1)
    await user.click(screen.getByRole('button', { name: '加入整理队列' }))
    await waitFor(() => expect(bodies).toHaveLength(2))
    expect(bodies[1]).toEqual(
      expect.objectContaining({
        episode_group: null,
        media_id: null,
        media_source: 'douban',
      }),
    )
  })

  it('recommends an episode format and includes it in the next request', async () => {
    const recommendationBodies: unknown[] = []
    const transferBodies: unknown[] = []
    server.use(
      http.post(new URL('transfer/episode-format/recommend', API_BASE_URL).href, async ({ request }) => {
        recommendationBodies.push(await request.json())
        return HttpResponse.json({
          data: {
            episode_format: '{season_episode}',
            message: '已匹配',
            pattern: 'S(\\d+)E(\\d+)',
            rule_name: '标准季集',
            sample_file: 'Movie.mkv',
          },
          success: true,
        })
      }),
      http.post(new URL('transfer/manual', API_BASE_URL).href, async ({ request }) => {
        transferBodies.push(await request.json())
        return HttpResponse.json({ success: true })
      }),
    )
    const user = userEvent.setup()
    await renderDialog({ episodeRules: [{ name: '标准季集' }] })

    await selectOption('类型', 2)
    await user.click(screen.getByRole('button', { name: 'mdi-auto-fix' }))
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('已生成集数定位模板'))
    await user.click(screen.getByRole('button', { name: '加入整理队列' }))

    expect(recommendationBodies).toEqual([
      {
        fileitem: expect.objectContaining({ path: '/downloads/Movie.mkv' }),
      },
    ])
    await waitFor(() => expect(transferBodies).toHaveLength(1))
    expect(transferBodies[0]).toEqual(expect.objectContaining({ episode_format: '{season_episode}' }))
  })

  it('emits close and submits the historical recognition preference', async () => {
    const bodies: unknown[] = []
    server.use(
      http.post(new URL('transfer/manual', API_BASE_URL).href, async ({ request }) => {
        bodies.push(await request.json())
        return HttpResponse.json({ success: true })
      }),
    )
    const user = userEvent.setup()
    const { onClose } = await renderDialog({ logids: [41] })

    await user.click(screen.getByLabelText('复用历史识别信息'))
    await user.click(screen.getByRole('button', { name: '关闭' }))
    await user.click(screen.getByRole('button', { name: '加入整理队列' }))

    expect(onClose).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(bodies).toHaveLength(1))
    expect(bodies[0]).toEqual(expect.objectContaining({ from_history: true, logids: [41] }))
  })

  it('previews all historical records in one request and merges the result', async () => {
    const payloads: unknown[] = []
    server.use(
      http.post(new URL('transfer/manual', API_BASE_URL).href, async ({ request }) => {
        payloads.push(await request.json())
        return HttpResponse.json(
          previewResponse([
            { source: '/downloads/Episode 1.mkv', success: true, target: '/library/S01E01.mkv' },
            { source: '/downloads/Episode 2.mkv', success: true, target: '/library/S01E02.mkv' },
          ]),
        )
      }),
    )
    const user = userEvent.setup()
    await renderDialog({ logids: [41, 42] })

    await user.click(screen.getByRole('button', { name: '预览' }))

    expect(await screen.findByText('总数 2')).toBeInTheDocument()
    expect(payloads).toHaveLength(1)
    expect(payloads[0]).toEqual(
      expect.objectContaining({ logid: 0, logids: [41, 42], preview: true, reorganize: true }),
    )
  })

  it('defaults to skipping already-transferred files when history exists and allows toggling reorganize', async () => {
    const bodies: unknown[] = []
    server.use(
      http.post(new URL('transfer/manual', API_BASE_URL).href, async ({ request }) => {
        bodies.push(await request.json())
        return HttpResponse.json({ success: true })
      }),
    )
    const user = userEvent.setup()
    await renderDialog({ historyCount: 1 })

    expect(await screen.findByText('检测到 1 条已整理记录，本次将自动跳过')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '立即整理' })).toBeInTheDocument()

    const skipSwitch = screen.getByLabelText('跳过已整理文件') as HTMLInputElement
    expect(skipSwitch.checked).toBe(true)

    await user.click(skipSwitch)
    expect(
      await screen.findByText('检测到 1 条已整理记录，将清理旧目标并重新整理（移动模式保留当前源文件）'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '重新整理' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '加入整理队列' }))
    await waitFor(() => expect(bodies).toHaveLength(1))
    expect(bodies[0]).toEqual(expect.objectContaining({ reorganize: true }))
  })
})

describe('ReorganizeDialog preview', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    initializationRequestCount = 0
    mocks.progressControllers.length = 0
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  it('keeps partial preview failures as successful response data', async () => {
    const payloads: unknown[] = []
    server.use(
      http.post(new URL('transfer/manual', API_BASE_URL).href, async ({ request }) => {
        payloads.push(await request.json())
        return HttpResponse.json(
          previewResponse(
            [
              {
                source: '/downloads/Episode 1.mkv',
                success: true,
                target: '/library/Series/S01E01.mkv',
                title: 'Series',
                type: '电视剧',
              },
              {
                message: '未识别到集数',
                source: '/downloads/Episode 2.mkv',
                success: false,
                target: '',
                title: 'Series',
                type: '电视剧',
              },
            ],
            '部分文件无法整理',
          ),
        )
      }),
    )
    const user = userEvent.setup()
    const { onDone } = await renderDialog({
      items: [
        createFileItem({ name: 'Episode 1.mkv', path: '/downloads/Episode 1.mkv' }),
        createFileItem({ name: 'Episode 2.mkv', path: '/downloads/Episode 2.mkv' }),
      ],
    })

    await user.click(screen.getByRole('button', { name: '预览' }))

    expect(await screen.findByText('部分文件无法整理')).toBeInTheDocument()
    expect(screen.getByText('总数 2')).toBeInTheDocument()
    expect(screen.getByText('成功 1')).toBeInTheDocument()
    expect(screen.getByText('失败 1')).toBeInTheDocument()
    expect(screen.getByText('未识别到集数')).toBeInTheDocument()
    expect(payloads).toEqual([
      expect.objectContaining({
        fileitems: expect.arrayContaining([
          expect.objectContaining({ path: '/downloads/Episode 1.mkv' }),
          expect.objectContaining({ path: '/downloads/Episode 2.mkv' }),
        ]),
        preview: true,
      }),
    ])
    expect(mocks.toastWarning).toHaveBeenCalledWith('成功 1，失败 1')
    expect(mocks.toastError).not.toHaveBeenCalled()
    expect(onDone).not.toHaveBeenCalled()
  })

  it('merges and deduplicates preview results from separate source requests', async () => {
    const payloads: Array<Record<string, unknown>> = []
    server.use(
      http.post(new URL('transfer/manual', API_BASE_URL).href, async ({ request }) => {
        const payload = (await request.json()) as Record<string, unknown>
        payloads.push(payload)
        const source = (payload.fileitem as FileItem).path
        return HttpResponse.json(
          previewResponse([
            {
              source: '/downloads/shared.nfo',
              success: true,
              target: '/library/shared.nfo',
            },
            {
              source,
              success: true,
              target: `/library/${(payload.fileitem as FileItem).name}`,
            },
          ]),
        )
      }),
    )
    const user = userEvent.setup()
    await renderDialog({
      items: [
        createFileItem({ name: 'Series', path: '/downloads/Series', type: 'dir' }),
        createFileItem({ name: 'Movie.mkv', path: '/downloads/Movie.mkv' }),
      ],
    })

    await user.click(screen.getByRole('button', { name: '预览' }))

    expect(await screen.findByText('总数 3')).toBeInTheDocument()
    expect(screen.getByText('成功 3')).toBeInTheDocument()
    expect(screen.getByText('失败 0')).toBeInTheDocument()
    expect(screen.getAllByText('shared.nfo')).toHaveLength(2)
    expect(payloads).toHaveLength(2)
    expect(payloads).toEqual([
      expect.objectContaining({ fileitem: expect.objectContaining({ type: 'dir' }), preview: true }),
      expect.objectContaining({ fileitem: expect.objectContaining({ type: 'file' }), preview: true }),
    ])
  })

  it('summarizes a business-level preview failure without closing the preview', async () => {
    server.use(
      http.post(new URL('transfer/manual', API_BASE_URL).href, () =>
        HttpResponse.json({ message: '目标目录不可用', success: false }),
      ),
    )
    const user = userEvent.setup()
    await renderDialog()

    await user.click(screen.getByRole('button', { name: '预览' }))

    expect(await screen.findByText('总数 1')).toBeInTheDocument()
    expect(screen.getByText('成功 0')).toBeInTheDocument()
    expect(screen.getByText('失败 1')).toBeInTheDocument()
    expect(screen.getAllByText('目标目录不可用')).toHaveLength(2)
    expect(mocks.toastWarning).toHaveBeenCalledWith('成功 0，失败 1')
  })

  it('does not treat empty log ids and file items as a successful empty preview', async () => {
    let requestCount = 0
    server.use(
      http.post(new URL('transfer/manual', API_BASE_URL).href, () => {
        requestCount += 1
        return HttpResponse.json(previewResponse([]))
      }),
    )
    const user = userEvent.setup()
    await renderDialog({ items: [], logids: [] })

    await user.click(screen.getByRole('button', { name: '预览' }))

    expect(requestCount).toBe(0)
    expect(screen.queryByText('总数 0')).not.toBeInTheDocument()
    expect(screen.queryByText('成功 0')).not.toBeInTheDocument()
    expect(screen.queryByText('失败 0')).not.toBeInTheDocument()
  })

  it('debounces automatic preview refreshes while the form changes', async () => {
    const payloads: Array<Record<string, unknown>> = []
    server.use(
      http.post(new URL('transfer/manual', API_BASE_URL).href, async ({ request }) => {
        payloads.push((await request.json()) as Record<string, unknown>)
        return HttpResponse.json(
          previewResponse([{ source: '/downloads/Movie.mkv', success: true, target: '/library/Movie.mkv' }]),
        )
      }),
    )
    await renderDialog()
    await fireEvent.click(screen.getByRole('button', { name: '预览' }))
    await waitFor(() => expect(payloads).toHaveLength(1))

    vi.useFakeTimers()
    try {
      await fireEvent.input(screen.getByLabelText('集数定位'), { target: { value: '{season_episode}' } })
      await fireEvent.input(screen.getByLabelText('集数偏移'), { target: { value: 'EP+1' } })
      await vi.advanceTimersByTimeAsync(499)
      expect(payloads).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(1)
      await Promise.resolve()
      await Promise.resolve()
      expect(payloads).toHaveLength(2)
      expect(payloads[1]).toEqual(
        expect.objectContaining({ episode_format: '{season_episode}', episode_offset: 'EP+1', preview: true }),
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it('pages through long preview results and can collapse the preview again', async () => {
    const items = Array.from({ length: 21 }, (_, index) => ({
      source: `/downloads/Episode ${index + 1}.mkv`,
      success: true,
      target: `/library/Episode ${index + 1}.mkv`,
    }))
    server.use(
      http.post(new URL('transfer/manual', API_BASE_URL).href, () => HttpResponse.json(previewResponse(items))),
    )
    const user = userEvent.setup()
    const { container } = await renderDialog()

    await user.click(screen.getByRole('button', { name: '预览' }))
    expect(await screen.findByText('1 / 2')).toBeInTheDocument()
    const paginationButtons = container.querySelectorAll('.reorganize-preview-pane__pagination button')
    expect(paginationButtons).toHaveLength(2)

    await fireEvent.click(paginationButtons[1])
    expect(await screen.findByText('2 / 2')).toBeInTheDocument()
    expect(screen.getAllByText('Episode 21.mkv')).toHaveLength(2)

    await fireEvent.click(paginationButtons[0])
    expect(await screen.findByText('1 / 2')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '预览' }))
    expect(screen.getByRole('button', { name: '预览' })).not.toHaveClass('reorganize-action-btn--active')
  })

  it('groups reorganize toggle options in a structured settings card without narrow md-3 columns', async () => {
    const { container } = await renderDialog()

    expect(container.querySelector('.mp-settings-card')).not.toBeNull()
    expect(container.querySelector('.v-col-md-3')).toBeNull()
  })

  it('renders compact summary strip, vertical diff rows, and toggles failed-only filter', async () => {
    server.use(
      http.post(new URL('transfer/manual', API_BASE_URL).href, () =>
        HttpResponse.json(
          previewResponse([
            {
              source: '/downloads/tv/Show.S01E01.mkv',
              success: true,
              target: '/library/tv/Show/Season 01/Show - S01E01.mkv',
              title: '示例剧集',
              type: '电视剧',
            },
            {
              message: '未识别到集数',
              source: '/downloads/tv/Show.Special.mkv',
              success: false,
              target: '',
              title: '示例剧集',
              type: '电视剧',
            },
          ]),
        ),
      ),
    )
    const user = userEvent.setup()
    const { container } = await renderDialog()

    await user.click(screen.getByRole('button', { name: '预览' }))

    expect(await screen.findByText('Show - S01E01.mkv')).toBeInTheDocument()
    expect(container.querySelector('.preview-summary-strip')).not.toBeNull()
    expect(container.querySelector('.preview-summary-grid')).toBeNull()
    expect(container.querySelectorAll('.preview-file-row__line--source')).toHaveLength(2)
    expect(container.querySelectorAll('.preview-file-row__line--target')).toHaveLength(2)
    expect(screen.getAllByText('/downloads/tv')).toHaveLength(2)
    expect(screen.getByText('/library/tv/Show/Season 01')).toBeInTheDocument()

    // 点击「失败 1」胶囊仅展示失败项
    await user.click(screen.getByText('失败 1'))
    expect(screen.queryByText('Show - S01E01.mkv')).not.toBeInTheDocument()
    expect(screen.getByText('Show.Special.mkv')).toBeInTheDocument()
    expect(screen.getByText('未识别到集数')).toBeInTheDocument()

    // 再次点击「失败 1」恢复展示全部，再切到失败后点击「总数 2」也能切回全部
    await user.click(screen.getByText('失败 1'))
    expect(screen.getByText('Show - S01E01.mkv')).toBeInTheDocument()
    expect(screen.getByText('Show.Special.mkv')).toBeInTheDocument()

    await user.click(screen.getByText('失败 1'))
    expect(screen.queryByText('Show - S01E01.mkv')).not.toBeInTheDocument()
    await user.click(screen.getByText('总数 2'))
    expect(screen.getByText('Show - S01E01.mkv')).toBeInTheDocument()
  })

  it('summarizes multi-season episode ranges, grouped custom words, and hides season pills for movies', async () => {
    server.use(
      http.post(new URL('transfer/manual', API_BASE_URL).href, () =>
        HttpResponse.json(
          previewResponse([
            {
              apply_words: ['RAW => 1080p'],
              episode: 1,
              episode_end: 2,
              org_string: 'Show.S01E01-E02.RAW.mkv',
              season: 1,
              source: '/downloads/Show.S01E01-E02.RAW.mkv',
              success: true,
              target: '/library/Show/Season 01/Show - S01E01-E02.mkv',
              title: '示例剧集A',
              type: '电视剧',
            },
            {
              apply_words: ['RAW => 1080p'],
              episode: 1,
              org_string: 'Show.S02E01.RAW.mkv',
              season: 2,
              source: 'Show.S02E01.RAW.mkv',
              success: true,
              target: '/library/Show/Season 02/Show - S02E01.mkv',
              title: '示例剧集B',
              type: '电视剧',
            },
          ]),
        ),
      ),
    )
    const user = userEvent.setup()
    await renderDialog()

    await user.click(screen.getByRole('button', { name: '预览' }))

    expect(await screen.findByText('示例剧集A +1')).toBeInTheDocument()
    expect(screen.getByText('S01 +1')).toBeInTheDocument()
    expect(screen.getByText('共 3 集')).toBeInTheDocument()
    expect(screen.getByText('2 个文件应用相同识别词')).toBeInTheDocument()
    expect(screen.getByText('RAW => 1080p')).toBeInTheDocument()

    // 失败数为 0 时点击「失败 0」不会进入空筛选状态
    await user.click(screen.getByText('失败 0'))
    expect(screen.getByText('Show - S01E01-E02.mkv')).toBeInTheDocument()
  })

  it('hides season and episode pills in summary strip for movies', async () => {
    server.use(
      http.post(new URL('transfer/manual', API_BASE_URL).href, () =>
        HttpResponse.json(
          previewResponse([
            {
              source: '/downloads/Inception.mkv',
              success: true,
              target: '/library/Movies/Inception (2010)/Inception.mkv',
              title: '盗梦空间',
              type: '电影',
            },
          ]),
        ),
      ),
    )
    const user = userEvent.setup()
    const { container } = await renderDialog()

    await user.click(screen.getByRole('button', { name: '预览' }))

    expect(await screen.findByText('盗梦空间')).toBeInTheDocument()
    const pills = Array.from(container.querySelectorAll('.preview-meta-pill')).map(el => el.textContent?.trim())
    expect(pills).toEqual(['电影'])
  })

  it('discards stale preview responses when a newer preview request supersedes an in-flight one', async () => {
    const firstResponse = createDeferred<ReturnType<typeof previewResponse>>()
    const secondResponse = createDeferred<ReturnType<typeof previewResponse>>()
    const postSpy = vi.spyOn(api, 'post')
    let callCount = 0

    server.use(
      http.post(new URL('transfer/manual', API_BASE_URL).href, async () => {
        callCount += 1
        const currentCall = callCount
        if (currentCall === 1) {
          return HttpResponse.json(await firstResponse.promise)
        }
        return HttpResponse.json(await secondResponse.promise)
      }),
    )

    try {
      await renderDialog()
      await fireEvent.click(screen.getByRole('button', { name: '预览' }))
      await waitFor(() => expect(callCount).toBe(1))

      const previewSignals = () =>
        postSpy.mock.calls
          .filter(([url]) => typeof url === 'string' && url.startsWith('transfer/manual?'))
          .map(([, , config]) => config?.signal as AbortSignal | undefined)

      expect(previewSignals()[0]?.aborted).toBe(false)

      vi.useFakeTimers()
      try {
        // 首次请求仍在途时修改表单，500ms 后应触发新代际请求并中止旧请求
        await fireEvent.input(screen.getByLabelText('集数偏移'), { target: { value: 'EP+2' } })
        await vi.advanceTimersByTimeAsync(500)
        await Promise.resolve()
        await Promise.resolve()
        expect(callCount).toBe(2)
        expect(previewSignals()[0]?.aborted).toBe(true)
        expect(previewSignals()[1]?.aborted).toBe(false)

        // 新请求先返回
        secondResponse.resolve(
          previewResponse([
            {
              source: '/downloads/Movie.mkv',
              success: true,
              target: '/library/NewTarget.mkv',
              title: '最新结果',
              type: '电影',
            },
          ]),
        )
        await Promise.resolve()
        await Promise.resolve()
        await vi.advanceTimersByTimeAsync(10)

        // 旧请求后返回（模拟未能被网络层取消的场景）
        firstResponse.resolve(
          previewResponse([
            {
              source: '/downloads/Movie.mkv',
              success: true,
              target: '/library/StaleTarget.mkv',
              title: '过期结果',
              type: '电影',
            },
          ]),
        )
        await Promise.resolve()
        await Promise.resolve()
        await vi.advanceTimersByTimeAsync(10)

        expect(screen.getByText('NewTarget.mkv')).toBeInTheDocument()
        expect(screen.queryByText('StaleTarget.mkv')).not.toBeInTheDocument()
        expect(mocks.toastError).not.toHaveBeenCalled()
      } finally {
        vi.useRealTimers()
      }
    } finally {
      postSpy.mockRestore()
    }
  })

  it('aborts in-flight preview request when collapsing the preview panel', async () => {
    const pendingResponse = createDeferred<ReturnType<typeof previewResponse>>()
    const postSpy = vi.spyOn(api, 'post')
    let requestArrived = false
    server.use(
      http.post(new URL('transfer/manual', API_BASE_URL).href, async () => {
        requestArrived = true
        return HttpResponse.json(await pendingResponse.promise)
      }),
    )

    try {
      await renderDialog()
      const previewButton = screen.getByRole('button', { name: '预览' })

      await fireEvent.click(previewButton)
      await waitFor(() => expect(requestArrived).toBe(true))

      const previewSignal = postSpy.mock.calls.find(
        ([url]) => typeof url === 'string' && url.startsWith('transfer/manual?'),
      )?.[2]?.signal as AbortSignal | undefined
      expect(previewSignal?.aborted).toBe(false)

      // 加载中再次点击预览按钮收起面板并中止在途请求
      await fireEvent.click(previewButton)
      expect(previewSignal?.aborted).toBe(true)
      expect(previewButton).not.toHaveClass('reorganize-action-btn--active')

      pendingResponse.resolve(
        previewResponse([{ source: '/downloads/Movie.mkv', success: true, target: '/library/Late.mkv' }]),
      )
      await new Promise(resolve => setTimeout(resolve, 10))
      expect(mocks.toastError).not.toHaveBeenCalled()
    } finally {
      postSpy.mockRestore()
    }
  })

  it('records HTTP preview errors as failed preview rows and renders empty preview state when backend returns no items', async () => {
    server.use(
      http.post(new URL('transfer/manual', API_BASE_URL).href, () =>
        HttpResponse.json({ message: '预览服务异常' }, { status: 500 }),
      ),
    )
    const user = userEvent.setup()
    await renderDialog()

    await user.click(screen.getByRole('button', { name: '预览' }))
    expect(await screen.findByText('总数 1')).toBeInTheDocument()
    expect(screen.getByText('失败 1')).toBeInTheDocument()

    // 切换回空结果响应验证空状态展示
    server.use(http.post(new URL('transfer/manual', API_BASE_URL).href, () => HttpResponse.json(previewResponse([]))))
    await user.click(screen.getByRole('button', { name: '预览' }))
    await user.click(screen.getByRole('button', { name: '预览' }))
    expect(await screen.findByText('暂无预览结果')).toBeInTheDocument()
  })

  it('disables media id input and search button until a media type is chosen', async () => {
    await renderDialog()

    const mediaIdInput = screen.getByLabelText(/TheMovieDb编号|媒体编号/) as HTMLInputElement
    const searchButton = screen.getByRole('button', { name: '查询媒体编号' }) as HTMLButtonElement
    expect(mediaIdInput).toBeDisabled()
    expect(searchButton).toBeDisabled()

    await selectOption('类型', 1)
    await waitFor(() => expect(mediaIdInput).not.toBeDisabled())
    expect(searchButton).not.toBeDisabled()
  })

  it('locks duplicate submit clicks and sets persistent dialog state while transfer is submitting', async () => {
    const pendingTransfer = createDeferred<ApiResponse>()
    let submitCount = 0
    server.use(
      http.post(new URL('transfer/manual', API_BASE_URL).href, async () => {
        submitCount += 1
        return HttpResponse.json(await pendingTransfer.promise)
      }),
    )

    await renderDialog()
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveAttribute('data-persistent', 'false')

    const submitButton = screen.getByRole('button', { name: '立即整理' })
    await fireEvent.click(submitButton)
    await fireEvent.click(submitButton)

    await waitFor(() => expect(submitCount).toBe(1))
    expect(dialog).toHaveAttribute('data-persistent', 'true')

    pendingTransfer.resolve({ data: undefined, success: true })
    await waitFor(() => expect(dialog).toHaveAttribute('data-persistent', 'false'))
    expect(submitCount).toBe(1)
  })

  it('drops stale episode group responses after media type switches away from TV', async () => {
    const slowGroups = createDeferred<Array<{ episode_count: number; group_count: number; id: string; name: string }>>()
    server.use(
      http.get(new URL('media/groups/600', API_BASE_URL).href, async () => HttpResponse.json(await slowGroups.promise)),
    )
    const user = userEvent.setup()
    await renderDialog()

    await selectOption('类型', 2)
    await user.click(screen.getByRole('button', { name: '查询媒体编号' }))
    await user.click(screen.getByRole('button', { name: '选择电视剧' }))

    // 响应尚未返回时切回「电影」，应使旧剧集组请求代际失效
    await selectOption('类型', 1)
    slowGroups.resolve([{ episode_count: 12, group_count: 1, id: 'stale-group', name: '过期剧集组' }])
    await new Promise(resolve => setTimeout(resolve, 10))

    // 再切回电视剧时，不应出现旧请求写入的「过期剧集组」
    await selectOption('类型', 2)
    expect(screen.queryByRole('option', { name: '过期剧集组' })).not.toBeInTheDocument()
  })

  it('displays content_variant badges and summary pill in manual transfer preview when present', async () => {
    server.use(
      http.post(new URL('transfer/manual', API_BASE_URL).href, () =>
        HttpResponse.json(
          previewResponse([
            {
              content_variant: 'Plus',
              episode: 1,
              season: 1,
              source: '/downloads/Variety.S01E01Plus.mkv',
              success: true,
              target: '/library/Variety/Season 01/Variety - S01E01 - Plus.mkv',
              title: '热门综艺',
              type: '电视剧',
            },
            {
              content_variant: 'Pure',
              episode: 2,
              season: 1,
              source: '/downloads/Variety.S01E02Pure.mkv',
              success: true,
              target: '/library/Variety/Season 01/Variety - S01E02 - Pure.mkv',
              title: '热门综艺',
              type: '电视剧',
            },
            {
              content_variant: null,
              episode: 3,
              season: 1,
              source: '/downloads/Variety.S01E03.mkv',
              success: true,
              target: '/library/Variety/Season 01/Variety - S01E03.mkv',
              title: '热门综艺',
              type: '电视剧',
            },
          ]),
        ),
      ),
    )
    const user = userEvent.setup()
    await renderDialog()

    await user.click(screen.getByRole('button', { name: '预览' }))

    expect(await screen.findByTestId('preview-summary-variant')).toHaveTextContent('变体 · Plus +1')
    const badges = screen.getAllByTestId('preview-file-variant')
    expect(badges.map(el => el.textContent?.trim())).toEqual(['Plus', 'Pure'])
  })

  it('shows single content_variant label cleanly and omits variant badges for regular episodes', async () => {
    server.use(
      http.post(new URL('transfer/manual', API_BASE_URL).href, () =>
        HttpResponse.json(
          previewResponse([
            {
              content_variant: '  House  ',
              episode: 1,
              season: 1,
              source: '/downloads/Variety.S01E01House.mkv',
              success: true,
              target: '/library/Variety/Season 01/Variety - S01E01 - House.mkv',
              title: '热门综艺',
              type: '电视剧',
            },
          ]),
        ),
      ),
    )
    const user = userEvent.setup()
    await renderDialog()

    await user.click(screen.getByRole('button', { name: '预览' }))

    expect(await screen.findByTestId('preview-summary-variant')).toHaveTextContent('变体 · House')
    expect(screen.getByTestId('preview-file-variant')).toHaveTextContent('House')
  })
})
