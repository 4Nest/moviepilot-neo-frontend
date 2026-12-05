import PluginAppPage from '@/pages/plugin-app.vue'
import { renderWithProviders } from '@tests/support/render'
import { fireEvent, screen, waitFor } from '@testing-library/vue'
import { KeepAlive, defineComponent, h, inject, nextTick, reactive, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  api: { get: vi.fn(), post: vi.fn() },
  loadRemoteAppPageComponent: vi.fn(),
  nativeSubscribe: vi.fn(),
  route: undefined as unknown as { path?: string; params: { navKey?: string; pluginId?: string } },
  toast: { error: vi.fn(), success: vi.fn() },
}))

vi.mock('@/api', () => ({
  default: mocks.api,
}))

vi.mock('@/utils/federationLoader', () => ({
  loadRemoteAppPageComponent: (...args: unknown[]) => mocks.loadRemoteAppPageComponent(...args),
}))

vi.mock('@/composables/usePluginNativeSubscribe', () => ({
  usePluginNativeSubscribe: () => mocks.nativeSubscribe,
}))

vi.mock('vue-toastification', () => ({
  useToast: () => mocks.toast,
}))

vi.mock('vue-router', async importOriginal => ({
  ...(await importOriginal<typeof import('vue-router')>()),
  useRoute: () => mocks.route,
}))

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, reject, resolve }
}

function remotePage(label: string) {
  return defineComponent({
    name: `${label}RemotePage`,
    props: {
      api: Object,
      nativeSubscribe: Function,
      navKey: String,
      pluginId: String,
    },
    setup: () => () => h('div', label),
  })
}

function capabilityPage() {
  return defineComponent({
    name: 'CapabilityRemotePage',
    props: {
      api: Object,
      nativeSubscribe: Function,
      navKey: String,
      pluginId: String,
    },
    emits: ['action'],
    setup(props, { emit }) {
      const injectedToast = inject('moviepilot:toast')
      const injectedNativeSubscribe = inject('moviepilot:nativeSubscribe')
      return () =>
        h(
          'button',
          { onClick: () => emit('action') },
          [
            props.pluginId,
            props.navKey,
            props.api === mocks.api,
            props.nativeSubscribe === mocks.nativeSubscribe,
            injectedToast === mocks.toast,
            injectedNativeSubscribe === mocks.nativeSubscribe,
          ].join(':'),
        )
    },
  })
}

