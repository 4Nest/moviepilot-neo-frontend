<script setup lang="ts">
import type { Component } from 'vue'
import api from '@/api'
import { loadRemoteAppPageComponent } from '@/utils/federationLoader'
import { useToast } from 'vue-toastification'
import { usePluginNativeSubscribe } from '@/composables/usePluginNativeSubscribe'

const route = useRoute()

const pluginId = computed(() => route.params.pluginId as string)
const navKey = computed(() => (route.params.navKey as string) || 'main')

const RemoteView = shallowRef<Component | null>(null)
const loadError = ref(false)
let loadGeneration = 0

// 侧栏联邦页面复用主应用 Toast 实例。
const $toast = useToast()
provide('moviepilot:toast', $toast)

// 向侧栏全页联邦组件导出主程序原生订阅入口。
const nativeSubscribe = usePluginNativeSubscribe()
provide('moviepilot:nativeSubscribe', nativeSubscribe)

watch(
  [pluginId, navKey],
  async ([pid, nk]) => {
    const generation = ++loadGeneration
    loadError.value = false
    RemoteView.value = null
    if (!pid) {
      return
    }
    try {
      const remoteView = (await loadRemoteAppPageComponent(pid, nk)) as Component
      if (generation !== loadGeneration) return
      RemoteView.value = remoteView
    } catch (e) {
      if (generation !== loadGeneration) return
      console.error(e)
      loadError.value = true
    }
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
    <VSkeletonLoader v-else-if="!RemoteView" class="my-2" type="article, article, article" />
    <component
      v-else
      :is="RemoteView"
      :key="`${pluginId}-${navKey}`"
      :api="api"
      :native-subscribe="nativeSubscribe"
      :nav-key="navKey"
      :plugin-id="pluginId"
      @action="() => {}"
    />
  </div>
</template>

<style scoped lang="scss">
.plugin-app-page {
  inline-size: 100%;
  min-inline-size: 0;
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
