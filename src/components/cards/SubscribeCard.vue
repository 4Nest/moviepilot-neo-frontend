<script lang="ts" setup>
import { useToast } from 'vue-toastification'
import { useConfirm } from '@/composables/useConfirm'
import { formatDateDifference } from '@/@core/utils/formatters'
import { formatSeasonLabel } from '@/@core/utils/season'
import api, { getApiErrorMessage } from '@/api'
import type { Subscribe } from '@/api/types'
import router from '@/router'
import { useI18n } from '@/composables/useChineseText'
import { useDisplay } from 'vuetify'
import { useGlobalSettingsStore, useUserStore } from '@/stores'
import { openSharedDialog } from '@/composables/useSharedDialog'
import { getDisplayImageUrl } from '@/utils/imageUtils'
import { resolveSubscribeMediaKey } from '@/utils/subscribeIdentity'
import {
  countCompletedEnabledVersions,
  formatDecisionSummary,
  getEnabledVersionRules,
  getValidVersionRules,
  isTvSubscribeRecord,
  normalizeSafeEpisodeTotal,
  resolveEffectiveDecisionSummary,
  resolveSubscribeDownloadedEpisode,
  resolveSubscribeWashedEpisode,
  toBooleanFlag,
} from '@/utils/subscribeNormalize'

const SubscribeEditDialog = defineAsyncComponent(() => import('../dialog/SubscribeEditDialog.vue'))
const SubscribeFilesDialog = defineAsyncComponent(() => import('../dialog/SubscribeFilesDialog.vue'))
const SubscribeShareDialog = defineAsyncComponent(() => import('../dialog/SubscribeShareDialog.vue'))
const SubscribeVersionsDialog = defineAsyncComponent(() => import('../dialog/SubscribeVersionsDialog.vue'))

// 显示器宽度
const display = useDisplay()

// 国际化
const { t } = useI18n()

// 输入参数
const props = defineProps({
  media: Object as PropType<Subscribe>,
  batchMode: {
    type: Boolean,
    default: false,
  },
  selected: {
    type: Boolean,
    default: false,
  },
  sortable: {
    type: Boolean,
    default: false,
  },
})

// 从 provide 中获取全局设置
// 全局设置
const globalSettingsStore = useGlobalSettingsStore()
const globalSettings = globalSettingsStore.globalSettings
const userStore = useUserStore()
const isSuperUser = computed(() => userStore.superUser)
const subscriberName = computed(() => props.media?.username?.trim() || '')

// 定义触发的自定义事件
const emit = defineEmits(['remove', 'save', 'select'])

// 确认框
const createConfirm = useConfirm()

// 提示框
const $toast = useToast()

// 图片是否加载完成
const imageLoaded = ref(false)

// 操作防连点锁，避免重复提交删除、搜索、启停或恢复请求
const isDeleting = ref(false)
const isSearching = ref(false)
const isTogglingStatus = ref(false)
const isRecovering = ref(false)

// 当前的订阅状态（缺失时兜底运行态 R，避免误标待定 P）
const subscribeState = ref<string>(props.media?.state ?? 'R')

// 上一次更新时间
const lastUpdateText = computed(() => (props.media?.last_update ? formatDateDifference(props.media.last_update) : ''))

// 已下载集数：多版本取后端派生 completed_episode，普通订阅取 total - lack。
const downloadedEpisode = computed(() => resolveSubscribeDownloadedEpisode(props.media))

// 是否开启洗版，供电影和电视剧共用洗版标识与配色。
const hasBestVersion = computed(() => toBooleanFlag(props.media?.best_version))

// 是否为电视剧洗版订阅，仅影响分集进度条与 tooltip 的展示分支。
const isBestVersion = computed(() => hasBestVersion.value && isTvSubscribeRecord(props.media))

const rightBottomStateDisplay = computed(() => {
  if (subscribeState.value === 'S') {
    return { icon: 'mdi-pause-circle', label: t('subscribe.cardStatePaused') }
  }
  if (subscribeState.value === 'P') {
    return { icon: 'mdi-clock', label: t('subscribe.cardStatePending') }
  }
  return null
})

// 移动端紧凑卡片的状态展示，颜色统一映射到 Vuetify 全局主题 token。
const compactStateDisplay = computed(() => {
  if (subscribeState.value === 'S') {
    return { color: 'secondary', icon: 'mdi-pause-circle-outline', label: t('subscribe.cardStatePaused') }
  }
  if (subscribeState.value === 'P') {
    return { color: 'info', icon: 'mdi-timer-sand', label: t('subscribe.cardStatePending') }
  }
  if (hasBestVersion.value) {
    return { color: 'success', icon: 'mdi-shimmer', label: t('subscribe.subscribing') }
  }
  return { color: 'primary', icon: 'mdi-rss', label: t('subscribe.subscribing') }
})

// 洗版徽标：共用 mdi-shimmer 图标，分集 / 全集 由 full 标记区分背景
const bestVersionBadge = computed(() => {
  if (!hasBestVersion.value) return null
  return {
    icon: 'mdi-shimmer',
    full: toBooleanFlag(props.media?.best_version_full),
  }
})

