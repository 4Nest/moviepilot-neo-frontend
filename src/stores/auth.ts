import { defineStore } from 'pinia'
import type { StorageLike } from 'pinia-plugin-persistedstate'
import type { authState } from '@/stores/types'
import { clearSharedDialogs } from '@/composables/useSharedDialog'
import { useGlobalSettingsStore } from '@/stores/global'
import { usePluginSidebarNavStore } from '@/stores/pluginSidebarNav'
import { useUserStore } from '@/stores/user'
import { clearCachedMediaSubscribeStatuses } from '@/utils/mediaStatusCache'
import { revokeNativeNotificationBinding } from '@/native/notifications'

export const USER_CUSTOM_CSS_STYLE_ID = 'mp-user-custom-css'

/** 移除全局用户自定义样式节点，避免切换账号或登出后样式残留。 */
export function removeUserCustomCssStyle() {
  if (typeof document === 'undefined') return
  document.getElementById(USER_CUSTOM_CSS_STYLE_ID)?.remove()
}

function safeStorageGet(storage: Storage | undefined, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null
  } catch {
    return null
  }
}

function safeStorageSet(storage: Storage | undefined, key: string, value: string) {
  try {
    storage?.setItem(key, value)
  } catch {
    // 隐私模式或存储配额受限时静默降级为内存态
  }
}

function safeStorageRemove(storage: Storage | undefined, key: string) {
  try {
    storage?.removeItem(key)
  } catch {
    // 忽略受限存储异常
  }
}

/**
 * 按 remember 标志动态分流认证存储：
 * - remember=true 持久化至 localStorage，并清理 sessionStorage
 * - remember=false 仅存 sessionStorage（关闭浏览器自动失效），并清理 localStorage 中的旧 token
 */
export const authPersistenceStorage: StorageLike = {
  getItem(key: string): string | null {
    const sessionVal = safeStorageGet(typeof sessionStorage !== 'undefined' ? sessionStorage : undefined, key)
    if (sessionVal !== null) return sessionVal

    const localVal = safeStorageGet(typeof localStorage !== 'undefined' ? localStorage : undefined, key)
    if (localVal === null) return null

    try {
      const parsed = JSON.parse(localVal) as Partial<authState> | null
      // 兼容清理旧版在 localStorage 误存的 remember=false 令牌
      if (parsed && parsed.remember === false && parsed.token) {
        const sanitized = JSON.stringify({ ...parsed, token: null })
        safeStorageSet(typeof localStorage !== 'undefined' ? localStorage : undefined, key, sanitized)
        return sanitized
      }
    } catch {
      safeStorageRemove(typeof localStorage !== 'undefined' ? localStorage : undefined, key)
      return null
    }
    return localVal
  },
  setItem(key: string, value: string) {
    const local = typeof localStorage !== 'undefined' ? localStorage : undefined
    const session = typeof sessionStorage !== 'undefined' ? sessionStorage : undefined

    try {
      const parsed = JSON.parse(value) as Partial<authState> | null
      if (parsed?.remember === true) {
        safeStorageSet(local, key, value)
        safeStorageRemove(session, key)
      } else {
        safeStorageRemove(local, key)
        if (parsed?.token) {
          safeStorageSet(session, key, value)
        } else {
          safeStorageRemove(session, key)
        }
      }
    } catch {
      safeStorageRemove(local, key)
      safeStorageSet(session, key, value)
    }
  },
}

export const useAuthStore = defineStore('auth', {
  state: (): authState => ({
    token: null,
    remember: false,
    originalPath: null,
  }),

  // 按 remember 状态分流至 localStorage 或 sessionStorage
  persist: {
    storage: authPersistenceStorage,
  },

  actions: {
    setToken(token: string | null) {
      const normalized = typeof token === 'string' && token.trim() ? token : null
      if (this.token !== normalized) {
        clearSharedDialogs()
      }
      this.token = normalized
    },
    clearToken() {
      this.token = null
      clearSharedDialogs()
    },
    setRemember(remember: boolean) {
      this.remember = remember
    },
    setOriginalPath(originalPath: string | null) {
      this.originalPath = originalPath
    },
    login(payload: authState) {
      // 先更新 remember 再设置 token，确保分流存储立即生效
      this.setRemember(Boolean(payload.remember))
      this.setToken(payload.token)
    },
    /** 重启或认证失效时清理会话、全局设置缓存、自定义样式与账号状态，保留独立于登录态的通知绑定。 */
    resetSession() {
      this.clearToken()
      this.setOriginalPath(null)
      clearCachedMediaSubscribeStatuses()
      removeUserCustomCssStyle()
      usePluginSidebarNavStore().reset()
      useGlobalSettingsStore().reset()
      useUserStore().reset()
    },
    /** 用户主动退出时先撤销本机及配对网页通知，再清理当前登录会话。 */
    logout() {
      revokeNativeNotificationBinding(this.token)
      this.resetSession()
    },
  },

  getters: {
    getToken: state => state.token,
    getRemember: state => state.remember,
    getOriginalPath: state => state.originalPath,
  },
})
