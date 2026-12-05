import { useDynamicHeaderTab, type DynamicHeaderTabConfig } from '@/composables/useDynamicHeaderTab'
import { attachRouterNavigationGuards } from '@/router'
import { useAuthStore, useUserStore } from '@/stores'
import { BackgroundManager } from '@/utils/backgroundManager'
import { waitForServiceWorker } from '@/utils/badge'
import { evaluateSafeExpression } from '@/utils/safeExpression'
import { sanitizeHtml } from '@/utils/safeHtml'
import {
  isSafeHttpUrl,
  openSafeExternalUrl,
  sanitizeExternalUrl,
  sanitizeHttpUrl,
  sanitizeNavigationUrl,
} from '@/utils/safeUrl'
import { themeManager } from '@/utils/themeManager'
import { createPinia, setActivePinia } from 'pinia'
import { mount } from '@vue/test-utils'
import { defineComponent, h, KeepAlive, nextTick, ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

describe('Wave 3 security & infrastructure hardening', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('safeUrl strictly allows http(s) URLs and forces noopener,noreferrer on window.open', () => {
    expect(isSafeHttpUrl('https://example.com/path?a=1')).toBe(true)
    expect(isSafeHttpUrl('http://127.0.0.1:3000')).toBe(true)
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false)
    expect(isSafeHttpUrl('  Java\tScript:alert(1)')).toBe(false)
    expect(isSafeHttpUrl('data:text/html,<script>alert(1)</script>')).toBe(false)
    expect(sanitizeHttpUrl('vbscript:msgbox(1)')).toBeNull()

    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null)
    openSafeExternalUrl('javascript:alert(1)')
    expect(openSpy).not.toHaveBeenCalled()

    openSafeExternalUrl('https://github.com/4Nest/moviepilot-neo')
    expect(openSpy).toHaveBeenCalledWith('https://github.com/4Nest/moviepilot-neo', '_blank', 'noopener,noreferrer')

    // 拦截 // 与 /\ 协议相对路径开放重定向
    expect(sanitizeNavigationUrl('/setting?tab=site', { allowRelative: true })).toBe('/setting?tab=site')
    expect(sanitizeNavigationUrl('#anchor', { allowRelative: true })).toBe('#anchor')
    expect(sanitizeNavigationUrl('//evil.com/phish', { allowRelative: true })).toBeNull()
    expect(sanitizeNavigationUrl('/\\evil.com/phish', { allowRelative: true })).toBeNull()

    // 默认拦截 magnet:，显式传 allowMagnet 时放行 magnet: 并持续拦截危险协议
    expect(sanitizeExternalUrl('magnet:?xt=urn:btih:abc123')).toBeNull()
    expect(sanitizeExternalUrl('magnet:?xt=urn:btih:abc123', { allowMagnet: true })).toBe('magnet:?xt=urn:btih:abc123')
    expect(sanitizeExternalUrl('javascript:alert(1)', { allowMagnet: true })).toBeNull()

    openSpy.mockClear()
    openSafeExternalUrl('magnet:?xt=urn:btih:abc123', '_blank', { allowMagnet: true })
    expect(openSpy).toHaveBeenCalledWith('magnet:?xt=urn:btih:abc123', '_blank', 'noopener,noreferrer')
  })

  it('safeExpression evaluates safe plugin expressions and blocks prototype/global/function escapes', () => {
    const model = {
      count: 3,
      mode: 'tv',
      tags: ['4k', 'hdr'],
      nested: { active: true },
    }
    expect(evaluateSafeExpression("mode === 'tv' && count >= 2", model)).toBe(true)
    expect(evaluateSafeExpression("tags.includes('4k') ? 'ok' : 'no'", model)).toBe('ok')
    expect(evaluateSafeExpression('nested?.active ?? false', model)).toBe(true)
    expect(evaluateSafeExpression('missing?.deep ?? "fallback"', model)).toBe('fallback')

    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(evaluateSafeExpression('constructor', model, 'blocked')).toBe('blocked')
    expect(evaluateSafeExpression('__proto__', model, 'blocked')).toBe('blocked')
    expect(evaluateSafeExpression('alert(1)', model, 'blocked')).toBe('blocked')
    expect(evaluateSafeExpression('window.location', model, 'blocked')).toBeUndefined()
  })

  it('safeHtml strips dangerous tags, event handlers, pseudo-protocol links and unsafe styles', () => {
    const dirty =
      '<div onclick="alert(1)" style="color: green; background-image: url(javascript:alert(1))">ok</div><script>evil()</script><iframe src="https://x.test"></iframe><a href="javascript:evil()">bad</a>'
    const clean = sanitizeHtml(dirty)
    expect(clean).toContain('ok')
    expect(clean).toContain('color: green')
    expect(clean).not.toContain('onclick')
    expect(clean).not.toContain('script')
    expect(clean).not.toContain('iframe')
    expect(clean).not.toContain('javascript:')

    const blankLink = sanitizeHtml('<a href="https://example.com" target="_blank" rel="opener nofollow">link</a>')
    expect(blankLink).toContain('noopener')
    expect(blankLink).toContain('noreferrer')
    expect(blankLink).toContain('nofollow')
    expect(blankLink).not.toMatch(/\bopener\b/)
  })

  it('BackgroundManager re-initializes lifecycle listeners when overwriting the last remaining timer', () => {
    vi.useFakeTimers()
    const addWindowListener = vi.spyOn(window, 'addEventListener')
    const manager = new BackgroundManager()

    const cb1 = vi.fn()
    const cb2 = vi.fn()
    manager.addTimer('only-timer', cb1, 1000, { skipInitialRun: true })
    const initialBeforeUnloadAdds = addWindowListener.mock.calls.filter(
      ([evt]) => String(evt) === 'beforeunload',
    ).length
    expect(initialBeforeUnloadAdds).toBe(1)

    // 覆盖唯一 timer 不得使生命周期监听失效，必须重新挂载 beforeunload 监听
    manager.addTimer('only-timer', cb2, 1000, { skipInitialRun: true })
    const afterOverwriteAdds = addWindowListener.mock.calls.filter(([evt]) => String(evt) === 'beforeunload').length
    expect(afterOverwriteAdds).toBe(2)

    vi.advanceTimersByTime(1000)
    expect(cb1).not.toHaveBeenCalled()
    expect(cb2).toHaveBeenCalledTimes(1)
    manager.destroy()
  })

  it('waitForServiceWorker stops polling and removes controllerchange listener on timeout', async () => {
    vi.useFakeTimers()
    const addListener = vi.fn()
    const removeListener = vi.fn()
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        controller: null,
        addEventListener: addListener,
        removeEventListener: removeListener,
      },
    })

    const promise = waitForServiceWorker(600)
    await vi.advanceTimersByTimeAsync(600)
    const result = await promise
    expect(result).toBeNull()
    expect(removeListener).toHaveBeenCalledWith('controllerchange', expect.any(Function))
    // 超时后不再遗留 200ms 无限递归定时器
    expect(vi.getTimerCount()).toBe(0)
  })

  it('themeManager appends link before awaiting onload so CSS loading resolves without deadlock', async () => {
    themeManager.registerTheme('custom-test', '/themes/custom-test.css')
    const appendSpy = vi.spyOn(document.head, 'appendChild').mockImplementation((node: Node) => {
      const link = node as HTMLLinkElement
      queueMicrotask(() => {
        link.onload?.(new Event('load'))
      })
      return node
    })

    await themeManager.setTheme('custom-test')
    expect(appendSpy).toHaveBeenCalled()
    expect(themeManager.isThemeLoaded('custom-test')).toBe(true)
    themeManager.unloadTheme('custom-test')
  })

  it('router guard rejects empty string token as unauthenticated', async () => {
    const authStore = useAuthStore()
    const userStore = useUserStore()
    authStore.token = ''
    userStore.superUser = true

    const testRouter = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/login', component: defineComponent({ render: () => h('div', 'login') }) },
        {
          path: '/dashboard',
          meta: { requiresAuth: true },
          component: defineComponent({ render: () => h('div', 'dash') }),
        },
      ],
    })
    attachRouterNavigationGuards(testRouter)

    await testRouter.push('/dashboard')
    await testRouter.isReady()
    expect(testRouter.currentRoute.value.path).toBe('/login')
  })

  it('useDynamicHeaderTab ignores background updates when KeepAlive page is deactivated and passes ownerId on unregister', async () => {
    const registerMock = vi.fn<(tab: DynamicHeaderTabConfig) => void>()
    const unregisterMock = vi.fn<(routePath?: string, ownerId?: string) => void>()
    const activeTab = ref('tab1')
    const tabItems = ref([{ title: 'Tab 1', tab: 'tab1' }])

    const testRouter = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/page-a', component: defineComponent({ render: () => h('div') }) },
        { path: '/page-b', component: defineComponent({ render: () => h('div') }) },
      ],
    })
    await testRouter.push('/page-a')
    await testRouter.isReady()

    const PageA = defineComponent({
      name: 'PageA',
      setup() {
        const { registerHeaderTab } = useDynamicHeaderTab()
        registerHeaderTab({
          items: tabItems,
          modelValue: activeTab,
          enableStateRestore: false,
        })
        return () => h('div', 'page-a')
      },
    })
    const PageB = defineComponent({
      name: 'PageB',
      setup: () => () => h('div', 'page-b'),
    })

    const currentView = ref<'a' | 'b'>('a')
    const Host = defineComponent({
      setup() {
        return () => h(KeepAlive, null, { default: () => h(currentView.value === 'a' ? PageA : PageB) })
      },
    })

    const wrapper = mount(Host, {
      global: {
        plugins: [testRouter],
        provide: {
          registerDynamicHeaderTab: registerMock,
          unregisterDynamicHeaderTab: unregisterMock,
        },
      },
    })

    expect(registerMock).toHaveBeenCalled()
    const registeredOwnerId = registerMock.mock.calls[0][0].ownerId
    expect(registeredOwnerId).toBeTruthy()

    // 切到页面 B（KeepAlive 使 PageA 失活）
    await testRouter.push('/page-b')
    currentView.value = 'b'
    await nextTick()

    expect(unregisterMock).toHaveBeenCalledWith('/page-a', registeredOwnerId)
    registerMock.mockClear()

    // 后台修改 PageA 的 activeTab 与 items 不得覆盖当前页 B 的顶栏
    activeTab.value = 'tab2'
    tabItems.value = [{ title: 'Updated', tab: 'tab2' }]
    await nextTick()
    expect(registerMock).not.toHaveBeenCalled()

    wrapper.unmount()
  })
})