describe('plugin-app page', () => {
  beforeEach(() => {
    mocks.loadRemoteAppPageComponent.mockReset()
    mocks.api.get.mockReset()
    mocks.api.post.mockReset()
    mocks.nativeSubscribe.mockReset()
    mocks.route = reactive({ params: { navKey: 'main', pluginId: 'alpha' } })
    mocks.toast.error.mockReset()
    mocks.toast.success.mockReset()
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('shows loading, forwards host props and provides the same host capabilities', async () => {
    const pageLoad = deferred<ReturnType<typeof capabilityPage>>()
    mocks.route.params.navKey = 'settings'
    mocks.loadRemoteAppPageComponent.mockReturnValue(pageLoad.promise)

    const { container } = await renderWithProviders(PluginAppPage)
    expect(container.querySelector('.v-skeleton-loader')).toBeInTheDocument()

    pageLoad.resolve(capabilityPage())
    const remoteAction = await screen.findByRole('button', {
      name: 'alpha:settings:true:true:true:true',
    })
    await fireEvent.click(remoteAction)

    expect(remoteAction).toBeInTheDocument()
    expect(mocks.loadRemoteAppPageComponent).toHaveBeenCalledWith('alpha', 'settings')
  })

  it('uses main when the optional nav key is absent', async () => {
    mocks.route.params.navKey = undefined
    mocks.loadRemoteAppPageComponent.mockResolvedValue(remotePage('main page'))

    await renderWithProviders(PluginAppPage)

    expect(await screen.findByText('main page')).toBeInTheDocument()
    expect(mocks.loadRemoteAppPageComponent).toHaveBeenCalledWith('alpha', 'main')
  })

  it('does not start a remote load without a plugin id', async () => {
    mocks.route.params.pluginId = undefined

    const { container } = await renderWithProviders(PluginAppPage)
    await nextTick()

    expect(mocks.loadRemoteAppPageComponent).not.toHaveBeenCalled()
    expect(container.querySelector('.v-skeleton-loader')).toBeInTheDocument()
  })

  it('clears the previous page while a new route is loading', async () => {
    const beta = deferred<ReturnType<typeof remotePage>>()
    mocks.loadRemoteAppPageComponent.mockImplementation((pluginId: string) => {
      return pluginId === 'alpha' ? Promise.resolve(remotePage('alpha page')) : beta.promise
    })

    const { container } = await renderWithProviders(PluginAppPage)
    expect(await screen.findByText('alpha page')).toBeInTheDocument()

    mocks.route.params.pluginId = 'beta'
    await waitFor(() => expect(mocks.loadRemoteAppPageComponent).toHaveBeenCalledWith('beta', 'main'))

    expect(screen.queryByText('alpha page')).not.toBeInTheDocument()
    expect(container.querySelector('.v-skeleton-loader')).toBeInTheDocument()

    beta.resolve(remotePage('beta page'))
    expect(await screen.findByText('beta page')).toBeInTheDocument()
  })

  it('keeps the latest route component when an earlier load resolves late', async () => {
    const alpha = deferred<ReturnType<typeof remotePage>>()
    const beta = deferred<ReturnType<typeof remotePage>>()
    mocks.loadRemoteAppPageComponent.mockImplementation((pluginId: string) => {
      return pluginId === 'alpha' ? alpha.promise : beta.promise
    })

    await renderWithProviders(PluginAppPage)
    await waitFor(() => expect(mocks.loadRemoteAppPageComponent).toHaveBeenCalledWith('alpha', 'main'))

    mocks.route.params.pluginId = 'beta'
    await waitFor(() => expect(mocks.loadRemoteAppPageComponent).toHaveBeenCalledWith('beta', 'main'))

    beta.resolve(remotePage('beta page'))
    expect(await screen.findByText('beta page')).toBeInTheDocument()

    alpha.resolve(remotePage('alpha page'))
    await alpha.promise
    await nextTick()

    expect(screen.queryByText('alpha page')).not.toBeInTheDocument()
    expect(screen.getByText('beta page')).toBeInTheDocument()
  })

  it('ignores an earlier route error after the latest page has loaded', async () => {
    const alpha = deferred<ReturnType<typeof remotePage>>()
    mocks.loadRemoteAppPageComponent.mockImplementation((pluginId: string) => {
      return pluginId === 'alpha' ? alpha.promise : Promise.resolve(remotePage('beta page'))
    })

    await renderWithProviders(PluginAppPage)
    await waitFor(() => expect(mocks.loadRemoteAppPageComponent).toHaveBeenCalledWith('alpha', 'main'))

    mocks.route.params.pluginId = 'beta'
    expect(await screen.findByText('beta page')).toBeInTheDocument()

    alpha.reject(new Error('alpha failed'))
    await alpha.promise.catch(() => undefined)
    await nextTick()

    expect(screen.queryByText('组件加载错误')).not.toBeInTheDocument()
    expect(screen.getByText('beta page')).toBeInTheDocument()
    expect(console.error).not.toHaveBeenCalled()
  })

  it('shows an observable error state when the current remote load fails', async () => {
    mocks.loadRemoteAppPageComponent.mockRejectedValue(new Error('current route failed'))

    const { container } = await renderWithProviders(PluginAppPage)

    expect(await screen.findByText('组件加载错误')).toBeInTheDocument()
    expect(screen.getByText(/无法加载插件全页组件/)).toBeInTheDocument()
    expect(container.querySelector('.v-skeleton-loader')).not.toBeInTheDocument()
    expect(console.error).toHaveBeenCalledOnce()
  })

  it('preserves cached remote view across KeepAlive deactivation without flashing or cross-route interference', async () => {
    mocks.loadRemoteAppPageComponent.mockResolvedValue(remotePage('seedkeeper page'))
    const showPluginPage = ref(true)

    const Host = defineComponent({
      setup() {
        return () =>
          h(KeepAlive, null, { default: () => (showPluginPage.value ? h(PluginAppPage) : h('div', 'other')) })
      },
    })

    const { container } = await renderWithProviders(Host)
    expect(await screen.findByText('seedkeeper page')).toBeInTheDocument()
    expect(mocks.loadRemoteAppPageComponent).toHaveBeenCalledTimes(1)

    // 切走失活后即使其它插件页改写了全局 route.params，也不应触发失活实例卸载重拉
    showPluginPage.value = false
    await nextTick()
    mocks.route.params.pluginId = 'other-plugin'
    await nextTick()
    expect(mocks.loadRemoteAppPageComponent).toHaveBeenCalledTimes(1)

    // 切回原插件页应直接复用已缓存组件，不出现骨架屏且不重复加载
    mocks.route.params.pluginId = 'alpha'
    showPluginPage.value = true
    await nextTick()
    expect(screen.getByText('seedkeeper page')).toBeInTheDocument()
    expect(container.querySelector('.v-skeleton-loader')).not.toBeInTheDocument()
    expect(mocks.loadRemoteAppPageComponent).toHaveBeenCalledTimes(1)
  })

  it('prevents watch-before-deactivate cache corruption when directly switching between two KeepAlive plugin routes', async () => {
    const statefulPluginPage = (label: string) =>
      defineComponent({
        name: `${label}StatefulPage`,
        setup() {
          const clicks = ref(0)
          return () => h('button', { type: 'button', onClick: () => (clicks.value += 1) }, `${label}:${clicks.value}`)
        },
      })

    mocks.route = reactive({
      path: '/plugin-app/alpha/main',
      params: { navKey: 'main', pluginId: 'alpha' },
    })
    mocks.loadRemoteAppPageComponent.mockImplementation((pluginId: string) =>
      Promise.resolve(statefulPluginPage(`${pluginId}-view`)),
    )

    // 模拟 default.vue 中 KeepAlive 以 route.path 为 key 的直切场景
    const Host = defineComponent({
      setup() {
        return () =>
          h(KeepAlive, null, {
            default: () => h(PluginAppPage, { key: mocks.route.path }),
          })
      },
    })

    const { container } = await renderWithProviders(Host)
    const alphaBtn = await screen.findByRole('button', { name: 'alpha-view:0' })
    await fireEvent.click(alphaBtn)
    expect(screen.getByRole('button', { name: 'alpha-view:1' })).toBeInTheDocument()
    expect(mocks.loadRemoteAppPageComponent).toHaveBeenCalledTimes(1)
    expect(mocks.loadRemoteAppPageComponent).toHaveBeenCalledWith('alpha', 'main')

    // 直接从插件 A 切至插件 B：route.path 与 route.params 同步变更，先于 KeepAlive 的 onDeactivated
    mocks.route.path = '/plugin-app/beta/main'
    mocks.route.params.pluginId = 'beta'

    expect(await screen.findByRole('button', { name: 'beta-view:0' })).toBeInTheDocument()
    // 关键断言：实例 A 不得在失活前响应 beta 路由并发起重复加载
    expect(mocks.loadRemoteAppPageComponent).toHaveBeenCalledTimes(2)
    expect(mocks.loadRemoteAppPageComponent).toHaveBeenNthCalledWith(2, 'beta', 'main')

    // 切回插件 A：应原样恢复实例 A 及其内部状态（clicks === 1），零骨架屏、零重复请求
    mocks.route.path = '/plugin-app/alpha/main'
    mocks.route.params.pluginId = 'alpha'
    await nextTick()

    expect(screen.getByRole('button', { name: 'alpha-view:1' })).toBeInTheDocument()
    expect(container.querySelector('.v-skeleton-loader')).not.toBeInTheDocument()
    expect(mocks.loadRemoteAppPageComponent).toHaveBeenCalledTimes(2)
  })
})