// 多版本订阅状态：版本数与已完成版本数仅统计启用版本，全停用时不展示无意义的 0 / 0 徽标
const validVersionRules = computed(() => getValidVersionRules(props.media))
const enabledVersionRules = computed(() => getEnabledVersionRules(props.media))
const hasMultipleVersions = computed(() => validVersionRules.value.length > 1)
const versionCount = computed(() => enabledVersionRules.value.length)
const completedVersionCount = computed(() => countCompletedEnabledVersions(props.media))
const showMultiVersionBadge = computed(() => hasMultipleVersions.value && versionCount.value > 0)

// 决策摘要：顶层为空时从启用版本的 version_progress 中读取最新一条摘要
const effectiveDecisionSummary = computed(() => resolveEffectiveDecisionSummary(props.media))

const decisionSummaryText = computed(() => formatDecisionSummary(effectiveDecisionSummary.value))

// 已洗版集数：取后端派生字段 completed_episode
const completedEpisode = computed(() => resolveSubscribeWashedEpisode(props.media))

// 安全规范化总集数（排除 NaN / Infinity / 负数 / 0）
const safeTotalEpisode = computed(() => normalizeSafeEpisodeTotal(props.media?.total_episode))

// 卡片主文案：已下载集数 / 总集数
const subscribeProgressText = computed(() => {
  const total = safeTotalEpisode.value
  if (total <= 0) return ''
  return `${downloadedEpisode.value} / ${total}`
})

// 订阅卡片 hover 文案：
// - 普通订阅：「已下载 X · 共 Y 集」
// - 洗版订阅：「已下载 X · 已洗版 N · 共 Y 集」
const subscribeProgressTooltip = computed(() => {
  const total = safeTotalEpisode.value
  if (total <= 0) return ''

  if (isBestVersion.value) {
    return t('subscribe.bestVersionEpisodeProgressTooltip', {
      completed: completedEpisode.value,
      downloaded: downloadedEpisode.value,
      total,
    })
  }

  return t('subscribe.subscribeProgressTooltip', { downloaded: downloadedEpisode.value, total })
})

// 图片加载完成响应
function imageLoadHandler() {
  imageLoaded.value = true
}

// 进度条 model 段百分比：洗版订阅表示"已洗版"占比（亮段），普通订阅表示"已下载"占比
function getPercentage() {
  const total = safeTotalEpisode.value
  if (total <= 0) return 0
  const value = isBestVersion.value ? completedEpisode.value : downloadedEpisode.value
  const pct = Math.round((value / total) * 100)
  return Number.isFinite(pct) ? Math.min(Math.max(pct, 0), 100) : 0
}

// 洗版进度条的 buffer 段百分比：表示"已下载"占比，仅在洗版场景被模板调用
function getBufferPercentage() {
  const total = safeTotalEpisode.value
  if (!isBestVersion.value || total <= 0) return 0
  const pct = Math.round((downloadedEpisode.value / total) * 100)
  return Number.isFinite(pct) ? Math.min(Math.max(pct, 0), 100) : 0
}

// 删除订阅
async function removeSubscribe() {
  if (isDeleting.value) return

  const isConfirmed = await createConfirm({
    type: 'warn',
    title: t('common.confirm'),
    content: `是否确认取消订阅 ${props.media?.name || ''}？`,
  })
  if (!isConfirmed) return

  isDeleting.value = true
  try {
    const result: { [key: string]: any } = await api.delete(`subscribe/${props.media?.id}`)

    if (result.success) {
      // 立即通知父组件移除对应订阅 ID 并静默对齐
      emit('remove', props.media?.id)
    } else {
      $toast.error(
        result.message ? t('subscribe.cancelFailed', { message: result.message }) : t('subscribe.requestFailed'),
      )
    }
  } catch (e) {
    $toast.error(getApiErrorMessage(e) || t('subscribe.requestFailed'))
    console.log(e)
  } finally {
    isDeleting.value = false
  }
}

// 搜索订阅
async function searchSubscribe() {
  if (isSearching.value || isDeleting.value) return
  isSearching.value = true
  try {
    const result: { [key: string]: any } = await api.get(`subscribe/search/${props.media?.id}`)

    // 提示
    if (result.success) $toast.success(`${props.media?.name} 提交搜索请求成功！`)
    else $toast.error(result.message || t('subscribe.requestFailed'))
  } catch (e) {
    $toast.error(getApiErrorMessage(e) || t('subscribe.requestFailed'))
    console.log(e)
  } finally {
    isSearching.value = false
  }
}

// 切换订阅状态
async function toggleSubscribeStatus(state: 'R' | 'S') {
  if (isTogglingStatus.value || isDeleting.value) return
  isTogglingStatus.value = true
  try {
    // 根据传入的 state 判断对应的操作文字
    const action = state === 'S' ? t('common.pause') : t('common.enable')
    // 弹出确认框
    const isConfirmed = await createConfirm({
      title: t('common.confirmAction', { action }),
      content: t('subscribe.confirmToggle', { action, name: props.media?.name }),
    })
    if (!isConfirmed) return
    // 调用 API 更新订阅状态
    const result: { [key: string]: any } = await api.put(`subscribe/status/${props.media?.id}?state=${state}`)
    // 提示
    if (result.success) {
      $toast.success(t('subscribe.toggleSuccess', { name: props.media?.name, action }))
      subscribeState.value = state
      emit('save')
    } else {
      $toast.error(t('subscribe.toggleFailed', { action, message: result.message || t('subscribe.requestFailed') }))
    }
  } catch (e) {
    $toast.error(getApiErrorMessage(e) || t('subscribe.requestFailed'))
    console.log(e)
  } finally {
    isTogglingStatus.value = false
  }
}

