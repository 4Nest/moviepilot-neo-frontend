import BrowsePage from '@/pages/browse.vue'
import { fireEvent, screen } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { KeepAlive, defineComponent, h, ref, type PropType } from 'vue'
import { describe, expect, it } from 'vitest'

const MediaCardListViewStub = defineComponent({
  name: 'MediaCardListView',
  props: {
    apipath: String,
    params: Object as PropType<Record<string, unknown>>,
  },
  setup(props) {
    return () =>
      h('section', { 'aria-label': '媒体 browse 列表', 'data-api-path': props.apipath }, [
        h('output', { 'aria-label': '媒体 browse 查询' }, JSON.stringify(props.params)),
      ])
  },
})

const PersonCardListViewStub = defineComponent({
  name: 'PersonCardListView',
  props: {
    apipath: String,
    params: Object as PropType<Record<string, unknown>>,
  },
  setup(props) {
    return () =>
      h('section', { 'aria-label': '人物 browse 列表', 'data-api-path': props.apipath }, [
        h('output', { 'aria-label': '人物 browse 查询' }, JSON.stringify(props.params)),
      ])
  },
})

const PageContentTitleStub = defineComponent({
  name: 'VPageContentTitle',
  props: { title: String },
  setup(props) {
    return () => h('h1', props.title)
  },
})

async function renderBrowse(paths: string[], query: Record<string, string | string[] | null>) {
  return renderWithProviders(BrowsePage, {
    initialRoute: { path: '/browse', query },
    props: { paths },
    global: {
      stubs: {
        MediaCardListView: MediaCardListViewStub,
        PersonCardListView: PersonCardListViewStub,
        VPageContentTitle: PageContentTitleStub,
        VScrollToTopBtn: true,
      },
    },
  })
}

function projectedQuery(label: string) {
  return JSON.parse(screen.getByRole('status', { name: label }).textContent || '{}') as Record<string, unknown>
}

describe('browse page', () => {
  it('joins array paths and projects the complete route query to the media list', async () => {
    const query = {
      genre: ['动作', '科幻'],
      page: '7',
      sort: 'vote',
      title: '相似媒体',
      type: 'movie',
    }

    await renderBrowse(['tmdb', 'recommend', '123', 'movie'], query)

    expect(screen.getByRole('heading', { name: '相似媒体' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: '媒体 browse 列表' })).toHaveAttribute(
      'data-api-path',
      'tmdb/recommend/123/movie',
    )
    expect(projectedQuery('媒体 browse 查询')).toEqual(query)
    expect(screen.queryByRole('region', { name: '人物 browse 列表' })).not.toBeInTheDocument()
  })

  it('routes person queries to the person list and prefixes the title', async () => {
    const query = {
      page: '3',
      source: 'themoviedb',
      title: '张三',
      type: 'person',
    }

    await renderBrowse(['person', 'search'], query)

    expect(screen.getByRole('heading', { name: '演员: 张三' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: '人物 browse 列表' })).toHaveAttribute('data-api-path', 'person/search')
    expect(projectedQuery('人物 browse 查询')).toEqual(query)
    expect(screen.queryByRole('region', { name: '媒体 browse 列表' })).not.toBeInTheDocument()
  })

  it('snapshots initial route ownership across cross-route navigation and only mounts one scroll-to-top button for the active KeepAlive instance', async () => {
    const ScrollTopStub = defineComponent({
      name: 'VScrollToTopBtn',
      template: '<button type="button" data-testid="browse-scroll-top">top</button>',
    })

    const { router } = await renderWithProviders(BrowsePage, {
      initialRoute: { path: '/browse/tmdb/recommend', query: { title: '热门电影', type: 'movie' } },
      props: { paths: ['tmdb', 'recommend'] },
      global: {
        stubs: {
          MediaCardListView: MediaCardListViewStub,
          PersonCardListView: PersonCardListViewStub,
          VPageContentTitle: PageContentTitleStub,
          VScrollToTopBtn: ScrollTopStub,
        },
      },
    })

    expect(screen.getByRole('heading', { name: '热门电影' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: '媒体 browse 列表' })).toHaveAttribute('data-api-path', 'tmdb/recommend')
    expect(document.body.querySelectorAll('[data-testid="browse-scroll-top"]')).toHaveLength(1)

    // 跨路由到 /browse/person/search?type=person 时，当前实例快照不应被篡改为人物列表，且隐藏返回顶部按钮
    await router.push({ path: '/browse/person/search', query: { title: '诺兰', type: 'person' } })
    expect(screen.getByRole('heading', { name: '热门电影' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: '媒体 browse 列表' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: '人物 browse 列表' })).not.toBeInTheDocument()
    expect(projectedQuery('媒体 browse 查询')).toEqual({ title: '热门电影', type: 'movie' })
    expect(document.body.querySelectorAll('[data-testid="browse-scroll-top"]')).toHaveLength(0)

    // 返回归属路由后恢复显示返回顶部按钮
    await router.push({ path: '/browse/tmdb/recommend', query: { title: '热门电影', type: 'movie' } })
    expect(document.body.querySelectorAll('[data-testid="browse-scroll-top"]')).toHaveLength(1)

    await router.push({ path: '/dashboard' })
    expect(document.body.querySelectorAll('[data-testid="browse-scroll-top"]')).toHaveLength(0)
  })

  it('gates VScrollToTopBtn with KeepAlive activation state', async () => {
    const ScrollTopStub = defineComponent({
      name: 'VScrollToTopBtn',
      template: '<button type="button" data-testid="browse-scroll-top-ka">top</button>',
    })
    const Harness = defineComponent({
      setup() {
        const active = ref(true)
        return () =>
          h('div', [
            h('button', { type: 'button', onClick: () => (active.value = !active.value) }, '切换浏览激活'),
            h(KeepAlive, null, {
              default: () => (active.value ? h(BrowsePage, { paths: ['tmdb', 'popular'] }) : null),
            }),
          ])
      },
    })

    await renderWithProviders(Harness, {
      initialRoute: { path: '/browse/tmdb/popular', query: { title: '流行', type: 'movie' } },
      global: {
        stubs: {
          MediaCardListView: MediaCardListViewStub,
          PersonCardListView: PersonCardListViewStub,
          VPageContentTitle: PageContentTitleStub,
          VScrollToTopBtn: ScrollTopStub,
        },
      },
    })

    expect(document.body.querySelectorAll('[data-testid="browse-scroll-top-ka"]')).toHaveLength(1)
    await fireEvent.click(screen.getByRole('button', { name: '切换浏览激活' }))
    expect(document.body.querySelectorAll('[data-testid="browse-scroll-top-ka"]')).toHaveLength(0)
    await fireEvent.click(screen.getByRole('button', { name: '切换浏览激活' }))
    expect(document.body.querySelectorAll('[data-testid="browse-scroll-top-ka"]')).toHaveLength(1)
  })
})
