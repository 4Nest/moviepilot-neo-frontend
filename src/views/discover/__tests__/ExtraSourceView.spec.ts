import type { DiscoverSource, RenderProps } from '@/api/types'
import ExtraSourceView from '@/views/discover/ExtraSourceView.vue'
import { screen, waitFor } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { renderWithProviders } from '@tests/support/render'
import { defineComponent, h, type PropType, ref } from 'vue'
import { beforeEach, describe, expect, it } from 'vitest'
import { createMediaListHarness, latestMediaListRequest } from './sourceViewTestUtils'

function filterControl(label: string, model: string, value: unknown): RenderProps {
  return {
    component: 'VBtn',
    text: label,
    props: {
      model,
      testValue: value,
    },
  }
}

function createSource(overrides: Partial<DiscoverSource> = {}): DiscoverSource {
  return {
    name: '扩展测试源',
    mediaid_prefix: 'fixture',
    api_path: 'plugin/fixture/discover',
    filter_params: {
      mtype: 'movie',
      genre: null,
      keyword: 'featured',
    },
    filter_ui: [
      filterControl('选择动作类型', 'genre', 'action'),
      filterControl('切换媒体类型', 'mtype', 'series'),
      filterControl('清空媒体类型', 'mtype', null),
    ],
    depends: {
      genre: ['mtype'],
    },
    ...overrides,
  }
}

const FormRenderStub = defineComponent({
  name: 'FormRender',
  props: {
    config: {
      type: Object as PropType<RenderProps>,
      required: true,
    },
    model: {
      type: Object as PropType<Record<string, unknown>>,
      required: true,
    },
  },
  setup(props) {
    return () => {
      const field = String(props.config.props?.model)
      return h(
        'button',
        {
          onClick: () => {
            props.model[field] = props.config.props?.testValue
          },
          type: 'button',
        },
        props.config.text,
      )
    }
  },
})

