import UserProfile from '@/layouts/default/components/UserProfile.vue'
import { useUserStore } from '@/stores'
import { fireEvent, screen, waitFor } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { defineComponent, h, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  routerPush: vi.fn(),
  savedCssHandler: undefined as ((css: string) => Promise<void>) | undefined,
  removeMqlListener: vi.fn(),
}))

vi.mock('@/api', () => ({
  default: {
    get: mocks.apiGet,
    post: mocks.apiPost,
  },
}))

vi.mock('@/router', () => ({
  default: { push: mocks.routerPush },
}))

vi.mock('vue-toastification', () => ({
  useToast: () => ({ error: vi.fn(), success: vi.fn() }),
}))

vi.mock('@/composables/usePWA', () => ({
  usePWA: () => ({ appMode: ref(false), uiMode: ref('desktop'), setUIMode: vi.fn() }),
}))

vi.mock('@/composables/useSharedDialog', () => ({
  openSharedDialog: (_comp: unknown, _props: unknown, listeners?: { save?: (css: string) => Promise<void> }) => {
    if (listeners?.save) mocks.savedCssHandler = listeners.save
    return { close: vi.fn(), updateProps: vi.fn() }
  },
  clearSharedDialogs: vi.fn(),
}))

describe('UserProfile.vue custom CSS singleton & cleanup', () => {
  beforeEach(() => {
    mocks.apiGet.mockReset()
    mocks.apiPost.mockReset()
    mocks.routerPush.mockReset()
    mocks.removeMqlListener.mockReset()
    mocks.savedCssHandler = undefined
    document.getElementById('mp-user-custom-css')?.remove()

    vi.spyOn(window, 'matchMedia').mockImplementation(query => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: mocks.removeMqlListener,
      dispatchEvent: vi.fn(),
    }))

    mocks.apiGet.mockImplementation((url: string) => {
      if (url === 'system/setting/UserCustomCSS') {
        return Promise.resolve({ success: true, data: { value: 'body { --test-a: 1; }' } })
      }
      return Promise.resolve({ success: true })
    })
    mocks.apiPost.mockResolvedValue({ success: true })
  })

  afterEach(() => {
    document.getElementById('mp-user-custom-css')?.remove()
    vi.restoreAllMocks()
  })

  it('reuses singleton #mp-user-custom-css, updates DOM on save, removes on logout, and cleans up matchMedia on unmount', async () => {
    const adminRenderOptions = {
      global: { stubs: { VImg: true } },
      initialState: { user: { superUser: true } },
    }
    const view1 = await renderWithProviders(UserProfile, adminRenderOptions)
    const userStore = useUserStore()
    userStore.setSuperUser(true)

    await waitFor(() =>
      expect(document.getElementById('mp-user-custom-css')?.textContent).toBe('body { --test-a: 1; }'),
    )
    expect(document.querySelectorAll('#mp-user-custom-css')).toHaveLength(1)

    view1.unmount()
    expect(mocks.removeMqlListener).toHaveBeenCalledWith('change', expect.any(Function))
    // 卸载后应清理 #mp-user-custom-css，避免切回登录页或切换账号时样式残留
    expect(document.getElementById('mp-user-custom-css')).toBeNull()

    // 再次挂载仍复用同一个 #mp-user-custom-css 单例
    const view2 = await renderWithProviders(UserProfile, adminRenderOptions)
    await waitFor(() => expect(mocks.apiGet).toHaveBeenCalledTimes(2))
    expect(document.querySelectorAll('#mp-user-custom-css')).toHaveLength(1)

    // 打开菜单并保存新 CSS，即时更新 DOM（附加样式已平铺在一级菜单，无需二级嵌套弹窗）
    const avatarEl = view2.container.querySelector('.user-profile-avatar') as HTMLElement
    await fireEvent.click(avatarEl)
    const customCssItem = await screen.findByText('附加样式')
    await fireEvent.click(customCssItem)

    expect(mocks.savedCssHandler).toBeTypeOf('function')
    await mocks.savedCssHandler!('body { --test-b: 2; }')
    expect(document.getElementById('mp-user-custom-css')?.textContent).toBe('body { --test-b: 2; }')

    // 点击退出登录应移除 #mp-user-custom-css
    const logoutBtn = await screen.findByRole('button', { name: /退出登录/, hidden: true })
    await fireEvent.click(logoutBtn)
    expect(document.getElementById('mp-user-custom-css')).toBeNull()

    view2.unmount()
  })

  it('keeps default and same-origin avatars uncached, caches remote avatars, and falls back on load error', async () => {
    const ImageStub = defineComponent({
      name: 'VImg',
      props: { src: { type: String, default: '' } },
      emits: ['error'],
      setup(props, { emit }) {
        return () => h('img', { src: props.src, onError: () => emit('error') })
      },
    })

    const builtInSameOrigin = `${window.location.origin}/assets/avatar-1-legacy.png`
    const remoteAvatar = 'https://images.example.com/custom-avatar.png'

    const { container, pinia } = await renderWithProviders(UserProfile, {
      global: { stubs: { VImg: ImageStub } },
      initialState: {
        globalSettings: { data: { GLOBAL_IMAGE_CACHE: true } },
        user: { avatar: '', superUser: false },
      },
      stubActions: false,
    })
    const userStore = useUserStore(pinia)

    // 空头像直接展示内置 SVG 默认头像，不走图片缓存代理
    let img = container.querySelector('.user-profile-avatar img')!
    expect(img.getAttribute('src')).toMatch(/^data:image\/svg\+xml,/)
    expect(img.getAttribute('src')).not.toContain('system/cache/image')

    // 同源历史默认头像直出不走缓存代理，加载失败时回退内置默认头像
    userStore.setAvatar(builtInSameOrigin)
    await waitFor(() => {
      img = container.querySelector('.user-profile-avatar img')!
      expect(img.getAttribute('src')).toBe(builtInSameOrigin)
    })
    expect(img.getAttribute('src')).not.toContain('system/cache/image')

    await fireEvent.error(img)
    await waitFor(() => {
      img = container.querySelector('.user-profile-avatar img')!
      expect(img.getAttribute('src')).toMatch(/^data:image\/svg\+xml,/)
    })

    // 切换为远程自定义头像时清除失败态并按全局开关走缓存代理
    userStore.setAvatar(remoteAvatar)
    await waitFor(() => {
      img = container.querySelector('.user-profile-avatar img')!
      expect(img.getAttribute('src')).toContain(`system/cache/image?url=${encodeURIComponent(remoteAvatar)}`)
    })
  })
})
