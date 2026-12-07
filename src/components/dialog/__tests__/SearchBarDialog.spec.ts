import SearchBarDialog from '@/components/dialog/SearchBarDialog.vue'
import { defineComponent, h, ref } from 'vue'
import { fireEvent, screen, waitFor, within } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { renderWithProviders } from '@tests/support/render'
import { beforeEach, describe, expect, it } from 'vitest'

async function renderSearchBar(options: { superUser?: boolean } = {}) {
  return renderWithProviders(SearchBarDialog, {
    initialState: {
      user: {
        superUser: options.superUser ?? true,
      },
    },
    props: {
      modelValue: true,
      showActivator: true,
    },
  })
}

function getSearchItem(title: string): HTMLElement {
  const item = screen.getByText(title).closest('.v-list-item')
  if (!(item instanceof HTMLElement)) throw new Error(`Search item not found: ${title}`)
  return item
}

function setViewport(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width, writable: true })
  window.dispatchEvent(new Event('resize'))
}

describe('SearchBarDialog media source selection', () => {
  beforeEach(() => {
    localStorage.clear()
    setViewport(1280)
  })

  it('defaults media searches to TheMovieDB', async () => {
    const user = userEvent.setup()
    const { router } = await renderSearchBar()
    const input = await screen.findByPlaceholderText('搜索电影、剧集以及更多...')

    expect(input.getAttribute('id')).toBe('global-media-search')
    expect(input.getAttribute('aria-label')).toBe('搜索电影、剧集以及更多...')

    await user.type(input, '流浪地球{Enter}')

    await waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/browse/media/search')
      expect(router.currentRoute.value.query).toEqual({
        source: 'themoviedb',
        title: '流浪地球',
        type: 'media',
      })
    })
  })

  it('submits the mobile search form from the software keyboard action', async () => {
    setViewport(390)
    const user = userEvent.setup()
    const { router } = await renderSearchBar()
    const input = await screen.findByPlaceholderText('搜索电影、剧集以及更多...')

    expect(input).toHaveAttribute('type', 'search')
    expect(input).toHaveAttribute('inputmode', 'search')
    expect(input).toHaveAttribute('enterkeyhint', 'search')
    const form = input.closest('form')
    expect(form).not.toBeNull()

    await user.type(input, '流浪地球')
    await fireEvent.submit(form as HTMLFormElement)

    await waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/browse/media/search')
      expect(router.currentRoute.value.query).toEqual({
        source: 'themoviedb',
        title: '流浪地球',
        type: 'media',
      })
    })
  })

  it('uses the native input value when submit precedes compositionend', async () => {
    setViewport(390)
    const { router } = await renderSearchBar()
    const input = await screen.findByPlaceholderText('搜索电影、剧集以及更多...')
    const form = input.closest('form') as HTMLFormElement

    await fireEvent.compositionStart(input)
    await fireEvent.input(input, { target: { value: '流浪地球' } })
    expect(router.currentRoute.value.path).not.toBe('/browse/media/search')
    await fireEvent.submit(form)

    await waitFor(() => {
      expect(router.currentRoute.value.query).toEqual({
        source: 'themoviedb',
        title: '流浪地球',
        type: 'media',
      })
    })
  })

  it('submits from the WebKit search event used by iOS Safari', async () => {
    setViewport(390)
    const { router } = await renderSearchBar()
    const input = await screen.findByPlaceholderText('搜索电影、剧集以及更多...')

    await fireEvent.input(input, { target: { value: '海贼王' } })
    await fireEvent(input, new Event('search', { bubbles: true, cancelable: true }))

    await waitFor(() => {
      expect(router.currentRoute.value.query).toEqual({
        source: 'themoviedb',
        title: '海贼王',
        type: 'media',
      })
    })
  })

  it('submits from the iOS line-break input fallback', async () => {
    setViewport(390)
    const { router } = await renderSearchBar()
    const input = await screen.findByPlaceholderText('搜索电影、剧集以及更多...')

    await fireEvent.input(input, { target: { value: '海贼王' } })
    await fireEvent(
      input,
      new InputEvent('beforeinput', {
        bubbles: true,
        cancelable: true,
        inputType: 'insertLineBreak',
      }),
    )

    await waitFor(() => {
      expect(router.currentRoute.value.query.title).toBe('海贼王')
    })
  })

  it('submits once when the keyboard emits keydown and keyup around submit', async () => {
    setViewport(390)
    const { router } = await renderSearchBar()
    const input = await screen.findByPlaceholderText('搜索电影、剧集以及更多...')
    const form = input.closest('form') as HTMLFormElement

    await userEvent.setup().type(input, '流浪地球')
    await fireEvent.keyDown(input, { key: 'Enter', keyCode: 13 })
    await fireEvent.submit(form)
    await fireEvent.keyUp(input, { key: 'Enter', keyCode: 13 })

    await waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/browse/media/search')
      expect(router.currentRoute.value.query.title).toBe('流浪地球')
    })
  })

  it('places supported sources inside each search item and uses the selected source', async () => {
    const user = userEvent.setup()
    const { router } = await renderSearchBar()
    const input = await screen.findByPlaceholderText('搜索电影、剧集以及更多...')

    await user.type(input, '芙莉莲')
    const mediaItem = getSearchItem('电影、电视剧')
    const collectionItem = getSearchItem('系列合集')
    const personItem = getSearchItem('演员')

    const mediaGroup = within(mediaItem).getByRole('group', { name: '电影、电视剧搜索数据源' })
    const personGroup = within(personItem).getByRole('group', { name: '演员搜索数据源' })

    expect(within(mediaGroup).getAllByRole('button')).toHaveLength(4)
    expect(within(collectionItem).queryByRole('group', { name: '系列合集搜索数据源' })).not.toBeInTheDocument()
    expect(within(personGroup).getAllByRole('button')).toHaveLength(2)
    expect(within(mediaGroup).getByRole('button', { name: '使用 TheMovieDb 搜索' })).toHaveClass(
      'media-source-button--active',
    )

    await user.click(within(mediaGroup).getByRole('button', { name: '使用 AniList 搜索' }))
    await user.click(input)
    await user.keyboard('{Enter}')

    await waitFor(() => {
      expect(router.currentRoute.value.query).toEqual({
        source: 'anilist',
        title: '芙莉莲',
        type: 'media',
      })
    })
  })

  it('searches actors with the selected supported source', async () => {
    const user = userEvent.setup()
    const { router } = await renderSearchBar()
    const input = await screen.findByPlaceholderText('搜索电影、剧集以及更多...')

    await user.type(input, '刘德华')
    const personItem = getSearchItem('演员')

    const personGroup = within(personItem).getByRole('group', { name: '演员搜索数据源' })
    await user.click(within(personGroup).getByRole('button', { name: '使用 豆瓣 搜索' }))
    await user.click(personItem)

    await waitFor(() => {
      expect(router.currentRoute.value.query).toEqual({
        source: 'douban',
        title: '刘德华',
        type: 'person',
      })
    })
  })

  it('shows torrent site search without subtitle search entry when typing a keyword', async () => {
    const user = userEvent.setup()
    const { router } = await renderSearchBar()
    const input = await screen.findByPlaceholderText('搜索电影、剧集以及更多...')

    await user.type(input, '星际穿越')
    expect(await screen.findByText('在站点中搜索种子资源')).toBeInTheDocument()
    expect(screen.queryByText('在站点中搜索字幕资源')).not.toBeInTheDocument()
    expect(screen.queryByText('相关字幕')).not.toBeInTheDocument()

    await user.click(getSearchItem('在站点中搜索种子资源'))
    await waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/resource')
      expect(router.currentRoute.value.query).toEqual({
        area: 'title',
        keyword: '星际穿越',
        sites: '',
      })
    })
  })

  it('exposes nativePanel with single-select media sources and NEO resource actions', async () => {
    const dialogRef = ref<InstanceType<typeof SearchBarDialog> | null>(null)
    const Host = defineComponent({
      setup() {
        return () => h(SearchBarDialog, { ref: dialogRef, modelValue: false, showActivator: false })
      },
    })
    const { router } = await renderWithProviders(Host, {
      initialState: {
        user: {
          superUser: true,
        },
      },
    })

    const initialPanel = dialogRef.value?.nativePanel()
    expect(initialPanel?.title).toBe('搜索')
    expect(initialPanel?.sections.find(s => s.id === 'actions')?.items).toEqual([])

    initialPanel?.onQuery?.('沙丘')
    const queriedPanel = dialogRef.value?.nativePanel()
    const actionItems = queriedPanel?.sections.find(s => s.id === 'actions')?.items ?? []
    expect(actionItems.map(item => item.id)).toEqual([
      'media-media',
      'media-collection',
      'media-person',
      'resource-torrent',
      'shares',
      'history',
    ])

    const mediaAction = actionItems.find(item => item.id === 'media-media')
    const doubanOption = mediaAction?.children?.find(child => child.id === 'source-media-douban')
    expect(doubanOption?.selected).toBe(false)
    doubanOption?.invoke?.()

    const updatedPanel = dialogRef.value?.nativePanel()
    const updatedMediaAction = updatedPanel?.sections
      .find(s => s.id === 'actions')
      ?.items.find(item => item.id === 'media-media')
    expect(updatedMediaAction?.children?.find(child => child.id === 'source-media-douban')?.selected).toBe(true)

    updatedMediaAction?.children?.find(child => child.id === 'run-media')?.invoke?.()
    await waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/browse/media/search')
      expect(router.currentRoute.value.query).toEqual({
        source: 'douban',
        title: '沙丘',
        type: 'media',
      })
    })
  })

  it('allows desktop Enter submission after pressing Escape to close the dropdown (P1-15)', async () => {
    const open = ref(true)
    const Host = defineComponent({
      setup() {
        return () =>
          h(SearchBarDialog, {
            modelValue: open.value,
            showActivator: true,
            'onUpdate:modelValue': (val: boolean) => {
              open.value = val
            },
          })
      },
    })
    const user = userEvent.setup()
    const { router } = await renderWithProviders(Host, {
      initialRoute: '/dashboard',
    })
    const input = await screen.findByPlaceholderText('搜索电影、剧集以及更多...')

    await user.click(input)
    await user.keyboard('{Escape}')
    expect(open.value).toBe(false)

    await user.type(input, 'Interstellar{Enter}')

    await waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/browse/media/search')
      expect(router.currentRoute.value.query).toEqual({
        source: 'themoviedb',
        title: 'Interstellar',
        type: 'media',
      })
    })
  })

  it('rejects whitespace-only queries and tolerates malformed MP_RecentSearches storage', async () => {
    localStorage.setItem('MP_RecentSearches', '{broken-json')
    const user = userEvent.setup()
    const { router } = await renderSearchBar()
    const input = await screen.findByPlaceholderText('搜索电影、剧集以及更多...')

    expect(localStorage.getItem('MP_RecentSearches')).toBeNull()

    await user.type(input, '   {Enter}')
    expect(router.currentRoute.value.path).not.toBe('/browse/media/search')
    expect(screen.queryByText('在站点中搜索种子资源')).not.toBeInTheDocument()
    expect(localStorage.getItem('MP_RecentSearches')).toBeNull()

    await user.clear(input)
    await user.type(input, '  盗梦空间  {Enter}')
    await waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/browse/media/search')
      expect(router.currentRoute.value.query.title).toBe('盗梦空间')
    })
    expect(JSON.parse(localStorage.getItem('MP_RecentSearches') || '[]')).toEqual(['盗梦空间'])
  })

  it('supports removing individual recent searches and clearing all recent searches', async () => {
    localStorage.setItem('MP_RecentSearches', JSON.stringify(['盗梦空间', '星际穿越', '三体']))
    const user = userEvent.setup()
    await renderSearchBar()

    expect(await screen.findByText('盗梦空间')).toBeInTheDocument()
    expect(screen.getByText('星际穿越')).toBeInTheDocument()
    expect(screen.getByText('三体')).toBeInTheDocument()

    // 删除单条「星际穿越」，不误填输入框且立即同步 localStorage
    await user.click(screen.getByRole('button', { name: '删除搜索记录 星际穿越' }))
    expect(screen.queryByText('星际穿越')).not.toBeInTheDocument()
    expect(screen.getByText('盗梦空间')).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem('MP_RecentSearches') || '[]')).toEqual(['盗梦空间', '三体'])
    expect(screen.getByPlaceholderText('搜索电影、剧集以及更多...')).toHaveValue('')

    // 一键清空全部最近搜索，清理 localStorage 并回到空态提示
    await user.click(screen.getByTestId('clear-recent-searches-btn'))
    expect(screen.queryByText('盗梦空间')).not.toBeInTheDocument()
    expect(screen.queryByText('三体')).not.toBeInTheDocument()
    expect(localStorage.getItem('MP_RecentSearches')).toBeNull()
    expect(screen.getByText('输入关键字开始搜索')).toBeInTheDocument()
  })

  it('closes the search dropdown menu before opening SearchSiteDialog', async () => {
    const open = ref(false)
    const Host = defineComponent({
      setup() {
        return () =>
          h(SearchBarDialog, {
            modelValue: open.value,
            showActivator: true,
            'onUpdate:modelValue': (val: boolean) => {
              open.value = val
            },
          })
      },
    })
    const user = userEvent.setup()
    await renderWithProviders(Host, {
      initialState: {
        user: {
          superUser: true,
        },
      },
    })

    const input = await screen.findByPlaceholderText('搜索电影、剧集以及更多...')
    await user.type(input, '沙丘')
    expect(open.value).toBe(true)

    const selectSitesBtn = await screen.findByRole('button', { name: '选择站点' })
    await user.click(selectSitesBtn)

    await waitFor(() => {
      expect(open.value).toBe(false)
      expect(document.querySelector('.site-dialog')).not.toBeNull()
    })
  })

  it('renders mobile search as a non-fullscreen floating dialog with a header close button', async () => {
    setViewport(390)
    const open = ref(true)
    const Host = defineComponent({
      setup() {
        return () =>
          h(SearchBarDialog, {
            modelValue: open.value,
            showActivator: true,
            'onUpdate:modelValue': (val: boolean) => {
              open.value = val
            },
          })
      },
    })
    const user = userEvent.setup()
    await renderWithProviders(Host, {
      initialState: {
        user: {
          superUser: true,
        },
      },
    })

    await screen.findByPlaceholderText('搜索电影、剧集以及更多...')
    expect(document.querySelector('.v-dialog--fullscreen')).toBeNull()
    expect(document.querySelector('.search-dialog-mobile-content')).not.toBeNull()
    expect(document.querySelector('.search-footer-mobile')).toBeNull()

    const closeBtn = screen.getByRole('button', { name: '关闭' })
    await user.click(closeBtn)
    await waitFor(() => {
      expect(open.value).toBe(false)
    })
  })
})