describe('ExtraSourceView', () => {
  let mediaList: ReturnType<typeof createMediaListHarness>

  beforeEach(() => {
    mediaList = createMediaListHarness()
  })

  async function renderSource(source: DiscoverSource = createSource()) {
    return renderWithProviders(ExtraSourceView, {
      props: { source },
      global: {
        stubs: {
          FormRender: FormRenderStub,
          MediaCardListView: mediaList.stub,
        },
      },
    })
  }

  function sourceUpdateHarness(initial: DiscoverSource, next: () => DiscoverSource) {
    return defineComponent({
      setup() {
        const source = ref(initial)
        return () => [
          h(
            'button',
            {
              onClick: () => {
                source.value = next()
              },
              type: 'button',
            },
            '刷新扩展源契约',
          ),
          h(ExtraSourceView, { source: source.value }),
        ]
      },
    })
  }

  async function renderSourceUpdateHarness(initial: DiscoverSource, next: () => DiscoverSource) {
    return renderWithProviders(sourceUpdateHarness(initial, next), {
      global: {
        stubs: {
          FormRender: FormRenderStub,
          MediaCardListView: mediaList.stub,
        },
      },
    })
  }

  it('initializes the form and list from the source contract', async () => {
    await renderSource()

    expect(latestMediaListRequest(mediaList)).toEqual({
      apipath: 'plugin/fixture/discover',
      params: {
        mtype: 'movie',
        genre: null,
        keyword: 'featured',
      },
    })
    expect(screen.getByRole('button', { name: '选择动作类型' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '切换媒体类型' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '清空媒体类型' })).toBeInTheDocument()
  })

  it('forwards exclude_short_drama for streaming sources and supports reset and secondary-row collapse', async () => {
    const user = userEvent.setup()
    await renderSource(
      createSource({
        name: '哔哩哔哩',
        mediaid_prefix: 'bilibili',
        api_path: 'discover/bilibili',
      }),
    )

    expect(latestMediaListRequest(mediaList)).toEqual({
      apipath: 'discover/bilibili',
      params: {
        mtype: 'movie',
        genre: null,
        keyword: 'featured',
        exclude_short_drama: true,
      },
    })

    const shortDramaBtn = screen.getByTestId('short-drama-toggle')
    await user.click(shortDramaBtn)
    await waitFor(() => {
      expect(latestMediaListRequest(mediaList).params.exclude_short_drama).toBe(false)
    })

    await user.click(screen.getByRole('button', { name: '选择动作类型' }))
    await waitFor(() => expect(latestMediaListRequest(mediaList).params.genre).toBe('action'))

    const resetBtn = screen.getByTestId('discover-filter-reset')
    expect(resetBtn).toHaveTextContent('1')
    await user.click(resetBtn)

    await waitFor(() => {
      expect(latestMediaListRequest(mediaList).params).toEqual({
        mtype: 'movie',
        genre: null,
        keyword: 'featured',
        exclude_short_drama: false,
      })
    })

    await user.click(screen.getByTestId('discover-filter-collapse'))
    expect(screen.getByRole('button', { name: '清空媒体类型', hidden: true })).not.toBeVisible()
  })

  it('restores a truthy root default and clears only fields that declare the changed dependency', async () => {
    const user = userEvent.setup()
    await renderSource()

    await user.click(screen.getByRole('button', { name: '选择动作类型' }))
    await waitFor(() => expect(latestMediaListRequest(mediaList).params.genre).toBe('action'))

    await user.click(screen.getByRole('button', { name: '切换媒体类型' }))
    await waitFor(() => {
      expect(latestMediaListRequest(mediaList).params).toEqual({
        mtype: 'series',
        genre: null,
        keyword: 'featured',
      })
    })

    await user.click(screen.getByRole('button', { name: '清空媒体类型' }))
    await waitFor(() => {
      expect(latestMediaListRequest(mediaList).params).toEqual({
        mtype: 'movie',
        genre: null,
        keyword: 'featured',
      })
    })
  })

  it('preserves user filters when a same-prefix source object keeps the same contract', async () => {
    const user = userEvent.setup()
    await renderSourceUpdateHarness(createSource(), () => createSource())

    await user.click(screen.getByRole('button', { name: '切换媒体类型' }))
    await waitFor(() => expect(latestMediaListRequest(mediaList).params.mtype).toBe('series'))
    const requestsBeforeRefresh = mediaList.requests.length
    await user.click(screen.getByRole('button', { name: '刷新扩展源契约' }))

    await waitFor(() => {
      expect(screen.getByLabelText('媒体列表请求')).toHaveAttribute('data-apipath', 'plugin/fixture/discover')
      expect(screen.getByLabelText('媒体列表请求')).toHaveTextContent(
        JSON.stringify({ mtype: 'series', genre: null, keyword: 'featured' }),
      )
    })
    expect(mediaList.requests).toHaveLength(requestsBeforeRefresh)
  })

  it('preserves user filters but restarts the list when only the API path changes', async () => {
    const user = userEvent.setup()
    await renderSourceUpdateHarness(createSource(), () => createSource({ api_path: 'plugin/fixture/v2/discover' }))

    await user.click(screen.getByRole('button', { name: '切换媒体类型' }))
    await waitFor(() => expect(latestMediaListRequest(mediaList).params.mtype).toBe('series'))
    const requestsBeforeRefresh = mediaList.requests.length
    await user.click(screen.getByRole('button', { name: '刷新扩展源契约' }))

    await waitFor(() => {
      expect(latestMediaListRequest(mediaList)).toEqual({
        apipath: 'plugin/fixture/v2/discover',
        params: {
          mtype: 'series',
          genre: null,
          keyword: 'featured',
        },
      })
    })
    expect(mediaList.requests).toHaveLength(requestsBeforeRefresh + 1)
  })

  it('switches to the new model when a same-prefix source changes its filter contract', async () => {
    const user = userEvent.setup()
    const nextParams = {
      category: 'series',
      year: null,
    }
    await renderSourceUpdateHarness(createSource(), () =>
      createSource({
        api_path: 'plugin/fixture/v2/discover',
        filter_params: { ...nextParams },
        filter_ui: [filterControl('选择新版分类', 'category', 'movie')],
        depends: {},
      }),
    )

    await user.click(screen.getByRole('button', { name: '刷新扩展源契约' }))

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '选择新版分类' })).toBeInTheDocument()
      expect(screen.getByLabelText('媒体列表请求')).toHaveAttribute('data-apipath', 'plugin/fixture/v2/discover')
      expect(screen.getByLabelText('媒体列表请求')).toHaveTextContent(JSON.stringify(nextParams))
      expect(screen.queryByTestId('discover-filter-collapse')).not.toBeInTheDocument()
    })
  })

  it('evaluates conditional show expressions when counting visible rows and collapsing filters', async () => {
    const user = userEvent.setup()
    const { stub } = createMediaListHarness()
    const { container } = await renderWithProviders(ExtraSourceView, {
      global: {
        stubs: {
          FormRender: FormRenderStub,
          MediaCardListView: stub,
        },
      },
      props: {
        source: createSource({
          filter_params: { mtype: 'tv', sort: '75', itype: null, flag: true, count: 2 },
          filter_ui: [
            filterControl('切电影频道', 'mtype', 'movie'),
            {
              component: 'div',
              props: { show: "{{ mtype == 'tv' || mtype == 'anime' }}" },
              text: '剧集排序',
            },
            {
              component: 'div',
              props: { show: "{{ mtype == 'movie' && flag == true }}" },
              text: '电影排序',
            },
            {
              component: 'div',
              props: { show: "{{ mtype != 'tv' && count == 2 }}" },
              text: '非剧集年份',
            },
            {
              component: 'div',
              props: { show: '{{ !flag }}' },
              text: '关闭项',
            },
            {
              component: 'div',
              props: { show: false },
              text: '常隐项',
            },
            {
              component: 'div',
              props: { show: '{{ flag }}' },
              text: '常显项',
            },
          ],
          depends: {},
        }),
      },
    })

    const items = () => [...container.querySelectorAll<HTMLElement>('.extra-source-filter-item')]
    // 默认展开态：仅满足条件的 3 行可见（索引 0、1、6）
    expect(items()[0]).toBeVisible()
    expect(items()[1]).toBeVisible()
    expect(items()[2]).not.toBeVisible()
    expect(items()[4]).not.toBeVisible()
    expect(items()[5]).not.toBeVisible()
    expect(items()[6]).toBeVisible()

    // 收起筛选后，切到电影频道仍应保留前 2 个可见行（索引 0、2）
    await user.click(screen.getByTestId('discover-filter-collapse'))
    await user.click(screen.getByRole('button', { name: '切电影频道' }))
    await waitFor(() => {
      expect(items()[0]).toBeVisible()
      expect(items()[1]).not.toBeVisible()
      expect(items()[2]).toBeVisible()
      expect(items()[3]).not.toBeVisible()
    })
  })

  it('guards empty filter_params and prevents boolean toggle from bouncing back to true (P2-24)', async () => {
    const user = userEvent.setup()
    await renderSource(
      createSource({
        filter_params: undefined as unknown as Record<string, unknown>,
        filter_ui: [],
        depends: undefined,
      }),
    )
    expect(latestMediaListRequest(mediaList).params).toEqual({})

    await renderSource(
      createSource({
        filter_params: { only_hd: true, mtype: 'movie' },
        filter_ui: [filterControl('关闭高清开关', 'only_hd', false)],
        depends: {},
      }),
    )

    await user.click(screen.getByRole('button', { name: '关闭高清开关' }))
    await waitFor(() => {
      expect(latestMediaListRequest(mediaList).params.only_hd).toBe(false)
    })
  })
})
