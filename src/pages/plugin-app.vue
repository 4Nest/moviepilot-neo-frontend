<script setup lang="ts">
import type { Component } from 'vue'
import api from '@/api'
import { loadRemoteAppPageComponent } from '@/utils/federationLoader'
import { useToast } from 'vue-toastification'
import { usePluginNativeSubscribe } from '@/composables/usePluginNativeSubscribe'
import { usePluginStyleLease } from '@/composables/usePluginStyleLease'

const route = useRoute()

// 锁定当前 KeepAlive 实例在 setup 时的归属路径与参数，防止跨插件直切时 watch 早于 onDeactivated 击穿缓存
const ownedRoutePath = route.path || ''
const ownedPluginId = (route.params.pluginId as string) || ''
const ownedNavKey = (route.params.navKey as string) || 'main'

const activePluginId = ref(ownedPluginId)
const activeNavKey = ref(ownedNavKey)

const RemoteView = shallowRef<Component | null>(null)
const loadError = ref(false)
const isPageActive = ref(true)
let hasDeactivated = false
let loadedRouteKey = ''
let loadingRouteKey = ''
let loadGeneration = 0

// KeepAlive 切离全页插件时立即释放样式租约，切回时自动恢复，避免插件全局样式污染其它页面。
usePluginStyleLease(() => (isPageActive.value && activePluginId.value ? [activePluginId.value] : []))

function isOwnedRouteActive() {
  if (!isPageActive.value) return false
  if (ownedRoutePath && route.path !== ownedRoutePath) return false
  return true
}

function resolveTargetParams() {
  if (ownedRoutePath) {
    return {
      pid: ownedPluginId,
      nk: ownedNavKey,
    }
  }
  return {
    pid: (route.params.pluginId as string) || '',
    nk: (route.params.navKey as string) || 'main',
  }
}

// 侧栏联邦页面复用主应用 Toast 实例。
const $toast = useToast()
provide('moviepilot:toast', $toast)

// 向侧栏全页联邦组件导出主程序原生订阅入口。
const nativeSubscribe = usePluginNativeSubscribe()
provide('moviepilot:nativeSubscribe', nativeSubscribe)

async function loadCurrentRemotePage(pid: string | undefined, nk: string) {
  const nextRouteKey = pid ? `${pid}:${nk}` : ''
  // KeepAlive 复切回同一插件页且组件已就绪或正在加载同一目标时直接复用，零骨架屏闪烁与重复请求
  if (
    nextRouteKey &&
    !loadError.value &&
    ((nextRouteKey === loadedRouteKey && RemoteView.value) || nextRouteKey === loadingRouteKey)
  ) {
    return
  }

  const generation = ++loadGeneration
  loadError.value = false
  RemoteView.value = null
  loadedRouteKey = ''
  loadingRouteKey = nextRouteKey
  if (!pid) {
    loadingRouteKey = ''
    return
  }
  try {
    const remoteView = (await loadRemoteAppPageComponent(pid, nk)) as Component
    if (generation !== loadGeneration) return
    RemoteView.value = remoteView
    loadedRouteKey = nextRouteKey
    loadingRouteKey = ''
  } catch (e) {
    if (generation !== loadGeneration) return
    loadingRouteKey = ''
    console.error(e)
    loadError.value = true
  }
}

onActivated(() => {
  isPageActive.value = true
  if (!hasDeactivated || !isOwnedRouteActive()) return
  const { pid, nk } = resolveTargetParams()
  activePluginId.value = pid
  activeNavKey.value = nk
  void loadCurrentRemotePage(pid, nk)
})

onDeactivated(() => {
  hasDeactivated = true
  isPageActive.value = false
})

watch(
  [() => route.path, () => route.params.pluginId, () => route.params.navKey],
  () => {
    // 仅在实例处于活跃态且当前路由归属本实例时响应，彻底避免跨插件直切竞态击穿缓存
    if (!isOwnedRouteActive()) return
    const { pid, nk } = resolveTargetParams()
    activePluginId.value = pid
    activeNavKey.value = nk
    void loadCurrentRemotePage(pid, nk)
  },
  { immediate: true },
)
</script>

<template>
  <div class="plugin-app-page">
    <div v-if="loadError" class="mp-inline-note mp-inline-note--error plugin-app-error my-2" role="alert">
      <VIcon icon="mdi-alert-circle-outline" size="18" />
      <div class="plugin-app-error__body">
        <div class="plugin-app-error__title">组件加载错误</div>
        <div class="plugin-app-error__desc">无法加载插件全页组件，请确认插件已启用或刷新后重试。</div>
      </div>
    </div>
    <VSkeletonLoader v-else-if="!RemoteView" class="my-2 plugin-app-skeleton" type="article, article, article" />
    <component
      v-else
      :is="RemoteView"
      :key="`${activePluginId}-${activeNavKey}`"
      :api="api"
      :native-subscribe="nativeSubscribe"
      :nav-key="activeNavKey"
      :plugin-id="activePluginId"
      @action="() => {}"
    />
  </div>
</template>

<style scoped lang="scss">
.plugin-app-page {
  inline-size: 100%;
  min-inline-size: 0;
}

// 本地/局域网联邦插件加载极快，骨架屏延迟 150ms 柔和显影，避免首切时灰块一闪而过
.plugin-app-skeleton {
  animation: plugin-app-skeleton-reveal 160ms var(--mp-motion-ease-standard) 150ms backwards;
}

@keyframes plugin-app-skeleton-reveal {
  from {
    opacity: 0;
  }

  to {
    opacity: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  .plugin-app-skeleton {
    animation: none;
  }
}

.plugin-app-error {
  padding: 12px 14px;
  border-radius: 10px;
}

.plugin-app-error__body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-inline-size: 0;
}

.plugin-app-error__title {
  color: rgb(var(--v-theme-on-surface));
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.35;
}

.plugin-app-error__desc {
  color: rgba(var(--v-theme-on-surface), 0.72);
  font-size: 12.5px;
  line-height: 1.45;
}

// 统一侧栏联邦全页插件的左右基准线，消除插件自设 max-width 居中缩进与额外横向内边距
.plugin-app-page > :deep(*) {
  inline-size: 100%;
  margin-inline: 0 !important;
  max-inline-size: none !important;
  padding-inline: 0 !important;
}
</style>
