import { readonly, ref } from 'vue'

/**
 * PWA 徽章管理工具
 */

// 全局事件类型
interface UnreadMessageEvent extends CustomEvent {
  detail: { count: number }
}

const unreadMessageCount = ref(0)

// 暴露只读未读计数，供通知中心等组件直接判断应用角标状态。
export const appUnreadMessageCount = readonly(unreadMessageCount)

function normalizeUnreadMessageCount(count: unknown) {
  const normalizedCount = Number(count)
  if (!Number.isFinite(normalizedCount) || normalizedCount <= 0) return 0

  return Math.floor(normalizedCount)
}

function setUnreadMessageCount(count: unknown) {
  unreadMessageCount.value = normalizeUnreadMessageCount(count)
  return unreadMessageCount.value
}

// 发送全局未读消息事件
export function emitUnreadMessageEvent(count: number) {
  const normalizedCount = setUnreadMessageCount(count)
  const event = new CustomEvent('unreadMessage', { detail: { count: normalizedCount } }) as UnreadMessageEvent
  window.dispatchEvent(event)
}

// 监听全局未读消息事件
export function onUnreadMessage(callback: (count: number) => void) {
  const handler = (event: Event) => {
    const unreadEvent = event as UnreadMessageEvent
    callback(unreadEvent.detail.count)
  }
  window.addEventListener('unreadMessage', handler)
  return () => window.removeEventListener('unreadMessage', handler)
}

const SW_MESSAGE_TIMEOUT_MS = 3000

/** 带超时与端口回收的 Service Worker 单次请求，防止 SW 无响应时 Promise 永久挂起。 */
function postMessageToController<T>(
  payload: Record<string, unknown>,
  timeoutMs = SW_MESSAGE_TIMEOUT_MS,
): Promise<T | null> {
  if (!('serviceWorker' in navigator) || !navigator.serviceWorker.controller) {
    return Promise.resolve(null)
  }

  const controller = navigator.serviceWorker.controller
  const messageChannel = new MessageChannel()

  return new Promise(resolve => {
    let settled = false
    const cleanup = () => {
      messageChannel.port1.onmessage = null
      messageChannel.port1.close()
    }

    const timeoutId = setTimeout(() => {
      if (settled) return
      settled = true
      cleanup()
      resolve(null)
    }, timeoutMs)

    messageChannel.port1.onmessage = event => {
      if (settled) return
      settled = true
      clearTimeout(timeoutId)
      cleanup()
      resolve((event.data as T) ?? null)
    }

    try {
      controller.postMessage(payload, [messageChannel.port2])
    } catch {
      if (!settled) {
        settled = true
        clearTimeout(timeoutId)
        cleanup()
        resolve(null)
      }
    }
  })
}

// 等待Service Worker准备就绪
export async function waitForServiceWorker(timeoutMs = 10000): Promise<ServiceWorker | null> {
  if (!('serviceWorker' in navigator)) {
    return null
  }

  // 如果已经有激活的Service Worker，直接返回
  if (navigator.serviceWorker.controller) {
    return navigator.serviceWorker.controller
  }

  // 等待Service Worker注册和激活，最多等待 timeoutMs
  return new Promise(resolve => {
    let timeoutId: ReturnType<typeof setTimeout> | null = null
    let pollTimerId: ReturnType<typeof setTimeout> | null = null
    let resolved = false

    const onControllerChange = () => {
      resolveOnce(navigator.serviceWorker.controller)
    }

    const resolveOnce = (sw: ServiceWorker | null) => {
      if (resolved) return
      resolved = true
      if (timeoutId) {
        clearTimeout(timeoutId)
        timeoutId = null
      }
      if (pollTimerId) {
        clearTimeout(pollTimerId)
        pollTimerId = null
      }
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange)
      resolve(sw)
    }

    const checkServiceWorker = () => {
      if (resolved) return
      if (navigator.serviceWorker.controller) {
        resolveOnce(navigator.serviceWorker.controller)
      } else {
        pollTimerId = setTimeout(checkServiceWorker, 200)
      }
    }

    // 监听Service Worker变化
    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange)

    // 设置超时后停止轮询并移除事件监听
    timeoutId = setTimeout(() => {
      resolveOnce(null)
    }, timeoutMs)

    checkServiceWorker()
  })
}

// 应用启动时检查未读消息数量
export async function checkUnreadOnStartup(): Promise<number> {
  try {
    // 检查Service Worker是否可用
    if (!('serviceWorker' in navigator) || !navigator.serviceWorker.controller) {
      return 0
    }

    // 获取未读消息数量
    const unreadCount = await getUnreadCount()
    return unreadCount
  } catch (error) {
    return 0
  }
}

// 应用启动检查并触发事件
export async function checkAndEmitUnreadMessages() {
  try {
    const count = await checkUnreadOnStartup()
    // 启动时同步 0 值，避免组件复用上一轮角标状态。
    emitUnreadMessageEvent(count)
  } catch (error) {
    // 静默处理错误
  }
}

// 清除未读消息计数，并通知前端同步隐藏未读红点。
export async function clearUnreadMessages(): Promise<boolean> {
  emitUnreadMessageEvent(0)
  return clearAppBadge()
}

// 清除桌面图标徽章
export async function clearAppBadge(): Promise<boolean> {
  let nativeBadgeCleared = true

  // 如果浏览器支持原生Badge API，直接调用
  if ('clearAppBadge' in navigator) {
    try {
      await navigator.clearAppBadge()
    } catch (error) {
      nativeBadgeCleared = false
      console.error('Failed to clear native app badge:', error)
    }
  }

  try {
    // 向service worker发送清除徽章消息（带超时兜底）
    if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
      const response = await postMessageToController<{ success?: boolean }>({ type: 'CLEAR_BADGE' })
      if (!response) return nativeBadgeCleared
      return Boolean(response.success) && nativeBadgeCleared
    }

    return nativeBadgeCleared
  } catch (error) {
    console.error('Failed to clear app badge:', error)
    return false
  }
}

// 更新桌面图标徽章数量
export async function updateAppBadge(count: number): Promise<boolean> {
  const normalizedCount = normalizeUnreadMessageCount(count)

  try {
    // 如果浏览器支持原生Badge API，直接调用
    if ('setAppBadge' in navigator) {
      if (normalizedCount > 0) {
        await navigator.setAppBadge(normalizedCount)
      } else {
        await navigator.clearAppBadge()
      }
    }

    // 向service worker发送更新徽章消息（带超时兜底）
    if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
      const response = await postMessageToController<{ success?: boolean }>({
        type: 'UPDATE_BADGE',
        count: normalizedCount,
      })
      const success = Boolean(response?.success)
      if (success) emitUnreadMessageEvent(normalizedCount)
      return success
    }

    emitUnreadMessageEvent(normalizedCount)
    return true
  } catch (error) {
    console.error('Failed to update app badge:', error)
    return false
  }
}

// 获取Service Worker中的未读消息数量
export async function getUnreadCount(): Promise<number> {
  try {
    if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
      const response = await postMessageToController<{ count?: number }>({ type: 'GET_UNREAD_COUNT' })
      return normalizeUnreadMessageCount(response?.count ?? 0)
    }

    return 0
  } catch (error) {
    console.error('Failed to get unread count:', error)
    return 0
  }
}

// 检查浏览器是否支持Badge API
export function supportsBadgeAPI(): boolean {
  return 'setAppBadge' in navigator && 'clearAppBadge' in navigator
}

if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', event => {
    if (event.data?.type === 'UNREAD_COUNT_UPDATE') {
      emitUnreadMessageEvent(event.data.count || 0)
    }
  })
}
