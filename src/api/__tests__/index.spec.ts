import { AxiosError, type InternalAxiosRequestConfig } from 'axios'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  routerPush: vi.fn(),
  currentRoutePath: '/dashboard',
  toastWarning: vi.fn(),
}))

vi.mock('@/router', () => ({
  default: {
    push: (...args: unknown[]) => mocks.routerPush(...args),
    currentRoute: {
      get value() {
        return { path: mocks.currentRoutePath }
      },
    },
  },
}))

vi.mock('vue-toastification', () => ({
  useToast: () => ({
    warning: (...args: unknown[]) => mocks.toastWarning(...args),
  }),
}))

import api, { resetApiInterceptorState } from '@/api'
import { useAuthStore, useGlobalSettingsStore } from '@/stores'

function buildHttpError(status: number, url: string, data: Record<string, unknown> = {}): AxiosError {
  const config = { url, headers: {} } as InternalAxiosRequestConfig
  return new AxiosError(`Request failed with status code ${status}`, 'ERR_BAD_REQUEST', config, null, {
    status,
    statusText: String(status),
    headers: {},
    config,
    data,
  })
}

describe('api response error interceptor', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    resetApiInterceptorState()
    mocks.routerPush.mockReset()
    mocks.toastWarning.mockReset()
    mocks.currentRoutePath = '/dashboard'
  })

  const getRejectedHandler = () => {
    const handlers = (
      api.interceptors.response as unknown as { handlers: Array<{ rejected: (e: unknown) => Promise<never> }> }
    ).handlers
    return handlers[handlers.length - 1].rejected
  }

  it('formats ERR_NETWORK and ETIMEDOUT as localized errors while preserving .code', async () => {
    const rejected = getRejectedHandler()

    const networkErr = new AxiosError('Network Error', 'ERR_NETWORK')
    await expect(rejected(networkErr)).rejects.toMatchObject({
      message: '网络连接失败，请检查网络状态',
      code: 'ERR_NETWORK',
    })

    const timeoutErr = new AxiosError('timeout of 5000ms exceeded', 'ETIMEDOUT')
    await expect(rejected(timeoutErr)).rejects.toMatchObject({
      message: '请求超时，请稍后重试',
      code: 'ETIMEDOUT',
    })

    const abortedErr = new AxiosError('timeout of 5000ms exceeded', 'ECONNABORTED')
    await expect(rejected(abortedErr)).rejects.toMatchObject({
      message: '请求超时，请稍后重试',
      code: 'ECONNABORTED',
    })

    const genericErr = new AxiosError('', 'ERR_BAD_OPTION')
    await expect(rejected(genericErr)).rejects.toThrow('网络请求异常')
  })

  it('does NOT log out or redirect on HTTP 403 permission denied, only warns once within cooldown', async () => {
    const rejected = getRejectedHandler()
    const authStore = useAuthStore()
    authStore.login({ token: 'valid-token', remember: true })
    authStore.setOriginalPath('/dashboard')

    const err1 = buildHttpError(403, 'system/setting/UserCustomCSS', { message: '需要管理员权限' })
    const err2 = buildHttpError(403, 'system/setting/Other', { message: '需要管理员权限' })

    await expect(rejected(err1)).rejects.toBe(err1)
    await expect(rejected(err2)).rejects.toBe(err2)

    expect(authStore.token).toBe('valid-token')
    expect(authStore.originalPath).toBe('/dashboard')
    expect(mocks.routerPush).not.toHaveBeenCalled()
    expect(mocks.toastWarning).toHaveBeenCalledTimes(1)
    expect(mocks.toastWarning).toHaveBeenCalledWith('需要管理员权限')
  })

  it('exempts login, passkey, SSO exchange, MFA and password verification endpoints from 401 forced logout', async () => {
    const rejected = getRejectedHandler()
    const authStore = useAuthStore()
    authStore.login({ token: 'active-session', remember: true })
    authStore.setOriginalPath('/setting')

    const exemptUrls = [
      '/login/access-token',
      'auth/exchange',
      '/mfa/passkey/authenticate/start',
      '/mfa/passkey/authenticate/finish',
      'mfa/otp/verify',
      'mfa/otp/disable',
      'mfa/passkey/delete',
    ]

    for (const url of exemptUrls) {
      const err = buildHttpError(401, url, { detail: '验证失败' })
      await expect(rejected(err)).rejects.toBe(err)
    }

    expect(authStore.token).toBe('active-session')
    expect(authStore.originalPath).toBe('/setting')
    expect(mocks.routerPush).not.toHaveBeenCalled()
  })

  it('deduplicates concurrent non-exempt 401 redirects with re-entry lock and resets session once', async () => {
    const rejected = getRejectedHandler()
    const authStore = useAuthStore()
    const globalSettingsStore = useGlobalSettingsStore()
    authStore.login({ token: 'expired-token', remember: true })
    globalSettingsStore.setData({ SITE_NAME: 'MoviePilot' })

    let resolveNav!: () => void
    mocks.routerPush.mockImplementation(
      () =>
        new Promise<void>(resolve => {
          resolveNav = resolve
        }),
    )

    const resetSpy = vi.spyOn(authStore, 'resetSession')
    const p1 = rejected(buildHttpError(401, 'subscribe/')).catch(() => 'handled')
    const p2 = rejected(buildHttpError(401, 'dashboard/statistic')).catch(() => 'handled')
    const p3 = rejected(buildHttpError(401, 'system/message')).catch(() => 'handled')

    await Promise.all([p1, p2, p3])

    expect(resetSpy).toHaveBeenCalledTimes(1)
    expect(mocks.routerPush).toHaveBeenCalledTimes(1)
    expect(mocks.routerPush).toHaveBeenCalledWith('/login')
    expect(authStore.token).toBeNull()
    expect(globalSettingsStore.initialized).toBe(false)
    expect(globalSettingsStore.data).toEqual({})

    resolveNav()
  })
})
