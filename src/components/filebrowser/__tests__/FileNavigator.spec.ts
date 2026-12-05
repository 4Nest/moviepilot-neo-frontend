import FileNavigator from '@/components/filebrowser/FileNavigator.vue'
import type { EndPoints, FileItem } from '@/api/types'
import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick } from 'vue'
import type { AxiosInstance } from 'axios'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  isMobile: { value: true },
}))

vi.mock('vuetify', async importOriginal => {
  const actual = await importOriginal<typeof import('vuetify')>()
  return {
    ...actual,
    useDisplay: () => ({ smAndDown: mocks.isMobile }),
  }
})

vi.mock('@/composables/useAvailableHeight', () => ({
  useAvailableHeight: () => ({ availableHeight: { value: 500 } }),
}))

const VirtualScrollStub = defineComponent({
  name: 'VVirtualScroll',
  props: {
    items: {
      type: Array,
      default: () => [],
    },
  },
  setup(props, { slots }) {
    return () =>
      h(
        'div',
        props.items.map(item => slots.default?.({ item })),
      )
  },
})

function mountNavigator(
  request = vi.fn().mockResolvedValue([]),
  overrides: { currentPath?: string; items?: FileItem[] } = {},
) {
  const axios = Object.assign(vi.fn(), { request }) as unknown as AxiosInstance
  const endpoint = { method: 'post', url: '/unused' }
  const endpoints: EndPoints = {
    delete: endpoint,
    download: endpoint,
    image: endpoint,
    list: { method: 'post', url: '/storage/list?sort={sort}' },
    mkdir: endpoint,
    rename: endpoint,
  }

  return mount(FileNavigator, {
    props: {
      axios,
      currentPath: '/',
      endpoints,
      items: [],
      storage: 'local',
      ...overrides,
    },
    global: {
      stubs: {
        VCard: { template: '<div class="file-navigator"><slot /></div>' },
        VIcon: true,
        VProgressCircular: true,
        VVirtualScroll: VirtualScrollStub,
      },
    },
  })
}