// 重置订阅
type RecoveryAction = 'recompute-progress' | 'clear-progress' | 'force-search'

const recoveryActions: Record<RecoveryAction, { title: string; confirm: string; success: string }> = {
  'recompute-progress': {
    title: '重新计算进度',
    confirm: '将根据媒体库与下载记录重新计算进度，不会删除或重新下载文件。是否继续？',
    success: '进度已重新计算',
  },
  'clear-progress': {
    title: '清空订阅进度',
    confirm: '将清空已下载记录、版本进度和完成状态；未入库内容可能再次下载。是否继续？',
    success: '订阅进度已清空',
  },
  'force-search': {
    title: '强制重新搜索一次',
    confirm: '本次将忽略媒体库已有判断并搜索资源，不删除文件，也不会永久修改订阅设置。是否继续？',
    success: '已提交强制搜索',
  },
}

async function runRecoveryAction(action: RecoveryAction) {
  if (isRecovering.value || isDeleting.value) return
  const config = recoveryActions[action]
  isRecovering.value = true
  try {
    const confirmed = await createConfirm({ title: config.title, content: config.confirm })
    if (!confirmed) return
    const result: { success?: boolean; message?: string } = await api.post(`subscribe/${props.media?.id}/${action}`)
    if (!result.success) {
      $toast.error(result.message || '操作失败')
      return
    }
    $toast.success(config.success)
    if (action === 'clear-progress') subscribeState.value = 'R'
    emit('save')
  } catch (e) {
    $toast.error(getApiErrorMessage(e) || t('subscribe.requestFailed'))
    console.log(e)
  } finally {
    isRecovering.value = false
  }
}
//  分享订阅
async function shareSubscribe() {
  if (!props.media) return

  openSharedDialog(SubscribeShareDialog, { sub: props.media }, {}, { closeOn: ['close'] })
}

// 编辑订阅响应：可定位到具体版本或直接进入新增版本模式
async function editSubscribeDialog(versionId?: string, addVersion = false) {
  openSharedDialog(
    SubscribeEditDialog,
    { subid: props.media?.id, versionId, addVersion },
    {
      remove: onSubscribeEditRemove,
      save: onSubscribeEditSave,
    },
    { closeOn: ['close', 'save', 'remove'] },
  )
}

// 多版本订阅的版本选择页
function openVersionsDialog() {
  openSharedDialog(
    SubscribeVersionsDialog,
    { subscribe: props.media },
    {
      select: (versionId: string) => editSubscribeDialog(versionId),
      add: () => editSubscribeDialog(undefined, true),
      save: () => emit('save'),
    },
    { closeOn: ['close', 'select', 'add'] },
  )
}

// 编辑入口：多版本订阅先进入版本选择页
function openSubscribeEntry() {
  if (hasMultipleVersions.value) openVersionsDialog()
  else editSubscribeDialog()
}

// 获得mediaid（统一复用 subscribeIdentity 主键优先级）
function getMediaId() {
  return resolveSubscribeMediaKey(props.media)
}

// 查看媒体详情
async function viewMediaDetail() {
  router.push({
    path: '/media',
    query: {
      mediaid: getMediaId(),
      title: props.media?.name,
      year: props.media?.year,
      type: props.media?.type,
    },
  })
}

// 查看文件详情
async function viewSubscribeFiles() {
  openSharedDialog(SubscribeFilesDialog, { subid: props.media?.id }, {}, { closeOn: ['close'] })
}

// 弹出菜单
const dropdownItems = computed(() => [
  {
    title: t('common.edit'),
    value: 1,
    props: {
      prependIcon: 'mdi-file-edit-outline',
      click: openSubscribeEntry,
    },
    show: isSuperUser.value,
  },
  {
    title: t('subscribe.addVersion'),
    value: 9,
    props: {
      prependIcon: 'mdi-layers-plus',
      click: () => editSubscribeDialog(undefined, true),
    },
    show: isSuperUser.value,
  },
  {
    title: t('common.search'),
    value: 2,
    props: {
      prependIcon: 'mdi-magnify',
      click: searchSubscribe,
    },
    show: isSuperUser.value,
  },
  {
    title: subscribeState.value === 'S' ? t('common.enable') : t('common.pause'),
    value: 5,
    props: {
      prependIcon: subscribeState.value === 'S' ? 'mdi-play' : 'mdi-pause',
      click: () => toggleSubscribeStatus(subscribeState.value === 'S' ? 'R' : 'S'),
      color: subscribeState.value === 'S' ? 'success' : 'info',
    },
  },
  {
    title: '重新计算进度',
    value: 6,
    props: {
      prependIcon: 'mdi-calculator-variant-outline',
      click: () => runRecoveryAction('recompute-progress'),
    },
    show: isSuperUser.value,
  },
  {
    title: '清空订阅进度',
    value: 10,
    props: {
      prependIcon: 'mdi-restore-alert',
      click: () => runRecoveryAction('clear-progress'),
      color: 'warning',
    },
    show: isSuperUser.value,
  },
  {
    title: '强制重新搜索一次',
    value: 11,
    props: {
      prependIcon: 'mdi-magnify-scan',
      click: () => runRecoveryAction('force-search'),
      color: 'warning',
    },
    show: isSuperUser.value,
  },
  {
    title: t('common.share'),
    value: 7,
    props: {
      prependIcon: 'mdi-share',
      click: shareSubscribe,
      color: 'success',
    },
    show: isSuperUser.value,
  },
  {
    title: t('subscribe.mediaDetail'),
    value: 3,
    props: {
      prependIcon: 'mdi-information-outline',
      click: viewMediaDetail,
    },
  },
  {
    title: t('subscribe.fileStatistics'),
    value: 4,
    props: {
      prependIcon: 'mdi-file-document-outline',
      click: viewSubscribeFiles,
    },
    show: isSuperUser.value,
  },
  {
    title: t('common.unsubscribe'),
    value: 8,
    props: {
      prependIcon: 'mdi-trash-can-outline',
      color: 'error',
      click: removeSubscribe,
    },
  },
])

