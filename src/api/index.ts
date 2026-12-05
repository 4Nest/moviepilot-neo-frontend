import axios, { type AxiosError, type AxiosRequestConfig } from 'axios'
import { useToast } from 'vue-toastification'
import router from '@/router'
import { useAuthStore } from '@/stores'
import { initializeRequestOptimizer, isRequestCanceledError } from '@/utils/requestOptimizer'
import { useGlobalOfflineStatus } from '@/composables/useOfflineStatus'

// 创建axios实例
const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL,
})

export interface ConnectionAwareRequestConfig extends AxiosRequestConfig {
  skipConnectionTracking?: boolean
  skipAuthRedirect?: boolean
}

// 声明全局变量类型
declare global {
  interface Window {
    MoviePilotAPI: typeof api
  }
}

// 将 API 实例暴露到全局，供插件使用
window.MoviePilotAPI = api

// 初始化请求优化器（必须在其他拦截器之前）
initializeRequestOptimizer(api)

// 添加请求拦截器
api.interceptors.request.use(config => {
  // 认证 Store
  const authStore = useAuthStore()
  // 在请求头中添加token
  if (authStore.token) {
    config.headers.Authorization = `Bearer ${authStore.token}`
  }
  return config
})

// 离线状态管理
const globalOfflineStatus = useGlobalOfflineStatus()

/** 将 Axios 连接错误归类为全局服务探测可识别的原因。 */
function resolveConnectionFailureReason(error: AxiosError): 'network-error' | 'timeout' | null {
  if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') return 'timeout'

  if (error.code === 'NETWORK_ERROR' || error.code === 'ERR_NETWORK' || error.name === 'NetworkError') {
    return 'network-error'
  }

  return null
}

interface LocalizedApiPayload {
  detail?: unknown
  detail_i18n?: unknown
  message?: unknown
  message_i18n?: unknown
}
export { isRequestCanceledError }

/** 从未知请求错误中安全提取后端文本或 Pydantic 校验消息。 */
export function getApiErrorMessage(error: unknown): string | undefined {
  if (isRequestCanceledError(error)) return undefined
  let payload: unknown
  if (typeof error === 'object' && error !== null && 'response' in error) {
    const response = error.response
    if (typeof response === 'object' && response !== null && 'data' in response) payload = response.data
  }

  if (typeof payload === 'object' && payload !== null) {
    if ('message' in payload && typeof payload.message === 'string' && payload.message) return payload.message
    if ('detail' in payload) {
      const detail = payload.detail
      if (typeof detail === 'string' && detail) return detail
      if (Array.isArray(detail)) {
        for (const item of detail) {
          if (typeof item === 'object' && item !== null && 'msg' in item && typeof item.msg === 'string') {
            return item.msg
          }
        }
      }
    }
  }

  return error instanceof Error && error.message ? error.message : undefined
}

/** 前端展示默认使用后端提供的多语言消息，同时不改变后端接口兼容字段。 */
function normalizeLocalizedMessage(payload: any): any {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return payload

  const localizedPayload = payload as LocalizedApiPayload
  if (typeof localizedPayload.message_i18n === 'string' && localizedPayload.message_i18n) {
    localizedPayload.message = localizedPayload.message_i18n
  }
  if (typeof localizedPayload.detail_i18n === 'string' && localizedPayload.detail_i18n) {
    localizedPayload.detail = localizedPayload.detail_i18n
  }
  return payload
}

// 401 免强制登出白名单：覆盖登录、Passkey、SSO 票据兑换、MFA 与二次密码校验接口
const AUTH_EXEMPT_PATH_PREFIXES = [
  'login/access-token',
  'auth/exchange',
  'auth/providers',
  'mfa/passkey/authenticate/',
  'mfa/otp/verify',
  'mfa/otp/disable',
  'mfa/passkey/delete',
]

const FORBIDDEN_TOAST_COOLDOWN_MS = 3000
let lastForbiddenToastAt = 0
let unauthorizedHandlingPromise: Promise<unknown> | null = null

function normalizeRequestPath(url?: string): string {
  if (!url) return ''
  return url
    .replace(/^https?:\/\/[^/]+/i, '')
    .replace(/^\/+/, '')
    .split('?')[0]
    .toLowerCase()
}

