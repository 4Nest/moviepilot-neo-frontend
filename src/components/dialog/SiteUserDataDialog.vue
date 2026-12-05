<script lang="ts" setup>
import type { ApiResponse, Site, SiteUserData } from '@/api/types'
import api, { getApiErrorMessage } from '@/api'
import { useDisplay, useTheme } from 'vuetify'
import { formatFileSize } from '@/@core/utils/formatters'
import ProgressDialog from '@/components/dialog/ProgressDialog.vue'
import { useI18n } from '@/composables/useChineseText'
import { hexToRgb } from '@layouts/utils'

// 多语言支持
const { t } = useI18n()

// 显示器宽度
const display = useDisplay()

// 输入参数
const props = defineProps({
  site: Object as PropType<Site>,
})

// 注册事件
const emit = defineEmits(['close'])

// 进度框与加载状态
const progressDialog = ref(false)
const loading = ref(false)
const refreshing = ref(false)

// 失败状态保留对应操作，重试时不改变已展示的站点数据。
const failedOperation = ref<'load' | 'refresh'>()
const failureMessage = ref<string>()

const vuetifyTheme = useTheme()

const currentTheme = controlledComputed(
  () => vuetifyTheme.name.value,
  () => vuetifyTheme.current.value.colors,
)

const variableTheme = controlledComputed(
  () => vuetifyTheme.name.value,
  () => vuetifyTheme.current.value.variables,
)

/** 将 Vuetify 主题颜色转换为 ApexCharts 使用的透明色。 */
function toThemeRgba(color: unknown, opacity: string | number) {
  const rgb = hexToRgb(String(color))

  return rgb ? `rgba(${rgb},${opacity})` : String(color)
}

/** 将站点统计日期格式化为本地化短日期，减少图表横轴占用空间。 */
function formatChartDate(value: string) {
  if (!value) return ''

  return new Date(value).toLocaleDateString('zh-CN', {
    month: 'short',
    day: 'numeric',
  })
}

// 站点数据列表
const siteDatas = ref<SiteUserData[]>([])

// 只有最近一次加载或刷新操作可以更新弹窗状态，避免异步响应覆盖较新的操作结果。
let operationGeneration = 0

// 最新一天的数据
const siteData = computed(() => siteDatas.value[siteDatas.value.length - 1])

// 站点数据列表中的上传量、下载量数据生成图形使用的数据
const historySeries = computed(() => {
  return [
    {
      name: t('dialog.siteUserData.uploadTitle'),
      data: siteDatas.value.map(item => Math.round((item.upload ?? 0) / 1024 / 1024 / 1024)),
    },
    {
      name: t('dialog.siteUserData.downloadTitle'),
      data: siteDatas.value.map(item => Math.round((item.download ?? 0) / 1024 / 1024 / 1024)),
    },
  ]
})