// 监听插件/路由自动打开状态变化：多版本订阅进入版本选择视图，单版本进入编辑弹窗
watch(
  () => props.media?.page_open,
  (newOpenState, _) => {
    if (isSuperUser.value && newOpenState) openSubscribeEntry()
  },
  { immediate: true },
)

// 监听订阅状态（缺省兜底运行态 R）
watch(
  () => props.media?.state,
  newState => {
    subscribeState.value = newState ?? 'R'
  },
)

// 计算backdrop图片地址
const backdropUrl = computed(() => {
  const url = props.media?.backdrop || props.media?.poster
  return getDisplayImageUrl(url || '', globalSettings.GLOBAL_IMAGE_CACHE)
})

// 计算海报图片地址
const posterUrl = computed(() => {
  const url = props.media?.poster
  return getDisplayImageUrl(url || '', globalSettings.GLOBAL_IMAGE_CACHE)
})

// 订阅编辑保存
function onSubscribeEditSave() {
  emit('save')
}

// 订阅编辑取消
function onSubscribeEditRemove() {
  emit('remove', props.media?.id)
}

// 处理卡片点击事件
function handleCardClick() {
  if (props.sortable) {
    return
  }

  if (props.batchMode) {
    // 批量模式下触发选择事件
    emit('select')
  } else if (isSuperUser.value) {
    // 非批量模式下：多版本订阅先进入版本选择页，单版本直接编辑
    openSubscribeEntry()
  } else {
    viewMediaDetail()
  }
}
</script>

