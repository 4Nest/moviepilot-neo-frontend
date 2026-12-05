<script setup lang="ts">
import type { Plugin } from '@/api/types'
import LoggingDialogHeader from '@/components/dialog/LoggingDialogHeader.vue'
import { useI18n } from '@/composables/useChineseText'
import { resolveLogDownloadUrl, resolveLogWindowUrl } from '@/composables/useScopedLogs'
import { useDisplay } from 'vuetify'

const LoggingView = defineAsyncComponent(() => import('@/views/system/LoggingView.vue'))

// 多语言
const { t } = useI18n()

// 显示器宽度
const display = useDisplay()

// 输入参数
const props = defineProps({
  modelValue: {
    type: Boolean,
    default: true,
  },
  plugin: {
    type: Object as PropType<Plugin>,
    required: true,
  },
})

// 定义触发的自定义事件
const emit = defineEmits(['update:modelValue', 'close'])

// 弹窗显示状态
const visible = computed({
  get: () => props.modelValue,
  set: value => {
    emit('update:modelValue', value)
    if (!value) emit('close')
  },
})

const pluginIdLower = computed(() => props.plugin?.id?.toLowerCase() ?? '')
const pluginScope = computed(() => (pluginIdLower.value ? `plugin:${pluginIdLower.value}` : 'plugin'))
const pluginLogfile = computed(() => (pluginIdLower.value ? `plugins/${pluginIdLower.value}.log` : 'scopes/plugin.log'))
const pluginScopeLabel = computed(() => props.plugin?.plugin_name || props.plugin?.id || undefined)

/** 打开当前插件日志的新窗口（携带插件 `scope` 与兼容 `logfile`）。 */
function openLoggerWindow() {
  window.open(resolveLogWindowUrl(pluginScope.value), '_blank')
}

/** 下载当前插件日志压缩包（使用标准 `plugin:<plugin_id>` 目标）。 */
function downloadLogger() {
  window.open(resolveLogDownloadUrl(pluginScope.value), '_blank')
}
</script>

<template>
  <VDialog
    v-if="visible"
    v-model="visible"
    :scrollable="display.mdAndUp.value"
    max-width="72rem"
    :fullscreen="!display.mdAndUp.value"
  >
    <VCard class="logging-dialog-card">
      <VDialogCloseBtn v-model="visible" />
      <LoggingDialogHeader
        :title="t('plugin.logTitle')"
        :scope-label="pluginScopeLabel"
        @download="downloadLogger"
        @open-window="openLoggerWindow"
      />
      <VDivider />
      <VCardText class="logging-dialog-content pa-0">
        <LoggingView :key="props.plugin?.id" :scope="pluginScope" :logfile="pluginLogfile" />
      </VCardText>
    </VCard>
  </VDialog>
</template>