// 图形选项
const historyChartOptions = computed(() => {
  const axisLabelColor = toThemeRgba(currentTheme.value['on-surface'], variableTheme.value['medium-emphasis-opacity'])
  const gridColor = toThemeRgba(variableTheme.value['border-color'], variableTheme.value['border-opacity'])
  const themeMode = vuetifyTheme.global.current.value.dark ? 'dark' : 'light'

  return {
    chart: {
      type: 'area',
      parentHeightOffset: 0,
      toolbar: { show: false },
      animations: {
        enabled: true,
        easing: 'easeinout',
        speed: 450,
        animateGradually: { enabled: true, delay: 100 },
        dynamicAnimation: { enabled: true, speed: 350 },
      },
      background: 'transparent',
      foreColor: axisLabelColor,
      zoom: {
        enabled: false,
        allowMouseWheelZoom: false,
      },
      selection: { enabled: false },
    },
    theme: {
      mode: themeMode,
    },
    tooltip: {
      enabled: true,
      shared: true,
      intersect: false,
      theme: themeMode,
      x: {
        formatter: (value: string) => formatChartDate(value),
      },
      y: {
        formatter: (value: number) => `${value.toLocaleString()} GB`,
      },
    },
    grid: {
      borderColor: gridColor,
      strokeDashArray: 6,
      xaxis: { lines: { show: false } },
      yaxis: { lines: { show: true } },
      padding: { top: -10, left: 2, right: 8, bottom: 0 },
    },
    stroke: {
      width: [3, 3],
      lineCap: 'round',
      curve: 'smooth',
    },
    colors: [currentTheme.value.success, currentTheme.value.warning],
    legend: { show: false },
    markers: {
      size: 0,
      strokeWidth: 2,
      strokeColors: currentTheme.value.surface,
      hover: { size: 6, sizeOffset: 2 },
    },
    dataLabels: { enabled: false },
    xaxis: {
      type: 'category',
      categories: siteDatas.value.map(item => item.updated_day),
      labels: {
        show: true,
        formatter: (val: string) => formatChartDate(val),
        style: { colors: axisLabelColor, fontSize: '10px' },
      },
      axisTicks: { show: false },
      axisBorder: { show: false },
      crosshairs: { stroke: { color: currentTheme.value.success, opacity: 0.2, dashArray: 4 } },
    },
    yaxis: {
      title: {
        text: 'GB',
        style: { color: axisLabelColor, fontSize: '10px', fontWeight: 500 },
      },
      labels: {
        formatter: function (val: number) {
          return val.toLocaleString()
        },
        style: { colors: axisLabelColor, fontSize: '10px' },
      },
    },
    fill: {
      type: 'gradient',
      gradient: {
        shade: 'light',
        type: 'vertical',
        shadeIntensity: 0.28,
        opacityFrom: 0.38,
        opacityTo: 0.04,
        stops: [0, 90, 100],
      },
    },
    noData: {
      text: t('dialog.siteUserData.noData'),
      align: 'center',
      verticalAlign: 'middle',
      style: { color: axisLabelColor, fontSize: '13px' },
    },
  }
})

// 做种分布列，seeding_info的格式为[[x, y], [x, y], ...]，x为做种数，y为做种体积，做种体积需要转换为GB
const seedingSeries = computed(() => {
  const seedingInfo = siteData.value?.seeding_info as [number?, number?][] | undefined

  return [
    {
      name: t('dialog.siteUserData.volumeTitle'),
      data: seedingInfo?.map(item => [item[0] ?? 0, Math.round((item[1] ?? 0) / 1024 / 1024 / 1024)]) ?? [],
    },
  ]
})

// 做种分布图形选项
const seedingChartOptions = computed(() => {
  const axisLabelColor = toThemeRgba(currentTheme.value['on-surface'], variableTheme.value['medium-emphasis-opacity'])
  const gridColor = toThemeRgba(variableTheme.value['border-color'], variableTheme.value['border-opacity'])
  const themeMode = vuetifyTheme.global.current.value.dark ? 'dark' : 'light'

  return {
    chart: {
      type: 'scatter',
      parentHeightOffset: 0,
      toolbar: { show: false },
      animations: {
        enabled: true,
        easing: 'easeinout',
        speed: 420,
        dynamicAnimation: { speed: 320 },
      },
      background: 'transparent',
      foreColor: axisLabelColor,
      zoom: {
        enabled: false,
        allowMouseWheelZoom: false,
      },
      selection: { enabled: false },
    },
    theme: {
      mode: themeMode,
    },
    tooltip: {
      enabled: true,
      theme: themeMode,
      intersect: true,
      x: {
        formatter: function (val: number) {
          return `${t('dialog.siteUserData.countTitle')}${val.toLocaleString()}`
        },
      },
      y: {
        formatter: (val: number) => `${val.toLocaleString()} GB`,
      },
    },
    grid: {
      borderColor: gridColor,
      strokeDashArray: 6,
      xaxis: { lines: { show: true } },
      yaxis: { lines: { show: true } },
      padding: { top: -4, left: 4, right: 12, bottom: 4 },
    },
    colors: [currentTheme.value.primary],
    markers: {
      size: 7,
      strokeWidth: 2,
      strokeColors: currentTheme.value.surface,
      hover: { size: 9, sizeOffset: 2 },
    },
    dataLabels: { enabled: false },
    xaxis: {
      type: 'numeric',
      labels: {
        show: true,
        formatter: function (val: number) {
          return Math.round(val).toLocaleString()
        },
        style: { colors: axisLabelColor, fontSize: '10px' },
      },
      title: {
        text: t('dialog.siteUserData.countTitle'),
        style: { color: axisLabelColor, fontSize: '10px', fontWeight: 500 },
      },
      tickAmount: 10,
      axisTicks: { show: false },
      axisBorder: { show: false },
    },
    yaxis: {
      title: {
        text: 'GB',
        style: { color: axisLabelColor, fontSize: '10px', fontWeight: 500 },
      },
      labels: {
        formatter: function (val: number) {
          return val.toLocaleString() + ' GB'
        },
        style: { colors: axisLabelColor, fontSize: '10px' },
      },
    },
    noData: {
      text: t('dialog.siteUserData.noData'),
      align: 'center',
      verticalAlign: 'middle',
      style: { color: axisLabelColor, fontSize: '13px' },
    },
  }
})