<template>
  <div class="h-full">
    <VHover>
      <template #default="hover">
        <!-- Hover 命中区域保持静止，避免卡片上浮后底边反复触发 mouseleave。 -->
        <div v-bind="hover.props" class="subscribe-card-hover-area w-full h-full">
          <div
            class="subscribe-card-shell app-hover-lift-card w-full h-full relative"
            :class="{
              'app-hover-lift-card--hovering': hover.isHovering && !props.sortable,
              'subscribe-card-shell--selected': props.batchMode && props.selected,
            }"
          >
            <VCard
              :key="props.media?.id"
              class="subscribe-card flex flex-col h-full overflow-hidden"
              :class="{
                'subscribe-card--image-loaded': imageLoaded,
                'subscribe-card-paused': subscribeState === 'S',
                'subscribe-card-pending-tint': subscribeState === 'P',
                'subscribe-card-best-version-tint': display.xs.value && hasBestVersion && subscribeState === 'R',
                'subscribe-card--deleting': isDeleting,
                'cursor-move': props.sortable,
              }"
              min-height="150"
              @click="handleCardClick"
              :ripple="display.smAndUp.value && !props.batchMode && !props.sortable"
            >
              <div
                v-if="bestVersionBadge && display.smAndUp.value"
                class="best-version-badge"
                :class="{ 'best-version-badge-full': bestVersionBadge.full }"
              >
                <VIcon :icon="bestVersionBadge.icon" color="white" size="14" />
              </div>
              <div
                v-if="!props.sortable && display.smAndUp.value"
                class="subscribe-card-desktop-menu-wrap absolute top-1 right-4"
              >
                <IconBtn class="subscribe-card-desktop-menu" @click.stop>
                  <VIcon icon="mdi-dots-vertical" color="white" size="17" />
                  <VMenu activator="parent" close-on-content-click>
                    <VList density="compact">
                      <template v-for="(item, i) in dropdownItems" :key="i">
                        <VListItem v-if="item.show !== false" :base-color="item.props.color" @click="item.props.click">
                          <template #prepend>
                            <VIcon :icon="item.props.prependIcon" size="18" />
                          </template>
                          <VListItemTitle v-text="item.title" />
                        </VListItem>
                      </template>
                    </VList>
                  </VMenu>
                </IconBtn>
              </div>
              <template #image v-if="display.smAndUp.value">
                <VImg
                  :src="backdropUrl || posterUrl"
                  class="subscribe-card-desktop-image w-full h-full"
                  height="100%"
                  cover
                  @load="imageLoadHandler"
                  @error="imageLoadHandler"
                  position="top"
                >
                  <template #default>
                    <div class="absolute inset-0 outline-none subscribe-card-background"></div>
                  </template>
                </VImg>
              </template>

              <template v-if="display.xs.value">
                <div class="subscribe-card-mobile-media">
                  <VImg
                    class="subscribe-card-mobile-image"
                    :src="backdropUrl || posterUrl"
                    :aspect-ratio="16 / 9"
                    cover
                    position="top"
                    @load="imageLoadHandler"
                    @error="imageLoadHandler"
                  />
                  <div class="subscribe-card-mobile-image-scrim subscribe-card-background"></div>

                  <div v-if="lastUpdateText" class="subscribe-card-mobile-image-meta">
                    <div
                      v-if="lastUpdateText"
                      class="subscribe-card-mobile-image-meta__item subscribe-card-mobile-image-meta__updated"
                    >
                      <VIcon icon="mdi-download" size="12" />
                      <span>{{ lastUpdateText }}</span>
                    </div>
                  </div>

                  <div class="subscribe-card-mobile-title">
                    <div class="subscribe-card-mobile-title-text">
                      <span>{{ props.media?.name }}</span>
                      <span
                        v-if="formatSeasonLabel(props.media?.season, t('media.specials'))"
                        class="subscribe-card-mobile-season"
                      >
                        {{ formatSeasonLabel(props.media?.season, t('media.specials')) }}
                      </span>
                      <span v-if="showMultiVersionBadge" class="subscribe-card-mobile-versions">
                        <VIcon icon="mdi-layers-triple-outline" size="12" />
                        {{ versionCount }}
                      </span>
                    </div>
                  </div>
                </div>

                <div class="subscribe-card-mobile-body">
                  <div class="subscribe-card-mobile-footer">
                    <div class="subscribe-card-mobile-meta">
                      <div
                        class="subscribe-card-mobile-state"
                        :style="{ color: `rgb(var(--v-theme-${compactStateDisplay.color}))` }"
                        :title="compactStateDisplay.label"
                        :aria-label="compactStateDisplay.label"
                      >
                        <VIcon
                          :icon="compactStateDisplay.icon"
                          :data-subscribe-state-icon="compactStateDisplay.icon"
                          size="15"
                        />
                        <span v-if="subscribeProgressText" class="subscribe-card-mobile-progress-text">
                          {{ subscribeProgressText }}
                        </span>
                      </div>
                      <span
                        v-if="isSuperUser && subscriberName"
                        class="subscribe-card-mobile-owner"
                        :title="subscriberName"
                        data-testid="subscribe-card-mobile-owner"
                      >
                        <VIcon icon="mdi-account-outline" size="12" />
                        <span class="subscribe-card-mobile-owner__name">{{ subscriberName }}</span>
                      </span>

                      <IconBtn v-if="!props.sortable" class="subscribe-card-mobile-menu" size="small" @click.stop>
                        <VIcon icon="mdi-dots-horizontal" size="16" />
                        <VMenu activator="parent" close-on-content-click>
                          <VList density="compact">
                            <template v-for="(item, i) in dropdownItems" :key="i">
                              <VListItem
                                v-if="item.show !== false"
                                :base-color="item.props.color"
                                @click="item.props.click"
                              >
                                <template #prepend>
                                  <VIcon :icon="item.props.prependIcon" size="18" />
                                </template>
                                <VListItemTitle v-text="item.title" />
                              </VListItem>
                            </template>
                          </VList>
                        </VMenu>
                      </IconBtn>
                    </div>
                  </div>
                </div>

                <div v-if="safeTotalEpisode > 0" class="subscribe-card-mobile-progress">
                  <VProgressLinear
                    v-if="isBestVersion && getBufferPercentage() > 0"
                    :model-value="getPercentage()"
                    :buffer-value="getBufferPercentage()"
                    :bg-color="compactStateDisplay.color"
                    :color="compactStateDisplay.color"
                    :buffer-color="compactStateDisplay.color"
                    bg-opacity="0.16"
                    buffer-opacity="0.45"
                    height="3"
                  />
                  <VProgressLinear
                    v-else
                    :model-value="getPercentage()"
                    :bg-color="compactStateDisplay.color"
                    :color="compactStateDisplay.color"
                    bg-opacity="0.16"
                    height="3"
                  />
                </div>
              </template>

              <div v-else class="flex grow flex-col">
                <VCardText class="subscribe-card-desktop-head flex items-center">
                  <div
                    class="subscribe-card-poster flex-shrink-0 overflow-hidden relative"
                    v-if="posterUrl"
                    :class="{ 'cursor-move': props.sortable && display.mdAndUp.value }"
                  >
                    <VImg :src="posterUrl" aspect-ratio="2/3" cover>
                      <template #placeholder>
                        <div class="w-full h-full">
                          <VSkeletonLoader class="object-cover aspect-w-2 aspect-h-3" />
                        </div>
                      </template>
                    </VImg>
                  </div>
                  <div class="flex flex-col justify-center overflow-hidden pl-3">
                    <div class="subscribe-card-year text-white">{{ props.media?.year }}</div>
                    <div
                      class="subscribe-card-desktop-title mr-2 min-w-0 text-white text-ellipsis overflow-hidden line-clamp-2"
                    >
                      {{ props.media?.name }}
                      {{ formatSeasonLabel(props.media?.season, t('media.specials')) }}
                    </div>
                  </div>
                </VCardText>
                <VCardText class="subscribe-card-desktop-foot mt-auto">
                  <div class="subscribe-card-foot-left">
                    <!-- 守卫改用 safeTotalEpisode：防御负数/NaN/Infinity，同时兼容无 season 字段的电视剧订阅 -->
                    <div
                      v-if="safeTotalEpisode > 0"
                      class="subscribe-card-stat subscribe-card-stat--progress"
                      data-testid="subscribe-card-progress-trigger"
                    >
                      <VIcon icon="mdi-progress-download" size="14" color="white" class="flex-shrink-0" />
                      <span class="subscribe-card-metric text-white">{{ subscribeProgressText }}</span>
                      <VTooltip v-if="subscribeProgressTooltip" activator="parent" location="top">
                        {{ subscribeProgressTooltip }}
                      </VTooltip>
                    </div>
                    <!-- 独立兄弟容器承载多版本、订阅者与决策摘要 Tooltip，杜绝与进度 Tooltip 父子嵌套重叠 -->
                    <div
                      v-if="showMultiVersionBadge || (isSuperUser && subscriberName) || decisionSummaryText"
                      class="subscribe-card-foot-summary"
                      data-testid="subscribe-card-decision-trigger"
                    >
                      <!-- 多版本提示套用进度项模式：图标 + 已完成版本数/总版本数（全停用时不展示无意义的 0 / 0） -->
                      <div v-if="showMultiVersionBadge" class="subscribe-card-stat">
                        <VIcon icon="mdi-layers-triple-outline" size="14" color="white" class="flex-shrink-0" />
                        <span class="subscribe-card-metric text-white">
                          {{ completedVersionCount }} / {{ versionCount }}
                        </span>
                      </div>
                      <span
                        v-if="isSuperUser && subscriberName"
                        class="subscribe-card-owner"
                        data-testid="subscribe-card-owner"
                      >
                        <VIcon icon="mdi-account-outline" size="11" class="flex-shrink-0" />
                        <span class="subscribe-card-owner__name">{{ subscriberName }}</span>
                      </span>
                      <VTooltip v-if="decisionSummaryText" activator="parent" location="top">
                        {{ decisionSummaryText }}
                      </VTooltip>
                    </div>
                  </div>
                  <!-- 右下角元数据：与左侧指标同行弹性排布，避免多版本或长集数时重叠 -->
                  <div v-if="rightBottomStateDisplay" class="subscribe-card-corner-meta text-gray-300">
                    <VIcon :icon="rightBottomStateDisplay.icon" size="13" class="flex-shrink-0" />
                    <span>{{ rightBottomStateDisplay.label }}</span>
                  </div>
                  <div v-else-if="lastUpdateText" class="subscribe-card-corner-meta text-gray-300">
                    <VIcon icon="mdi-download" size="13" class="flex-shrink-0" />
                    <span>{{ lastUpdateText }}</span>
                  </div>
                </VCardText>
                <div class="w-full absolute bottom-0 left-0 right-0">
                  <!--
                  分集洗版模式：底色保持深绿、buffer 段显示"已下载未洗版"为浅绿、model 段显示"已洗版完成"为亮绿，
                  形成两段语义；其余订阅维持原有单段进度条
                -->
                  <VProgressLinear
                    v-if="isBestVersion && getBufferPercentage() > 0"
                    :model-value="getPercentage()"
                    :buffer-value="getBufferPercentage()"
                    bg-color="success"
                    bg-opacity="0.25"
                    color="success"
                    buffer-color="success"
                    buffer-opacity="0.55"
                  />
                  <VProgressLinear
                    v-else-if="getPercentage() > 0"
                    :model-value="getPercentage()"
                    bg-color="success"
                    color="success"
                  />
                </div>
              </div>
            </VCard>
          </div>
        </div>
      </template>
    </VHover>
  </div>
