import PersonDetailView from '@/views/discover/PersonDetailView.vue'
import { fireEvent, screen, waitFor } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { defineComponent, h } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
}))

vi.mock('@/api', () => ({
  default: {
    get: (...args: unknown[]) => mocks.apiGet(...args),
  },
}))

const MediaCardListViewStub = defineComponent({
  name: 'MediaCardListView',
  props: {
    apipath: String,
  },
  setup(props) {
    return () => h('output', { 'aria-label': '人物作品', 'data-api-path': props.apipath })
  },
})

describe('PersonDetailView', () => {
  beforeEach(() => {
    mocks.apiGet.mockResolvedValue({
      id: 95075,
      source: 'anilist',
      name: '种崎敦美',
      original_name: 'Atsumi Tanezaki',
      images: { large: 'https://img.example/actor.jpg' },
      biography: '日本声优',
      birthday: '1990-09-27',
      place_of_birth: '大分县',
      also_known_as: ['Atsumi Tanezaki'],
    })
  })

  it('loads AniList staff detail and links to the AniList filmography endpoint', async () => {
    await renderWithProviders(PersonDetailView, {
      props: {
        personid: '95075',
        source: 'anilist',
      },
      global: {
        stubs: {
          MediaCardListView: MediaCardListViewStub,
          VImg: defineComponent({
            props: { src: String },
            setup: props => () => h('img', { src: props.src }),
          }),
        },
      },
    })

    expect(await screen.findByRole('heading', { name: '种崎敦美' })).toBeInTheDocument()
    expect(mocks.apiGet).toHaveBeenCalledWith('anilist/person/95075')
    await waitFor(() => {
      expect(screen.getByLabelText('人物作品')).toHaveAttribute('data-api-path', 'anilist/person/credits/95075')
    })
    expect(screen.getByRole('link', { name: /参演作品/ })).toHaveAttribute(
      'href',
      '/browse/anilist/person/credits/95075?title=参演作品',
    )
  })

  it('safely renders the AniList biography as Markdown', async () => {
    mocks.apiGet.mockResolvedValue({
      id: 95075,
      source: 'anilist',
      name: '种崎敦美',
      biography: '**日本声优**\n\n[官方网站](https://example.com)\n\n<script>alert(1)</script>',
    })

    const { container } = await renderWithProviders(PersonDetailView, {
      props: {
        personid: '95075',
        source: 'anilist',
      },
      global: {
        stubs: {
          MediaCardListView: MediaCardListViewStub,
        },
      },
    })

    expect(await screen.findByText('日本声优')).toHaveProperty('tagName', 'STRONG')
    expect(screen.getByRole('link', { name: '官方网站' })).toHaveAttribute('href', 'https://example.com')
    expect(screen.getByRole('link', { name: '官方网站' })).toHaveAttribute('rel', 'noopener noreferrer')
    expect(container.querySelector('.person-biography script')).not.toBeInTheDocument()
  })

  it('falls back to themoviedb source, finishes loading on errors or empty id, and reacts to prop updates', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.apiGet.mockRejectedValueOnce(new Error('network error'))

    const view = await renderWithProviders(PersonDetailView, {
      props: {
        personid: '101',
      },
      global: {
        stubs: {
          LoadingBanner: defineComponent({ template: '<div role="status">loading</div>' }),
          MediaCardListView: MediaCardListViewStub,
        },
      },
    })

    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('tmdb/person/101'))
    expect(await screen.findByText('出错啦！')).toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()

    mocks.apiGet.mockResolvedValueOnce({
      id: 202,
      name: '克里斯托弗·诺兰',
      also_known_as: ['Christopher Nolan'],
    })
    await view.rerender({ personid: '202', source: undefined })

    expect(await screen.findByRole('heading', { name: '克里斯托弗·诺兰' })).toBeInTheDocument()
    expect(mocks.apiGet).toHaveBeenLastCalledWith('tmdb/person/202')
    expect(screen.getByText('别名：Christopher Nolan')).toBeInTheDocument()
  })

  it('omits empty birth separators, blank aliases, and empty biography while allowing retry on load failure', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.apiGet.mockRejectedValueOnce(new Error('timeout'))

    const { container } = await renderWithProviders(PersonDetailView, {
      props: {
        personid: '303',
        source: 'themoviedb',
      },
      global: {
        stubs: {
          MediaCardListView: MediaCardListViewStub,
        },
      },
    })

    expect(await screen.findByText('出错啦！')).toBeInTheDocument()
    mocks.apiGet.mockResolvedValueOnce({
      id: 303,
      name: '宫崎骏',
      birthday: '',
      place_of_birth: '日本东京',
      also_known_as: ['   ', ''],
      biography: '   ',
    })

    await fireEvent.click(screen.getByRole('button', { name: '重试' }))

    expect(await screen.findByRole('heading', { name: '宫崎骏' })).toBeInTheDocument()
    expect(screen.getByText('日本东京')).toBeInTheDocument()
    expect(container.textContent).not.toContain('| 日本东京')
    expect(container.textContent).not.toContain('别名：')
    expect(container.querySelector('.person-story-block')).not.toBeInTheDocument()
    expect(container.querySelector('[role="button"][tabindex="-1"]')).not.toBeInTheDocument()
  })

  it('guards against stale responses when switching personid and handles null payload safely (P1-17)', async () => {
    let resolveFirst!: (value: unknown) => void
    const firstPromise = new Promise(resolve => {
      resolveFirst = resolve
    })
    mocks.apiGet
      .mockReturnValueOnce(firstPromise)
      .mockResolvedValueOnce({ id: 502, name: '最新人物' })
      .mockResolvedValueOnce(null)

    const view = await renderWithProviders(PersonDetailView, {
      props: { personid: '501', source: 'themoviedb' },
      global: { stubs: { MediaCardListView: MediaCardListViewStub } },
    })

    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledWith('tmdb/person/501'))
    await view.rerender({ personid: '502', source: 'themoviedb' })
    expect(await screen.findByRole('heading', { name: '最新人物' })).toBeInTheDocument()

    // 旧请求后到达不得覆盖最新人物
    resolveFirst({ id: 501, name: '过期人物' })
    await Promise.resolve()
    await Promise.resolve()
    expect(screen.getByRole('heading', { name: '最新人物' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '过期人物' })).not.toBeInTheDocument()

    // 空响应安全进入空态而不抛出 TypeError
    await view.rerender({ personid: '503', source: 'themoviedb' })
    expect(await screen.findByText('出错啦！')).toBeInTheDocument()
  })
})