describe('FileNavigator directory tree', () => {
  beforeEach(() => {
    mocks.isMobile.value = false
  })

  it('does not render the directory tree on a mobile viewport', () => {
    mocks.isMobile.value = true
    const wrapper = mountNavigator()

    expect(wrapper.find('.file-navigator').exists()).toBe(false)
  })

  it('renders only directories from the current file list', () => {
    const wrapper = mountNavigator(vi.fn(), {
      items: [
        { name: 'movies', path: '/movies', storage: 'local', type: 'dir' },
        { name: 'readme.txt', path: '/readme.txt', storage: 'local', type: 'file' },
      ],
    })

    expect(wrapper.text()).toContain('movies')
    expect(wrapper.text()).not.toContain('readme.txt')
  })

  it('emits root and directory navigation from visible rows with normalized trailing slash', async () => {
    const directory = { name: 'movies', path: '/movies', storage: 'local', type: 'dir' }
    const wrapper = mountNavigator(vi.fn(), { items: [directory] })

    await wrapper.get('.root-item').trigger('click')
    await wrapper.findAll('.folder-content')[1].trigger('click')

    expect(wrapper.emitted('navigate')).toEqual([
      [{ name: '/', path: '/', storage: 'local', type: 'dir' }],
      [{ name: 'movies', path: '/movies/', storage: 'local', type: 'dir' }],
    ])
  })

  it('loads and filters child directories with the configured list endpoint', async () => {
    const request = vi.fn().mockResolvedValue([
      { name: 'Season 01', path: '/shows/Season 01', storage: 'local', type: 'dir' },
      { name: 'poster.jpg', path: '/shows/poster.jpg', storage: 'local', type: 'file' },
    ])
    const wrapper = mountNavigator(request, {
      items: [{ name: 'shows', path: '/shows', storage: 'local', type: 'dir' }],
    })

    await wrapper.get('.folder-toggle').trigger('click')
    await nextTick()

    expect(request).toHaveBeenCalledWith({
      data: { name: 'shows', path: '/shows/', storage: 'local', type: 'dir' },
      method: 'post',
      url: '/storage/list?sort=name',
    })
    expect(wrapper.text()).toContain('Season 01')
    expect(wrapper.text()).not.toContain('poster.jpg')
  })

  it('reuses cached children when a directory is collapsed and expanded again', async () => {
    const request = vi
      .fn()
      .mockResolvedValue([{ name: 'Season 01', path: '/shows/Season 01', storage: 'local', type: 'dir' }])
    const wrapper = mountNavigator(request, {
      items: [{ name: 'shows', path: '/shows', storage: 'local', type: 'dir' }],
    })

    await wrapper.get('.folder-toggle').trigger('click')
    await nextTick()
    await wrapper.get('.folder-toggle').trigger('click')
    await wrapper.get('.folder-toggle').trigger('click')
    await nextTick()

    expect(request).toHaveBeenCalledOnce()
  })

  it('loads uncached ancestors needed by the current path and matches trailing-slash directories', async () => {
    const requestedPaths: string[] = []
    const request = vi.fn().mockImplementation(({ data }: { data: FileItem }) => {
      requestedPaths.push(data.path)
      if (data.path === '/') {
        return [{ name: 'shows', path: '/shows/', storage: 'local', type: 'dir' }]
      }
      if (data.path === '/shows/') {
        return [{ name: 'Season 01', path: '/shows/Season 01/', storage: 'local', type: 'dir' }]
      }
      return []
    })

    const wrapper = mountNavigator(request, { currentPath: '/shows/Season 01/' })
    await nextTick()
    await nextTick()
    await nextTick()

    expect(requestedPaths).toEqual(['/', '/shows/'])
    expect(wrapper.text()).toContain('shows')
    expect(wrapper.text()).toContain('Season 01')
  })

  it('clears cached tree state and reloads root directories when storage changes', async () => {
    const request = vi.fn().mockImplementation(({ data }: { data: FileItem }) => {
      if (data.storage === 'local') {
        return [{ name: 'local-dir', path: '/local-dir/', storage: 'local', type: 'dir' }]
      }
      return [{ name: 'cloud-dir', path: '/cloud-dir/', storage: 'rclone', type: 'dir' }]
    })

    const wrapper = mountNavigator(request)
    await nextTick()
    await nextTick()
    expect(wrapper.text()).toContain('local-dir')

    await wrapper.setProps({ storage: 'rclone' })
    await nextTick()
    await nextTick()

    expect(wrapper.text()).not.toContain('local-dir')
    expect(wrapper.text()).toContain('cloud-dir')
  })

  it('preserves Windows drive prefixes and ignores stale storage responses and mismatched items on storage switch', async () => {
    let resolveOldStorage!: (value: FileItem[]) => void
    const requestedPaths: string[] = []
    const request = vi.fn().mockImplementation(({ data }: { data: FileItem }) => {
      requestedPaths.push(`${data.storage}:${data.path}`)
      if (data.storage === 'local' && data.path === '/') {
        return new Promise<FileItem[]>(resolve => {
          resolveOldStorage = resolve
        })
      }
      if (data.storage === 'rclone' && data.path === '/') {
        return Promise.resolve([{ name: 'remote-root', path: '/remote-root/', storage: 'rclone', type: 'dir' }])
      }
      return Promise.resolve([])
    })

    const wrapper = mountNavigator(request, { currentPath: 'C:\\Movies\\SciFi\\' })
    await nextTick()

    // 切换存储并传入旧存储的 items，旧 items 不应污染新存储缓存
    await wrapper.setProps({
      storage: 'rclone',
      currentPath: '/',
      items: [{ name: 'stale-local', path: '/stale-local/', storage: 'local', type: 'dir' }],
    })
    await nextTick()
    await nextTick()

    // 前一个存储的慢请求随后返回，应被代际守卫丢弃
    resolveOldStorage([{ name: 'late-local', path: 'C:/Movies/', storage: 'local', type: 'dir' }])
    await nextTick()
    await nextTick()

    expect(wrapper.text()).toContain('remote-root')
    expect(wrapper.text()).not.toContain('late-local')
    expect(wrapper.text()).not.toContain('stale-local')
    expect(requestedPaths).not.toContain('local:/C:/Movies/')
  })
})
