<script setup lang="ts">
import LoggingDialogHeader from '@/components/dialog/LoggingDialogHeader.vue'
import { useI18n } from '@/composables/useChineseText'
import { isStandardLogScope, resolveLogDownloadUrl, resolveLogWindowUrl } from '@/composables/useScopedLogs'
import { useDisplay } from 'vuetify'

const LoggingView = defineAsyncComponent(() => import('@/views/system/LoggingView.vue'))

// 国际化
const { t } = useI18n()

// 显示器宽度
const display = useDisplay()

// 输入参数
const props = defineProps({
  modelValue: {
    type: Boolean,
    default: true,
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

// 当前选中的日志板块，用于动态拼接下载与新窗口链接
const activeScope = ref('all')

const activeScopeLabel = computed(() => {
  const scope = activeScope.value
  if (!scope || scope === 'all') return undefined
  if (scope.startsWith('plugin:')) {
    return scope.slice('plugin:'.length)
  }
  if (isStandardLogScope(scope)) {
    return t(`logging.scopes.${scope}`)
  }
  return scope
})

/** 按当前选中板块打开新窗口或触发日志下载。 */
function openLogging(download: boolean) {
  const url = download ? resolveLogDownloadUrl(activeScope.value) : resolveLogWindowUrl(activeScope.value)
  window.open(url, '_blank')
}
</script>

<template>
  <VDialog
    v-if="visible"
    v-model="visible"
    :scrollable="display.mdAndUp.value"
    max-width="90rem"
    :fullscreen="!display.mdAndUp.value"
  >
    <VCard class="logging-dialog-card">
      <VDialogCloseBtn v-model="visible" />
      <LoggingDialogHeader
        :title="t('shortcut.log.subtitle')"
        :scope-label="activeScopeLabel"
        @download="openLogging(true)"
        @open-window="openLogging(false)"
      />
      <VDivider />
      <VCardText class="logging-dialog-content pa-0">
        <LoggingView logfile="moviepilot.log" @update:active-scope="activeScope = $event" />
      </VCardText>
    </VCard>
  </VDialog>
</template>