// 根据传入属性，计算列表数据中第一条与第二条的差值，如果没有第二条则差值为全部
const diffData = computed(() => {
  if (siteDatas.value.length < 2) {
    return siteData.value
  }
  const first = siteDatas.value[siteDatas.value.length - 1]
  const second = siteDatas.value[siteDatas.value.length - 2]
  return {
    bonus: (first.bonus ?? 0) - (second.bonus ?? 0),
    ratio: (first.ratio ?? 0) - (second.ratio ?? 0),
    upload: (first.upload ?? 0) - (second.upload ?? 0),
    download: (first.download ?? 0) - (second.download ?? 0),
    seeding: (first.seeding ?? 0) - (second.seeding ?? 0),
    seeding_size: (first.seeding_size ?? 0) - (second.seeding_size ?? 0),
  }
})

// 格式化差值
function getDiffString(diff: number | undefined, format: boolean = true) {
  if (diff === undefined) {
    return '0'
  }
  if (format) {
    return diff >= 0 ? `+${diff.toLocaleString()}` : diff.toLocaleString()
  }
  return diff >= 0 ? `+${diff}` : diff
}

// 根据差值的正负，返回不同的样式
function getDiffClass(diff: number | undefined) {
  if (diff === undefined) {
    return ''
  }
  if (diff == 0) {
    return ''
  }
  return diff > 0 ? 'text-success' : 'text-error'
}

// 查询站点用户数据
async function fetchSiteUserData(failureOperation: 'load' | 'refresh' = 'load', generation?: number) {
  const activeGeneration = generation ?? ++operationGeneration
  if (!generation) loading.value = true

  try {
    const result = await api.get<ApiResponse<SiteUserData[]>, ApiResponse<SiteUserData[]>>(
      `site/userdata/${props.site?.id}`,
    )
    if (activeGeneration !== operationGeneration) return false

    if (result.success) {
      // 使用nextTick确保DOM更新完成后再更新图表数据
      await nextTick()
      if (activeGeneration !== operationGeneration) return false

      siteDatas.value = result.data.sort((a, b) => (a.updated_day || '').localeCompare(b.updated_day || ''))
    } else if (result.message) {
      failedOperation.value = failureOperation
      failureMessage.value = result.message
      return false
    }

    failedOperation.value = undefined
    failureMessage.value = undefined
    return true
  } catch (error) {
    if (activeGeneration !== operationGeneration) return false

    console.error(error)
    failedOperation.value = failureOperation
    failureMessage.value = getApiErrorMessage(error)
  } finally {
    if (activeGeneration === operationGeneration) {
      loading.value = false
    }
  }

  return false
}

// 刷新站点数据
async function refreshSiteData() {
  if (refreshing.value) return
  const generation = ++operationGeneration
  loading.value = false
  refreshing.value = true
  progressDialog.value = true
  try {
    const result = await api.post<ApiResponse<unknown>, ApiResponse<unknown>>(`site/userdata/${props.site?.id}`)
    if (generation !== operationGeneration) return

    if (result.success) {
      await fetchSiteUserData('refresh', generation)
    } else {
      failedOperation.value = 'refresh'
      failureMessage.value = result.message
    }
  } catch (error) {
    if (generation !== operationGeneration) return

    console.error(error)
    failedOperation.value = 'refresh'
    failureMessage.value = getApiErrorMessage(error)
  } finally {
    if (generation === operationGeneration) {
      refreshing.value = false
      progressDialog.value = false
    }
  }
}