</template>
<style lang="scss" scoped>
.subscribe-card-hover-area {
  inline-size: 100%;
}

/**
 * 订阅卡片外壳：选中态虚线框复用同一圆角，避免 outline 在圆角卡片外形成直角。
 */
.subscribe-card-shell {
  border-radius: var(--app-surface-radius);
}

.subscribe-card {
  background-color: #17181c;
  border: var(--app-card-light-border);
  border-radius: var(--app-surface-radius) !important;
  box-shadow: var(--app-card-rest-shadow) !important;
}

/* 桌面端背景图待图片就绪后平滑淡入，避免加载阶段闪烁骨架块。 */
.subscribe-card-desktop-image {
  opacity: 0;
  transition: opacity 0.28s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.subscribe-card--image-loaded .subscribe-card-desktop-image {
  opacity: 1;
}

.subscribe-card-desktop-menu-wrap {
  inset-block-start: 8px !important;
  inset-inline-end: 8px !important;
}

.subscribe-card-desktop-menu {
  border-radius: 6px !important;
  block-size: 26px !important;
  inline-size: 26px !important;
  min-inline-size: 26px !important;
  padding: 0 !important;
}

.subscribe-card-desktop-menu:hover {
  background: rgba(255, 255, 255, 0.14);
}

.subscribe-card-desktop-head {
  padding: 14px 40px 8px 16px !important;
}

.subscribe-card-poster {
  border-radius: 7px;
  inline-size: 42px;
}

.subscribe-card-year {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  font-weight: 500;
  line-height: 1.3;
  opacity: 0.86;
}

.subscribe-card-desktop-title {
  font-size: 15px;
  font-weight: 600;
  line-height: 1.35;
}

.subscribe-card-desktop-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: nowrap;
  gap: 8px;
  min-inline-size: 0;
  padding: 6px 12px 11px !important;
}