function isAuthRedirectExemptRequest(config?: ConnectionAwareRequestConfig): boolean {
  if (config?.skipAuthRedirect) return true
  const normalizedPath = normalizeRequestPath(config?.url)
  if (!normalizedPath) return false
  return AUTH_EXEMPT_PATH_PREFIXES.some(
    prefix => normalizedPath === prefix || normalizedPath.startsWith(prefix) || normalizedPath.endsWith(`/${prefix}`),
  )
}

function createLocalizedNetworkError(message: string, originalError: AxiosError): AxiosError {
  const localizedError = new Error(message) as AxiosError
  localizedError.name = originalError.name || 'AxiosError'
  localizedError.code = originalError.code
  localizedError.config = originalError.config
  localizedError.request = originalError.request
  localizedError.isAxiosError = true
  return localizedError
}

function notifyForbiddenPermission(error: AxiosError) {
  const now = Date.now()
  if (now - lastForbiddenToastAt < FORBIDDEN_TOAST_COOLDOWN_MS) return
  lastForbiddenToastAt = now
  const message = getApiErrorMessage(error) || '权限不足，无法执行该操作'
  try {
    useToast().warning(message)
  } catch {
    // 非组件测试环境未注册 Toast 插件时静默忽略
  }
}

/** 仅供测试重置 401 重入锁与 403 提示冷却时间。 */
export function resetApiInterceptorState() {
  unauthorizedHandlingPromise = null
  lastForbiddenToastAt = 0
}

// 添加响应拦截器
api.interceptors.response.use(
  response => {
    // 任意 API 成功响应都可以证明 MoviePilot 服务当前可达。
    globalOfflineStatus.markServerOnline()
    return normalizeLocalizedMessage(response.data)
  },
  (error: AxiosError) => {
    // 保留取消错误的身份，页面可以静默处理导航取消，避免把它当作业务失败。
    if (error.code === 'ERR_CANCELED' || error.name === 'AbortError') return Promise.reject(error)
    const requestConfig = error.config as ConnectionAwareRequestConfig | undefined
    if (!error.response) {
      const failureReason = resolveConnectionFailureReason(error)

      // 普通请求失败只触发权威探测；探测请求自身失败由心跳管理器处理，避免递归。
      if (!requestConfig?.skipConnectionTracking && failureReason) {
        globalOfflineStatus.reportNetworkError(failureReason)
      }

      if (error.code === 'NETWORK_ERROR' || error.code === 'ERR_NETWORK') {
        // 网络连接问题（保留原始 code，供心跳探测精确区分网络错误与超时）
        return Promise.reject(createLocalizedNetworkError('网络连接失败，请检查网络状态', error))
      } else if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') {
        // 请求超时（保留原始 code，避免 App.vue 将超时误判为 server-unreachable）
        return Promise.reject(createLocalizedNetworkError('请求超时，请稍后重试', error))
      }
      // 其他网络错误
      const fallbackMessage = !error.message || error.message === 'Network Error' ? '网络请求异常' : error.message
      return Promise.reject(createLocalizedNetworkError(fallbackMessage, error))
    }

    normalizeLocalizedMessage(error.response.data)

    if (error.response.status === 403) {
      // 403 表示已认证但权限不足，严禁清空 token 或强制登出，仅提示无权限
      notifyForbiddenPermission(error)
      return Promise.reject(error)
    }

    if (error.response.status === 401 && !isAuthRedirectExemptRequest(requestConfig)) {
      // 401 场景排除登录/Passkey/SSO/MFA/二次验密接口，且通过重入锁保证并发 401 只重置与跳转一次
      const authStore = useAuthStore()
      const currentPath = router.currentRoute?.value?.path
      const shouldHandle = Boolean(authStore.token) || currentPath !== '/login'
      if (shouldHandle && !unauthorizedHandlingPromise) {
        authStore.resetSession()
        unauthorizedHandlingPromise = Promise.resolve(router.push('/login')).finally(() => {
          unauthorizedHandlingPromise = null
        })
      }
    }

    return Promise.reject(error)
  },
)

export default api