// 重试最近失败的请求，刷新失败时继续保留当前数据。
function retryFailedOperation() {
  if (refreshing.value || loading.value) return
  if (failedOperation.value === 'refresh') {
    refreshSiteData()
  } else {
    fetchSiteUserData()
  }
}

onBeforeMount(() => {
  // 延迟加载，确保组件完全挂载
  nextTick(() => {
    fetchSiteUserData()
  })
})
</script>

<template>
  <VDialog scrollable eager max-width="80rem" :fullscreen="!display.mdAndUp.value">
    <VCard class="site-data-dialog">
      <VCardItem class="mp-dialog-header">
        <VCardTitle class="site-data-dialog__title">
          {{ t('dialog.siteUserData.title') }} - {{ props.site?.name }}
        </VCardTitle>
        <template #append>
          <VBtn
            variant="tonal"
            size="small"
            color="primary"
            prepend-icon="mdi-refresh"
            :loading="refreshing"
            :disabled="refreshing"
            @click.stop="refreshSiteData"
          >
            {{ t('common.refresh') }}
          </VBtn>
        </template>
      </VCardItem>
      <VDialogCloseBtn @click="emit('close')" />
      <hr class="mp-hairline" />

      <VCardText class="site-data-dialog__body">
        <div v-if="failedOperation" role="alert" class="mp-inline-note mp-inline-note--error site-data-failure mb-5">
          <VIcon icon="mdi-alert-circle-outline" size="18" />
          <div class="site-data-failure-message">
            <div class="font-weight-medium">
              {{
                failedOperation === 'refresh'
                  ? t('dialog.siteUserData.refreshFailed')
                  : t('dialog.siteUserData.loadFailed')
              }}
            </div>
            <div v-if="failureMessage" class="text-body-2 mt-1">{{ failureMessage }}</div>
          </div>
          <VBtn
            size="small"
            variant="tonal"
            color="error"
            prepend-icon="mdi-refresh"
            :loading="refreshing || loading"
            :disabled="refreshing || loading"
            @click="retryFailedOperation"
          >
            {{ t('common.retry') }}
          </VBtn>
        </div>

        <!-- 8 项 KPI：单块无框 4×2 指标网格 -->
        <section class="site-data-kpi-grid mp-well">
          <!-- 用户等级 -->
          <div class="site-data-kpi-item">
            <span class="site-data-kpi-label">
              <VIcon icon="mdi-account-outline" size="14" />
              {{ t('dialog.siteUserData.userLevel') }}
            </span>
            <div class="site-data-kpi-value">
              {{ siteData?.user_level || t('dialog.siteUserData.noData') }}
            </div>
          </div>

          <!-- 积分 -->
          <div class="site-data-kpi-item">
            <span class="site-data-kpi-label">
              <VIcon icon="mdi-scoreboard-outline" size="14" />
              {{ t('dialog.siteUserData.bonus') }}
            </span>
            <div class="site-data-kpi-value">
              <span>{{ siteData?.bonus?.toLocaleString() }}</span>
              <span class="site-data-kpi-delta" :class="getDiffClass(diffData?.bonus)">
                ({{ getDiffString(diffData?.bonus) }})
              </span>
            </div>
          </div>

          <!-- 分享率 -->
          <div class="site-data-kpi-item">
            <span class="site-data-kpi-label">
              <VIcon icon="mdi-percent" size="14" />
              {{ t('dialog.siteUserData.ratio') }}
            </span>
            <div class="site-data-kpi-value">
              <span>{{ siteData?.ratio }}</span>
              <span class="site-data-kpi-delta" :class="getDiffClass(diffData?.ratio)">
                ({{ getDiffString(diffData?.ratio) }})
              </span>
            </div>
          </div>

          <!-- 总上传量 -->
          <div class="site-data-kpi-item">
            <span class="site-data-kpi-label">
              <VIcon icon="mdi-upload" size="14" />
              {{ t('dialog.siteUserData.uploadTotal') }}
            </span>
            <div class="site-data-kpi-value">
              <span>{{ formatFileSize(siteData?.upload || 0) }}</span>
              <span class="site-data-kpi-delta" :class="getDiffClass(diffData?.upload)">
                ({{ formatFileSize(diffData?.upload || 0, 2, true) }})
              </span>
            </div>
          </div>

          <!-- 总下载量 -->
          <div class="site-data-kpi-item">
            <span class="site-data-kpi-label">
              <VIcon icon="mdi-download" size="14" />
              {{ t('dialog.siteUserData.downloadTotal') }}
            </span>
            <div class="site-data-kpi-value">
              <span>{{ formatFileSize(siteData?.download || 0) }}</span>
              <span class="site-data-kpi-delta" :class="getDiffClass(diffData?.download)">
                ({{ formatFileSize(diffData?.download || 0, 2, true) }})
              </span>
            </div>
          </div>

          <!-- 总做种数 -->
          <div class="site-data-kpi-item">
            <span class="site-data-kpi-label">
              <VIcon icon="mdi-seed-outline" size="14" />
              {{ t('dialog.siteUserData.seedingCount') }}
            </span>
            <div class="site-data-kpi-value">
              <span>{{ siteData?.seeding?.toLocaleString() }}</span>
              <span class="site-data-kpi-delta" :class="getDiffClass(diffData?.seeding)">
                ({{ getDiffString(diffData?.seeding) }})
              </span>
            </div>
          </div>

          <!-- 总做种体积 -->
          <div class="site-data-kpi-item">
            <span class="site-data-kpi-label">
              <VIcon icon="mdi-database-outline" size="14" />
              {{ t('dialog.siteUserData.seedingSize') }}
            </span>
            <div class="site-data-kpi-value">
              <span>{{ formatFileSize(siteData?.seeding_size || 0) }}</span>
              <span class="site-data-kpi-delta" :class="getDiffClass(diffData?.seeding_size)">
                ({{ formatFileSize(diffData?.seeding_size || 0, 2, true) }})
              </span>
            </div>
          </div>

          <!-- 加入时间 -->
          <div class="site-data-kpi-item">
            <span class="site-data-kpi-label">
              <VIcon icon="mdi-calendar-outline" size="14" />
              {{ t('dialog.siteUserData.joinTime') }}
            </span>
            <div class="site-data-kpi-value">
              {{ siteData?.join_at?.split(' ')[0] }}
            </div>
          </div>
        </section>

        <VRow class="site-data-chart-grid mt-4">
          <VCol cols="12" md="7">
            <section class="site-data-chart-panel mp-well">
              <header class="site-data-chart-header">
                <div class="site-data-chart-title">
                  <VIcon icon="mdi-chart-areaspline" size="16" color="success" />
                  <span>{{ t('dialog.siteUserData.trafficHistory') }}</span>
                </div>
                <span class="site-data-chart-caption">GB</span>
              </header>
              <div class="site-data-chart-content">
                <div class="site-data-chart-plot">
                  <VApexChart type="line" :options="historyChartOptions" :series="historySeries" height="100%" />
                </div>
                <div class="site-data-chart-legend">
                  <span
                    ><i class="site-data-legend-dot site-data-legend-dot--upload" />{{ historySeries[0].name }}</span
                  >
                  <span
                    ><i class="site-data-legend-dot site-data-legend-dot--download" />{{ historySeries[1].name }}</span
                  >
                </div>
              </div>
            </section>
          </VCol>
          <VCol cols="12" md="5">
            <section class="site-data-chart-panel mp-well">
              <header class="site-data-chart-header">
                <div class="site-data-chart-title">
                  <VIcon icon="mdi-chart-scatter-plot" size="16" color="primary" />
                  <span>{{ t('dialog.siteUserData.seedingDistribution') }}</span>
                </div>
                <span class="site-data-chart-caption">GB</span>
              </header>
              <div class="site-data-chart-content">
                <div class="site-data-chart-plot">
                  <VApexChart type="scatter" :options="seedingChartOptions" :series="seedingSeries" height="100%" />
                </div>
                <div class="site-data-chart-legend">
                  <span><i class="site-data-legend-dot site-data-legend-dot--seed" />{{ seedingSeries[0].name }}</span>
                </div>
              </div>
            </section>
          </VCol>
        </VRow>
      </VCardText>
    </VCard>
    <!-- 进度框 -->
    <ProgressDialog v-if="progressDialog" v-model="progressDialog" :text="t('dialog.siteUserData.refreshing')" />
  </VDialog>