.subscribe-card-foot-left {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  gap: 7px;
  min-inline-size: 0;
  overflow: hidden;
}

.subscribe-card-foot-summary {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  gap: 7px;
  min-block-size: 19px;
  min-inline-size: 0;
  overflow: hidden;
}

.subscribe-card-stat {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 3px;
}

.subscribe-card-inline-icon {
  block-size: 22px !important;
  inline-size: 22px !important;
  min-inline-size: 22px !important;
  padding: 0 !important;
  margin-inline-end: 2px;
}

.subscribe-card-metric {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  line-height: 1.25;
  white-space: nowrap;
}

.subscribe-card-corner-meta {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 3px;
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  line-height: 1.25;
  margin-inline-start: auto;
  padding: 0 !important;
  white-space: nowrap;
}

.subscribe-card-mobile-media {
  position: relative;
  overflow: hidden;
  aspect-ratio: 16 / 9;
  flex-shrink: 0;
  inline-size: 100%;
  background-color: #17181c;
}

.subscribe-card-mobile-media .v-img {
  block-size: 100%;
  transition:
    filter 0.22s ease,
    opacity 0.28s cubic-bezier(0.2, 0.8, 0.2, 1);
}

/* 移动端封面与压暗遮罩同步在图片加载完成后淡入，避免无图前先露光影层。 */
.subscribe-card-mobile-image,
.subscribe-card-mobile-image-scrim {
  opacity: 0;
  transition: opacity 0.28s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.subscribe-card--image-loaded .subscribe-card-mobile-image,
.subscribe-card--image-loaded .subscribe-card-mobile-image-scrim {
  opacity: 1;
}

.subscribe-card-mobile-image-scrim {
  position: absolute;
  z-index: 1;
  inset: 0;
  pointer-events: none;
}

.subscribe-card-mobile-image-meta {
  position: absolute;
  z-index: 2;
  display: flex;
  min-inline-size: 0;
  align-items: center;
  gap: 0.375rem;
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
  font-weight: 500;
  inset-block-start: 6px;
  inset-inline: 6px;
  pointer-events: none;
}

.subscribe-card-mobile-image-meta__item {
  display: inline-flex;
  min-inline-size: 0;
  align-items: center;
  gap: 3px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 6px;
  background: rgba(13, 14, 17, 0.74);
  color: rgba(255, 255, 255, 0.94);
  line-height: 1.2;
  padding-block: 2px;
  padding-inline: 5px;
}

.subscribe-card-mobile-image-meta__updated {
  flex-shrink: 0;
  margin-inline-start: auto;
  color: rgba(255, 255, 255, 0.9);
}

.subscribe-card-mobile-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  padding: 5px 8px 6px;
  background-color: rgb(var(--v-theme-surface));
  color: rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity));
}

.subscribe-card-mobile-title {
  position: absolute;
  z-index: 2;
  color: white;
  font-size: 13.5px;
  font-weight: 600;
  inset-block-end: 0;
  inset-inline: 0;
  line-height: 1.3;
  padding: 12px 8px 6px;
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.92);
}

