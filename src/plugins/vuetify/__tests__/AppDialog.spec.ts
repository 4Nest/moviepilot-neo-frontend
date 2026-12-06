import { defineComponent, h } from 'vue'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { renderWithProviders } from '@tests/support/render'
import { NativeLayoutAdapter } from '@/native/layout'

function setViewport(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width, writable: true })
  window.dispatchEvent(new Event('resize'))
}

describe('AppDialog responsive fullscreen behavior', () => {
  let adapter: NativeLayoutAdapter

  beforeEach(() => {
    adapter = new NativeLayoutAdapter(document, window)
    adapter.setActive(false)
    setViewport(390)
  })

  afterEach(() => {
    adapter.setActive(false)
  })

  it('keeps bounded responsive dialogs floating instead of fullscreen on mobile web', async () => {
    const Host = defineComponent({
      template: `
        <VDialog :model-value="true" max-width="46rem" fullscreen>
          <VCard class="bounded-mobile-card">Bounded Content</VCard>
        </VDialog>
      `,
    })

    await renderWithProviders(Host)

    expect(document.querySelector('.bounded-mobile-card')).not.toBeNull()
    expect(document.querySelector('.v-dialog--fullscreen')).toBeNull()
  })

  it('preserves fullscreen for unbounded full-canvas dialogs like workflow editor', async () => {
    const Host = defineComponent({
      setup() {
        return () =>
          h(
            'div',
            h(
              defineComponent({
                template: `
                  <VDialog :model-value="true" fullscreen>
                    <VCard class="canvas-mobile-card">Canvas Content</VCard>
                  </VDialog>
                `,
              }),
            ),
          )
      },
    })

    await renderWithProviders(Host)

    expect(document.querySelector('.canvas-mobile-card')).not.toBeNull()
    expect(document.querySelector('.v-dialog--fullscreen')).not.toBeNull()
  })

  it('preserves responsive fullscreen when native chrome shell is active', async () => {
    adapter.setActive(true)
    const Host = defineComponent({
      template: `
        <VDialog :model-value="true" max-width="46rem" fullscreen>
          <VCard class="native-sheet-card">Native Sheet Content</VCard>
        </VDialog>
      `,
    })

    await renderWithProviders(Host)

    expect(document.querySelector('.native-sheet-card')).not.toBeNull()
    expect(document.querySelector('.v-dialog--fullscreen')).not.toBeNull()
  })
})