</template>

<style scoped>
.mp-dialog-header {
  padding-block: 14px;
  padding-inline: 22px 54px;
}

.site-data-dialog__title {
  font-size: 1rem;
  font-weight: 600;
}

.site-data-dialog__body {
  padding: 20px 22px !important;
}

.site-data-failure {
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  padding: 10px 14px;
}

.site-data-failure-message {
  flex: 1 1 16rem;
  min-inline-size: 0;
  overflow-wrap: anywhere;
}

.site-data-kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 18px 24px;
  padding: 18px 20px;
}

.site-data-kpi-item {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-inline-size: 0;
}

.site-data-kpi-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: rgba(var(--v-theme-on-surface), 0.62);
  font-size: 0.75rem;
  font-weight: 500;
  line-height: 1.3;
}

.site-data-kpi-value {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 6px;
  color: rgba(var(--v-theme-on-surface), 0.94);
  font-size: 1.05rem;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.site-data-kpi-delta {
  display: inline-flex;
  align-items: center;
  border-radius: 999px;
  background: rgba(var(--v-theme-on-surface), 0.05);
  color: rgba(var(--v-theme-on-surface), 0.62);
  font-size: 0.68rem;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  line-height: 1;
  padding: 3px 6px;
}

.site-data-kpi-delta.text-success {
  background: rgba(var(--v-theme-success), 0.12);
  color: rgb(var(--v-theme-success)) !important;
}

.site-data-kpi-delta.text-error {
  background: rgba(var(--v-theme-error), 0.12);
  color: rgb(var(--v-theme-error)) !important;
}

.site-data-chart-panel {
  display: flex;
  flex-direction: column;
  block-size: 100%;
  min-block-size: 310px;
  padding: 16px 18px 14px;
}

.site-data-chart-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-block-end: 10px;
}

