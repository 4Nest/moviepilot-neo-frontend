<script setup lang="ts">
import api from '@/api'
import type { DashboardSystemInfo } from '@/api/types'
import { openSharedDialog } from '@/composables/useSharedDialog'
import { useBackground } from '@/composables/useBackground'
import { useI18n } from '@/composables/useChineseText'

const AboutDialog = defineAsyncComponent(() => import('@/components/dialog/AboutDialog.vue'))

const props = defineProps({
  // 是否允许刷新数据
  allowRefresh: {
    type: Boolean,
    default: true,
  },
})

const { t } = useI18n()
const { useDataRefresh } = useBackground()

// 系统摘要与本地运行时间校准点。
const systemInfo = ref<DashboardSystemInfo | null>(null)
const runtimeSyncedAt = ref(Date.now())
const runtimeNow = ref(Date.now())
let runtimeTimer: ReturnType<typeof setInterval> | null = null
let aboutDialogController: ReturnType<typeof openSharedDialog> | null = null

const displayedRuntime = computed(() => {
  const baseRuntime = Number(systemInfo.value?.runtime)
  if (!systemInfo.value || !Number.isFinite(baseRuntime)) return 0

  return Math.max(0, baseRuntime + Math.floor((runtimeNow.value - runtimeSyncedAt.value) / 1000))
})

/** 查询系统摘要并重新校准本地运行时间。 */
async function loadSystemInfo() {
  if (!props.allowRefresh) return

  try {
    const res = await api.get('dashboard/system')
    if (res && typeof res === 'object' && !Array.isArray(res)) {
      systemInfo.value = res as unknown as DashboardSystemInfo
      runtimeSyncedAt.value = Date.now()
      runtimeNow.value = runtimeSyncedAt.value
    } else {
      systemInfo.value = null
    }
  } catch (error) {
    console.error(error)
  }
}

/** 将运行秒数压缩为天、小时、分钟三级文本。 */
function formatRuntime(totalSeconds: number) {
  const safeSeconds = Number.isFinite(totalSeconds) && totalSeconds > 0 ? totalSeconds : 0
  const days = Math.floor(safeSeconds / 86400)
  const hours = Math.floor((safeSeconds % 86400) / 3600)
  const minutes = Math.floor((safeSeconds % 3600) / 60)

  return t('dashboard.systemInfo.runtimeValue', { days, hours, minutes })
}

function closeAboutDialog() {
  aboutDialogController?.close()
  aboutDialogController = null
}

/** 打开关于页复用现有版本检查能力。 */
function openVersionDetails() {
  aboutDialogController?.close()
  aboutDialogController = openSharedDialog(
    AboutDialog,
    {},
    {
      close: () => {
        aboutDialogController = null
      },
      'update:modelValue': (value: boolean) => {
        if (!value) aboutDialogController = null
      },
    },
    { closeOn: ['close', 'update:modelValue'] },
  )
}

useDataRefresh('dashboard-system-info', loadSystemInfo, 60000, true)

function startRuntimeTimer() {
  if (runtimeTimer !== null) return
  runtimeNow.value = Date.now()
  runtimeTimer = setInterval(() => {
    runtimeNow.value = Date.now()
  }, 60000)
}

function stopRuntimeTimer() {
  if (runtimeTimer !== null) {
    clearInterval(runtimeTimer)
    runtimeTimer = null
  }
}

onMounted(() => {
  startRuntimeTimer()
})

onActivated(() => {
  startRuntimeTimer()
})

onDeactivated(() => {
  stopRuntimeTimer()
  closeAboutDialog()
})

onBeforeUnmount(() => {
  stopRuntimeTimer()
  closeAboutDialog()
})
</script>

<template>
  <VCard class="dashboard-system-card dashboard-grid-fill">
    <VCardItem class="dashboard-system-heading">
      <VCardTitle>{{ t('dashboard.systemInfo.title') }}</VCardTitle>
    </VCardItem>
    <VCardText class="dashboard-system-content">
      <dl class="dashboard-system-grid">
        <div>
          <dt>{{ t('dashboard.systemInfo.hostname') }}</dt>
          <dd>{{ systemInfo?.hostname || '—' }}</dd>
        </div>
        <div>
          <dt>{{ t('dashboard.systemInfo.operatingSystem') }}</dt>
          <dd>{{ systemInfo?.operating_system || '—' }}</dd>
        </div>
        <div>
          <dt>{{ t('dashboard.systemInfo.runtime') }}</dt>
          <dd>{{ systemInfo ? formatRuntime(displayedRuntime) : '—' }}</dd>
        </div>
      </dl>
      <div class="dashboard-system-footer">
        <span>{{ t('dashboard.systemInfo.version') }}</span>
        <strong>{{ systemInfo?.version || '—' }}</strong>
        <VBtn size="small" variant="text" color="primary" class="dashboard-grid-no-drag" @click="openVersionDetails">
          {{ t('dashboard.systemInfo.checkUpdate') }}
        </VBtn>
      </div>
    </VCardText>
  </VCard>
</template>

<style scoped>
.dashboard-system-card {
  display: flex;
  flex-direction: column;
  block-size: 100%;
}

.dashboard-system-heading {
  padding: 14px 16px 8px;
}

.dashboard-system-content {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  padding: 4px 16px 12px;
}

.dashboard-system-grid {
  display: grid;
  grid-template-columns: 0.85fr 1.2fr 1fr;
  margin: 0;
}

.dashboard-system-grid > div {
  min-inline-size: 0;
  padding-inline: 13px;
}

.dashboard-system-grid > div:first-child {
  padding-inline-start: 0;
}

.dashboard-system-grid > div:last-child {
  padding-inline-end: 0;
}

.dashboard-system-grid > div + div {
  border-inline-start: 1px solid var(--mp-hairline);
}

.dashboard-system-grid dt,
.dashboard-system-footer > span {
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  font-size: 11.5px;
  line-height: 1.3;
}

.dashboard-system-grid dd {
  overflow: hidden;
  margin: 4px 0 0;
  color: rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity));
  font-size: 13.5px;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dashboard-system-footer {
  display: grid;
  grid-template-columns: auto 1fr auto;
  align-items: center;
  border-block-start: 1px solid var(--mp-hairline);
  gap: 8px;
  margin-block-start: auto;
  padding-block-start: 8px;
}

.dashboard-system-footer strong {
  overflow: hidden;
  color: rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity));
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  min-inline-size: 0;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media (max-width: 740px) {
  .dashboard-system-grid {
    grid-template-columns: 1fr;
    gap: 6px;
  }

  .dashboard-system-grid > div {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 10px;
    padding-inline: 0;
  }

  .dashboard-system-grid > div + div {
    border-block-start: 1px solid var(--mp-hairline);
    border-inline-start: 0;
    padding-block-start: 6px;
  }

  .dashboard-system-grid dt {
    flex-shrink: 0;
  }

  .dashboard-system-grid dd {
    margin-block-start: 0;
    font-size: 12.5px;
    overflow-wrap: anywhere;
    text-align: end;
    white-space: normal;
    word-break: normal;
  }
}

@media (width <= 600px) {
  .dashboard-system-heading {
    padding: 12px 14px 6px;
  }

  .dashboard-system-content {
    padding: 4px 14px 12px;
  }

  .dashboard-system-footer {
    margin-block-start: 10px;
  }
}
</style>