.subscribe-card-mobile-title-text {
  display: -webkit-box;
  max-block-size: 2.65em;
  overflow: hidden;
  overflow-wrap: anywhere;
  word-break: normal;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.subscribe-card-mobile-season {
  margin-inline-start: 4px;
  color: rgba(255, 255, 255, 0.76);
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  font-weight: 500;
  white-space: nowrap;
}

.subscribe-card-mobile-footer {
  display: flex;
  flex-direction: column;
  margin-block-start: auto;
}

.subscribe-card-mobile-meta {
  display: flex;
  min-inline-size: 0;
  min-block-size: 24px;
  align-items: center;
  gap: 4px;
}

.subscribe-card-mobile-state {
  display: inline-flex;
  min-inline-size: 0;
  align-items: center;
  flex: 0 1 auto;
  gap: 3px;
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  line-height: 1.25;
  white-space: nowrap;
}

.subscribe-card-mobile-state span {
  overflow: hidden;
  text-overflow: ellipsis;
}

.subscribe-card-mobile-progress-text {
  flex-shrink: 0;
}

.subscribe-card-mobile-menu {
  border-radius: 6px !important;
  block-size: 24px !important;
  min-block-size: 24px !important;
  inline-size: 24px !important;
  min-inline-size: 24px !important;
  flex: 0 0 24px;
  margin-inline-start: auto;
  padding: 0 !important;
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
}

.subscribe-card-mobile-progress {
  display: flex;
  flex-shrink: 0;
  block-size: 3px;
  inline-size: 100%;
}

.subscribe-card-mobile-progress .v-progress-linear {
  flex: 1 1 auto;
}

.subscribe-card-shell--selected::after {
  position: absolute;
  z-index: 5;
  border: 2px solid rgb(var(--v-theme-primary));
  border-radius: inherit;
  content: '';
  inset: 0;
  pointer-events: none;
}

.subscribe-card-background {
  background-image: linear-gradient(180deg, rgba(13, 14, 17, 48%) 0%, rgba(13, 14, 17, 94%) 100%);
}

/**
 * 暂停：降低不透明度表达"已停止活动"
 */
.subscribe-card-paused {
  opacity: 0.65;
  transition: opacity 0.2s ease;
}

.subscribe-card--deleting {
  opacity: 0.55;
  pointer-events: none;
  transition: opacity 0.15s ease;
}

/**
 * 待定：内发光挂在实际 VCard 上，跟随卡片圆角并被 overflow-hidden 裁剪。
 */
.subscribe-card-pending-tint {
  position: relative;
}

.subscribe-card-pending-tint::after {
  position: absolute;
  z-index: 3;
  border-radius: inherit;
  box-shadow: inset 0 0 48px rgba(var(--v-theme-info), 0.28);
  content: '';
  inset: 0;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.28s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.subscribe-card-pending-tint.subscribe-card--image-loaded::after {
  opacity: 1;
}

/**
 * 洗版标识：桌面端左上角使用 24x24 圆形徽标。
 * 分集：深色半透底 + 模糊
 * 全集：磨砂玻璃半透白底 + 大模糊
 */
.best-version-badge {
  position: absolute;
  z-index: 4;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid rgba(255, 255, 255, 14%);
  border-radius: 6px;
  background: rgba(22, 23, 29, 86%);
  block-size: 22px;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 50%);
  inline-size: 22px;
  inset-block-start: 8px;
  inset-inline-start: 8px;
}

.best-version-badge-full {
  border-color: rgba(255, 255, 255, 24%);
  background: rgba(36, 39, 49, 92%);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 35%);
}

// 移动端多版本标识：微圆角小胶囊，内联在标题旁
.subscribe-card-mobile-versions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  margin-inline-start: 4px;
  border: 1px solid rgba(255, 255, 255, 16%);
  border-radius: 6px;
  background: rgba(13, 14, 17, 82%);
  block-size: 18px;
  color: white;
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  line-height: 1;
  padding-inline: 5px;
  vertical-align: middle;
}

.subscribe-card-owner {
  display: inline-flex;
  flex: 0 1 auto;
  align-items: center;
  gap: 3px;
  border: 1px solid rgba(255, 255, 255, 14%);
  border-radius: 5px;
  background: rgba(13, 14, 17, 74%);
  block-size: 19px;
  color: rgba(255, 255, 255, 90%);
  font-size: 11px;
  font-weight: 500;
  line-height: 1;
  max-inline-size: 88px;
  min-inline-size: 0;
  overflow: hidden;
  padding-inline: 6px;
}

.subscribe-card-owner__name {
  min-inline-size: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.subscribe-card-mobile-owner {
  display: inline-flex;
  overflow: hidden;
  flex: 0 1 auto;
  align-items: center;
  border-radius: 6px;
  background: rgba(var(--v-theme-on-surface), 0.045);
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  font-size: 11px;
  font-weight: 500;
  gap: 2px;
  line-height: 1;
  max-inline-size: 4.4rem;
  min-inline-size: 0;
  padding-block: 3px;
  padding-inline: 5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.subscribe-card-mobile-owner .v-icon {
  flex-shrink: 0;
}

.subscribe-card-mobile-owner__name {
  overflow: hidden;
  min-inline-size: 0;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media (width <= 599.98px) {
  .subscribe-card {
    border: 1px solid var(--mp-border-card);
    border-radius: var(--app-surface-radius) !important;
    background-color: rgb(var(--v-theme-surface));
    min-block-size: 0 !important;
  }

  .subscribe-card-background.subscribe-card-mobile-image-scrim {
    background-image:
      linear-gradient(180deg, rgba(13, 14, 17, 0.32) 0%, rgba(13, 14, 17, 0) 44%),
      linear-gradient(0deg, rgba(13, 14, 17, 0.76) 0%, rgba(13, 14, 17, 0) 72%);
  }

  .subscribe-card-paused {
    opacity: 1;
  }

  .subscribe-card-paused .subscribe-card-mobile-media .v-img {
    filter: saturate(0.65);
    opacity: 0.58;
  }

  .subscribe-card-pending-tint::after {
    box-shadow:
      inset 0 0 0 1px rgba(var(--v-theme-info), 0.28),
      inset 0 -4rem 5rem rgba(var(--v-theme-info), 0.08);
  }

  .subscribe-card-best-version-tint {
    position: relative;
  }

  .subscribe-card-best-version-tint::after {
    position: absolute;
    z-index: 3;
    border-radius: inherit;
    box-shadow:
      inset 0 0 0 1px rgba(var(--v-theme-success), 0.34),
      inset 0 -4rem 5rem rgba(var(--v-theme-success), 0.12);
    content: '';
    inset: 0;
    pointer-events: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .subscribe-card-desktop-image,
  .subscribe-card-mobile-media .v-img,
  .subscribe-card-mobile-image,
  .subscribe-card-mobile-image-scrim,
  .subscribe-card-pending-tint::after {
    transition: none;
  }
}
</style>
