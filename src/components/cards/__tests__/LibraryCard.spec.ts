import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cwd } from 'node:process'
import type { MediaServerLibrary } from '@/api/types'
import LibraryCard from '@/components/cards/LibraryCard.vue'
import { openMediaServerItem } from '@/utils/appDeepLink'
import { fireEvent } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { defineComponent, h } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/utils/appDeepLink', () => ({
  openMediaServerItem: vi.fn(),
}))

const VImgStub = defineComponent({
  inheritAttrs: false,
  props: {
    src: String,
  },
  emits: ['error', 'load'],
  setup:
    (props, { emit, slots }) =>
    () =>
      h('div', [
        h('img', {
          src: props.src,
          onError: () => emit('error'),
          onLoad: () => emit('load'),
        }),
        slots.default?.(),
      ]),
})

function createLibrary(overrides: Partial<MediaServerLibrary> = {}): MediaServerLibrary {
  return {
    id: 'lib-1',
    image: 'https://media.example.com/library.jpg',
    item_count: 128,
    name: '电影库',
    server: 'Emby',
    server_type: 'emby',
    ...overrides,
  }
}

describe('LibraryCard', () => {
  beforeEach(() => {
    vi.mocked(openMediaServerItem).mockReset()
  })

  it('renders library name, formats count corner, and opens media server item on click', async () => {
    const media = createLibrary({ item_count: 12500 })
    const { container, getByText } = await renderWithProviders(LibraryCard, {
      global: { stubs: { VImg: VImgStub } },
      props: { media },
    })

    expect(getByText('电影库')).toBeInTheDocument()
    expect(container.querySelector('.library-card-count-corner span')?.textContent).toBe('1.3万')

    await fireEvent.click(container.querySelector('.v-card')!)
    expect(openMediaServerItem).toHaveBeenCalledWith(media)
  })

  it('hides count corner when item_count is omitted and displays zero when item_count is 0', async () => {
    const emptyCount = await renderWithProviders(LibraryCard, {
      global: { stubs: { VImg: VImgStub } },
      props: { media: createLibrary({ item_count: undefined }) },
    })
    expect(emptyCount.container.querySelector('.library-card-count-corner')).toBeNull()
    emptyCount.unmount()

    const zeroCount = await renderWithProviders(LibraryCard, {
      global: { stubs: { VImg: VImgStub } },
      props: { media: createLibrary({ item_count: 0 }) },
    })
    expect(zeroCount.container.querySelector('.library-card-count-corner span')?.textContent).toBe('0')
  })

  it('uses theme on-primary foreground on count corner to preserve contrast under light/white primary colors', () => {
    const source = readFileSync(resolve(cwd(), 'src/components/cards/LibraryCard.vue'), 'utf8')

    expect(source).toMatch(/\.library-card-count-corner\s*\{[\s\S]*?color:\s*rgb\(var\(--v-theme-on-primary\)\);/)
    expect(source).not.toMatch(/\.library-card-count-corner\s*\{[^}]*color:\s*#fff;/)
    expect(source).toMatch(/\.library-card-count-corner span\s*\{[\s\S]*?z-index:\s*1;/)
  })
})
