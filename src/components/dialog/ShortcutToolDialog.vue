<script setup lang="ts">
import type { Component } from 'vue'
import { useDisplay } from 'vuetify'

// 显示器宽度
const display = useDisplay()

// 输入参数
const props = withDefaults(
  defineProps<{
    bodyClass?: string
    cardClass?: string
    icon?: string
    maxWidth?: string
    modelValue?: boolean
    subtitle?: string
    title: string
    view: Component
    viewProps?: Record<string, unknown>
  }>(),
  {
    bodyClass: '',
    cardClass: '',
    icon: 'mdi-cog',
    maxWidth: '35rem',
    modelValue: true,
    viewProps: () => ({}),
  },
)

// 定义触发的自定义事件
const emit = defineEmits(['update:modelValue', 'close'])

// 弹窗显示状态（本地持有：宿主只认 close 事件，关闭后待退场动画结束再卸载）
const visible = ref(props.modelValue)

// 退场动画兜底定时器（jsdom 等无动画环境）
let closeFallbackTimer: ReturnType<typeof setTimeout> | undefined

watch(visible, value => {
  if (value) return
  emit('update:modelValue', value)
  // 退场动画最长约 225ms，超时仍未播完则直接关闭
  closeFallbackTimer = setTimeout(() => emit('close'), 250)
})

/** 退场动画结束后通知宿主关闭并卸载弹窗。 */
function onAfterLeave() {
  clearTimeout(closeFallbackTimer)
  emit('close')
}

const isFullscreen = computed(() => !display.mdAndUp.value)
const cardClasses = computed(() => [props.cardClass])

// 仅在全屏模式下取消固定高度，避免桌面端快捷工具弹窗随输入或结果动态跳动。
const bodyClasses = computed(() => {
  const tokens = props.bodyClass.split(/\s+/)
  return [
    props.bodyClass,
    {
      'system-health-dialog-body--fullscreen': isFullscreen.value && tokens.includes('system-health-dialog-body'),
      'shortcut-workbench-dialog-body--fullscreen':
        isFullscreen.value && tokens.includes('shortcut-workbench-dialog-body'),
      'shortcut-fixed-dialog-body--fullscreen': isFullscreen.value && tokens.includes('shortcut-fixed-dialog-body'),
    },
  ]
})

// 允许工具视图在执行后续操作前主动关闭外层弹窗。
function closeDialog() {
  visible.value = false
}
</script>

<template>
  <VDialog
    v-model="visible"
    :max-width="props.maxWidth"
    scrollable
    :fullscreen="isFullscreen"
    @after-leave="onAfterLeave"
  >
    <VCard :class="cardClasses">
      <VCardItem>
        <VCardTitle>
          <VIcon :icon="props.icon" class="me-2" />
          {{ props.title }}
        </VCardTitle>
        <VDialogCloseBtn v-model="visible" />
      </VCardItem>
      <VDivider />
      <VCardText :class="bodyClasses">
        <Component :is="props.view" v-bind="props.viewProps" @close="closeDialog" />
      </VCardText>
    </VCard>
  </VDialog>
</template>

<style scoped>
.system-health-dialog-card,
.shortcut-workbench-dialog-card,
.shortcut-fixed-dialog-card {
  display: flex;
  overflow: hidden;
  flex-direction: column;
}

.system-health-dialog-body {
  /* 弹窗正文本身不滚动，滚动只交给健康检查结果列表。 */
  display: flex;
  overflow: hidden !important;
  flex: 1 1 auto;
  block-size: min(42rem, calc(100dvh - 8rem - env(safe-area-inset-top) - env(safe-area-inset-bottom)));
  min-block-size: 0;
}

.shortcut-workbench-dialog-body {
  /* 双栏识别/规则测试工具桌面端锁定稳定高度，内部左右分栏独立滚动，消除聚焦与出结果时的整窗跳动。 */
  display: flex;
  overflow: hidden !important;
  flex: 1 1 auto;
  block-size: min(35rem, calc(100dvh - 8rem - env(safe-area-inset-top) - env(safe-area-inset-bottom)));
  min-block-size: 0;
}

.shortcut-fixed-dialog-body {
  flex: 1 1 auto;
  block-size: min(40rem, calc(100dvh - 8rem - env(safe-area-inset-top) - env(safe-area-inset-bottom)));
  min-block-size: 0;
}

.system-health-dialog-body--fullscreen,
.shortcut-workbench-dialog-body--fullscreen,
.shortcut-fixed-dialog-body--fullscreen {
  overflow-y: auto !important;
  block-size: auto;
}

@media (max-width: 959.98px) {
  .words-shortcut-dialog-card {
    display: flex;
    overflow: hidden !important;
    flex-direction: column;
  }

  .words-shortcut-dialog-body {
    display: flex;
    overflow: hidden !important;
    flex: 1 1 auto;
    inline-size: 100%;
    min-block-size: 0;
    padding: 0 !important;
  }

  .cache-shortcut-dialog-card {
    display: flex;
    overflow: hidden;
    flex-direction: column;
    background: var(--app-grouped-list-background);
  }

  .cache-shortcut-dialog-body {
    display: flex;
    overflow: hidden !important;
    flex: 1 1 auto;
    inline-size: 100%;
    min-block-size: 0;
    padding: 0 !important;
  }
}
</style>
