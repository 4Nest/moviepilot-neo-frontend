import type { ComputedRef, Ref } from 'vue'
import { useTabStateRestore } from '@/composables/useStateRestore'
import type { NativePanelSource } from '@/native/registry'

// 动态标签页相关类型
interface DynamicHeaderMenuItem {
  id: string
  title: string
  icon: string
  disabled?: boolean
  selected?: boolean
  group?: string
  action: () => void
}

interface DynamicHeaderTabButton {
  title?: string
  label?: string | ComputedRef<string>
  icon: string
  color?: string | ComputedRef<string>
  variant?: 'flat' | 'text' | 'elevated' | 'tonal' | 'outlined' | 'plain'
  size?: string
  class?: string
  action?: () => void
  menuItems?: DynamicHeaderMenuItem[]
  panel?: () => NativePanelSource | undefined
  show?: boolean | ComputedRef<boolean>
  loading?: boolean | ComputedRef<boolean>
  disabled?: boolean | ComputedRef<boolean>
  dataAttr?: string // 用于VMenu定位的data属性
  testId?: string
}

interface DynamicHeaderTabItem {
  title: string
  icon?: string
  tab: string
}

interface DynamicHeaderTabConfig {
  ownerId?: string
  items: DynamicHeaderTabItem[]
  modelValue: string
  appendButtons?: DynamicHeaderTabButton[]
  routePath?: string
  onUpdateModelValue?: (value: string) => void
}

/** 提供页面动态头部标签的注册、状态恢复和注销能力。 */
export function useDynamicHeaderTab() {
  const route = useRoute()

  // 尝试从inject获取
  const registerDynamicHeaderTab = inject<(tab: DynamicHeaderTabConfig) => void>('registerDynamicHeaderTab')
  const unregisterDynamicHeaderTab =
    inject<(routePath?: string, ownerId?: string) => void>('unregisterDynamicHeaderTab')

  /** 注册当前页面的动态头部标签配置。 */
  const registerHeaderTab = (config: {
    items: DynamicHeaderTabItem[] | ComputedRef<DynamicHeaderTabItem[]> | Ref<DynamicHeaderTabItem[]>
    modelValue: Ref<string>
    appendButtons?: DynamicHeaderTabButton[]
    enableStateRestore?: boolean
  }) => {
    // 集成PWA状态恢复功能
    const enablePWARestore = config.enableStateRestore !== false // 默认启用
    const pwaTabState = enablePWARestore ? useTabStateRestore(config.modelValue.value) : null

    // 标记是否已经初始化过，避免重复恢复状态
    let isInitialized = false

    // 如果启用了PWA状态恢复，先尝试恢复状态（仅在首次初始化时）
    if (pwaTabState && pwaTabState.activeTab.value && !isInitialized) {
      config.modelValue.value = pwaTabState.activeTab.value
      isInitialized = true
    }

    // 追踪当前 KeepAlive 实例是否处于活跃态，失活时禁止后台修改覆盖当前页面的动态顶栏
    let isPageActive = true
    const ownedRoutePath = route.path

    const tabConfig: DynamicHeaderTabConfig = {
      ownerId: `header:${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}:${Math.random().toString(36).slice(2)}`}`,
      items: Array.isArray(config.items) ? config.items : config.items.value,
      modelValue: config.modelValue.value,
      appendButtons: config.appendButtons,
      routePath: ownedRoutePath,
      onUpdateModelValue: (value: string) => {
        config.modelValue.value = value
        // 同步到PWA状态
        if (pwaTabState && value) {
          pwaTabState.activeTab.value = value
        }
      },
    }

    const pushRegistrationIfActive = () => {
      if (!isPageActive || route.path !== tabConfig.routePath) return
      if (registerDynamicHeaderTab) {
        registerDynamicHeaderTab(tabConfig)
      } else if (typeof window !== 'undefined') {
        const globalRegister = (window as any).__VUE_INJECT_DYNAMIC_HEADER_TAB__
        if (globalRegister) {
          globalRegister(tabConfig)
        }
      }
    }

    // 如果启用了PWA状态恢复，监听PWA状态变化并同步到modelValue
    if (pwaTabState) {
      watch(pwaTabState.activeTab, newTab => {
        if (!isPageActive) return
        if (newTab && newTab !== config.modelValue.value) {
          config.modelValue.value = newTab
          tabConfig.modelValue = newTab
          pushRegistrationIfActive()
        }
      })
    }

    // 监听modelValue变化并更新配置（仅激活且仍在归属路由上时才通知顶栏）
    watch(config.modelValue, newValue => {
      tabConfig.modelValue = newValue
      // 同步到PWA状态
      if (isPageActive && pwaTabState && newValue) {
        pwaTabState.activeTab.value = newValue
      }
      pushRegistrationIfActive()
    })

    // 如果items是computed或ref，也需要监听其变化（失活态只更新本地引用不覆写顶栏）
    if (!Array.isArray(config.items)) {
      watch(
        config.items,
        newItems => {
          tabConfig.items = newItems
          pushRegistrationIfActive()
        },
        { deep: true },
      )
    }

    // 注册函数
    const doRegister = () => {
      if (!isPageActive) return
      tabConfig.routePath = route.path
      tabConfig.items = Array.isArray(config.items) ? config.items : config.items.value
      tabConfig.modelValue = config.modelValue.value
      pushRegistrationIfActive()
    }

    // 取消注册函数（携带 ownerId 精确注销，避免误清其他页面顶栏）
    const doUnregister = () => {
      if (unregisterDynamicHeaderTab) {
        unregisterDynamicHeaderTab(tabConfig.routePath, tabConfig.ownerId)
      }
    }

    // 页签高度必须在页面首帧布局前确定，避免内容先渲染后再整体下移。
    onBeforeMount(() => {
      isPageActive = true
      doRegister()
    })

    // 处理页面激活时重新注册（支持keep-alive缓存的页面）
    onActivated(() => {
      isPageActive = true
      tabConfig.modelValue = config.modelValue.value
      if (pwaTabState && config.modelValue.value) {
        pwaTabState.activeTab.value = config.modelValue.value
      }
      doRegister()
    })

    // 处理页面失活时取消注册（支持keep-alive缓存的页面）
    onDeactivated(() => {
      isPageActive = false
      doUnregister()
    })

    // 在组件卸载时取消注册
    onUnmounted(() => {
      isPageActive = false
      doUnregister()
    })
  }

  /** 取消当前页面注册的动态头部标签。 */
  const unregisterHeaderTab = () => {
    if (unregisterDynamicHeaderTab) {
      unregisterDynamicHeaderTab()
    }
  }

  return {
    registerHeaderTab,
    unregisterHeaderTab,
  }
}

// 导出类型以供其他地方使用
export type { DynamicHeaderMenuItem, DynamicHeaderTabButton, DynamicHeaderTabItem, DynamicHeaderTabConfig }