.site-data-chart-title {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-inline-size: 0;
  color: rgba(var(--v-theme-on-surface), 0.88);
  font-size: 0.875rem;
  font-weight: 600;
}

.site-data-chart-title > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.site-data-chart-caption {
  flex-shrink: 0;
  color: rgba(var(--v-theme-on-surface), 0.56);
  font-size: 0.7rem;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}

.site-data-chart-content {
  display: flex;
  flex: 1 1 auto;
  min-block-size: 0;
  flex-direction: column;
  overflow: hidden;
}

.site-data-chart-plot {
  flex: 1 1 auto;
  min-block-size: 230px;
  block-size: clamp(15rem, 25vw, 20rem);
  min-inline-size: 0;
}

.site-data-chart-legend {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 1rem;
  border-block-start: 1px solid var(--mp-hairline);
  color: rgba(var(--v-theme-on-surface), 0.64);
  font-size: 0.72rem;
  padding-block-start: 0.65rem;
}

.site-data-chart-legend > span {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  min-inline-size: 0;
}

.site-data-legend-dot {
  display: inline-block;
  border-radius: 50%;
  block-size: 0.48rem;
  inline-size: 0.48rem;
}

.site-data-legend-dot--upload {
  background: rgb(var(--v-theme-success));
}

.site-data-legend-dot--download {
  background: rgb(var(--v-theme-warning));
}

.site-data-legend-dot--seed {
  background: rgb(var(--v-theme-primary));
}

@media (max-width: 960px) {
  .site-data-kpi-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 14px 16px;
    padding: 14px 16px;
  }
}

@media (max-width: 600px) {
  .mp-dialog-header {
    padding-inline: 16px 48px;
  }

  .site-data-dialog__body {
    padding: 16px !important;
  }

  .site-data-chart-panel {
    min-block-size: 280px;
    padding: 14px;
  }

  .site-data-chart-plot {
    min-block-size: 210px;
    block-size: 14rem;
  }

  .site-data-chart-legend {
    gap: 0.75rem;
  }
}
</style>
