<script lang="ts" setup>
import api, { getApiErrorMessage } from '@/api'
import type { Subscribe, SubscribeVersionRule } from '@/api/types'
import { useDisplay } from 'vuetify'
import { useI18n } from '@/composables/useChineseText'
import { useToast } from 'vue-toastification'
import { useConfirm } from '@/composables/useConfirm'
import { formatSeason } from '@/@core/utils/formatters'
import { formatDecisionSummary, resolveEffectiveStartEpisode, toBooleanFlag } from '@/utils/subscribeNormalize'

// i18n
const { t } = useI18n()

// 显示器宽度
const display = useDisplay()

// 提示框
const $toast = useToast()

// 确认框
const createConfirm = useConfirm()

// 输入参数
const props = defineProps({
  subscribe: Object as PropType<Subscribe>,
})

// 定义触发的自定义事件
const emit = defineEmits(['close', 'select', 'add', 'save'])

// 本地同步的订阅副本与版本副本：避免多次操作时反复拿陈旧静态 props.subscribe 全量覆写服务端
const currentSubscribe = ref<Subscribe | undefined>(undefined)
const versions = ref<SubscribeVersionRule[]>([])

watch(
  () => props.subscribe,
  value => {
    currentSubscribe.value = value ? (JSON.parse(JSON.stringify(value)) as Subscribe) : undefined
    versions.value = JSON.parse(JSON.stringify(value?.version_rules ?? [])) as SubscribeVersionRule[]
  },
  { immediate: true },
)

// 判断版本是否开启洗版
function isBestVersionRule(rule: SubscribeVersionRule): boolean {
  const value = rule.settings?.best_version ?? currentSubscribe.value?.best_version
  return toBooleanFlag(value)
}

// 判断版本是否开启全集洗版
function isBestVersionFullRule(rule: SubscribeVersionRule): boolean {
  if (!isBestVersionRule(rule)) return false
  const value = rule.settings?.best_version_full ?? currentSubscribe.value?.best_version_full
  return toBooleanFlag(value)
}

// 是否为电视剧洗版版本（按 episode_priority == 100 统计洗版完成集数）
function isTvBestVersionRule(rule: SubscribeVersionRule): boolean {
  return currentSubscribe.value?.type === '电视剧' && isBestVersionRule(rule)
}

// 版本运行事实
function versionProgress(rule: SubscribeVersionRule) {
  return currentSubscribe.value?.version_progress?.[rule.id]
}

function isCompleted(rule: SubscribeVersionRule) {
  return versionProgress(rule)?.completed === true
}

// 单版本同剧集组跟随父范围，其余版本保留各自已解析的范围。
function versionTotal(rule: SubscribeVersionRule) {
  const sub = currentSubscribe.value
  const manualTotal = rule.settings?.manual_total_episode ?? sub?.manual_total_episode
  if (manualTotal && rule.settings?.total_episode) return rule.settings.total_episode
  const episodeGroup =
    (rule.settings?.episode_group === undefined ? sub?.episode_group : rule.settings.episode_group) || null
  if (versions.value.length === 1 && episodeGroup === (sub?.episode_group || null))
    return sub?.total_episode || rule.settings?.total_episode || 0
  const progress = versionProgress(rule)
  if (progress && 'episode_group' in progress && (progress.episode_group || null) === episodeGroup)
    return progress.total_episode || rule.settings?.total_episode || sub?.total_episode || 0
  return rule.settings?.total_episode || sub?.total_episode || 0
}

// 缺集摘要没有保存原目标范围，不能与编辑后的总集数相减来推算完成数量。
function downloadedEpisodes(rule: SubscribeVersionRule) {
  const sub = currentSubscribe.value
  const total = versionTotal(rule)
  if (!total) return 0
  if (sub?.type !== '电视剧') {
    const lack = versionProgress(rule)?.lack_episode ?? 0
    return Math.min(Math.max(total - lack, 0), total)
  }
  const parentStart = resolveEffectiveStartEpisode(sub?.start_episode, 1)
  const start = resolveEffectiveStartEpisode(rule.settings?.start_episode, parentStart)
  const targetCount = Math.max(total - start + 1, 0)
  if (targetCount === 0) return Math.min(Math.max(start - 1, 0), total)
  const progress = versionProgress(rule)
  const downloaded = Array.isArray(progress?.note) ? progress.note : []
  const usesLibrary =
    sub?.type === '电视剧' &&
    versions.value.length === 1 &&
    !isBestVersionRule(rule) &&
    !toBooleanFlag(sub?.skip_library_check)
  const known = usesLibrary && Array.isArray(progress?.known_episodes) ? progress.known_episodes : []
  const completed = new Set(
    [...downloaded, ...known]
      .map(Number)
      .filter(episode => Number.isInteger(episode) && episode >= start && episode <= total),
  ).size
  // 与后端 _compute_version_completed_episode 口径一致：按目标区间缺口折算（兼容 start=0 包含 E00）。
  const missing = Math.max(targetCount - completed, 0)
  return Math.min(Math.max(total - missing, 0), total)
}

// 洗版版本真实洗版完成集数：仅统计 [start, total] 区间内 episode_priority == 100 的集数 + 起始集之前集数。
function bestVersionCompletedEpisodes(rule: SubscribeVersionRule) {
  const sub = currentSubscribe.value
  const total = versionTotal(rule)
  if (!total) return 0
  if (sub?.type !== '电视剧') {
    return isCompleted(rule) ? total : 0
  }
  const parentStart = resolveEffectiveStartEpisode(sub?.start_episode, 1)
  const start = resolveEffectiveStartEpisode(rule.settings?.start_episode, parentStart)
  const targetCount = Math.max(total - start + 1, 0)
  if (targetCount === 0) return Math.min(Math.max(start - 1, 0), total)
  const progress = versionProgress(rule)
  const priorityMap = progress?.episode_priority ?? {}
  const washed = new Set(
    Object.entries(priorityMap)
      .filter(([, priority]) => Number(priority) === 100)
      .map(([ep]) => Number(ep))
      .filter(episode => Number.isInteger(episode) && episode >= start && episode <= total),
  ).size
  const missing = Math.max(targetCount - washed, 0)
  return Math.min(Math.max(total - missing, 0), total)
}

// 第 2 行进度文案:普通版本显示「已下载 X · 共 Y 集」，洗版版本显示「已洗版 N · 已下载 X · 共 Y 集」
function progressText(rule: SubscribeVersionRule) {
  const total = versionTotal(rule)
  if (!total) return ''
  const downloaded = downloadedEpisodes(rule)
  if (isTvBestVersionRule(rule)) {
    return t('subscribe.bestVersionEpisodeProgressTooltip', {
      completed: bestVersionCompletedEpisodes(rule),
      downloaded,
      total,
    })
  }
  return t('subscribe.subscribeProgressTooltip', { downloaded, total })
}

function decisionText(rule: SubscribeVersionRule) {
  return formatDecisionSummary(versionProgress(rule)?.decision_summary)
}

// 目标范围变化后，旧完成状态不能把新增缺口直接显示成满格；洗版版本按真实洗版完成集数计算主进度。
function progressPercent(rule: SubscribeVersionRule) {
  if (currentSubscribe.value?.type !== '电视剧' && isCompleted(rule)) return 100
  const total = versionTotal(rule)
  if (!total) return 0
  const value = isTvBestVersionRule(rule) ? bestVersionCompletedEpisodes(rule) : downloadedEpisodes(rule)
  return Math.round((value / total) * 100)
}

// 洗版版本的已下载 buffer 占比
function downloadedPercent(rule: SubscribeVersionRule) {
  const total = versionTotal(rule)
  if (!isTvBestVersionRule(rule) || !total) return 0
  return Math.round((downloadedEpisodes(rule) / total) * 100)
}

// 进度条配色:运行/完成 success,停用 secondary(同 SubscribeCard 状态色映射)
function progressColor(rule: SubscribeVersionRule) {
  return rule.enabled ? 'success' : 'secondary'
}

// 版本副标题:运行状态
function versionSubtitle(rule: SubscribeVersionRule) {
  if (isCompleted(rule)) return t('dialog.subscribeVersions.completed')
  if (!rule.enabled) return t('dialog.subscribeVersions.disabled')
  return ''
}

// 行首状态指示图标:运行中 mdi-rss / 已完成 mdi-check-circle / 已停用 mdi-pause-circle-outline
function versionIcon(rule: SubscribeVersionRule) {
  if (isCompleted(rule)) return { icon: 'mdi-check-circle', color: 'success' }
  if (!rule.enabled) return { icon: 'mdi-pause-circle-outline', color: 'secondary' }
  return { icon: 'mdi-rss', color: 'success' }
}

// 底条汇总:已完成 X / Y(语义同 SubscribeCard completedVersionCount/versionCount)
const completedVersionCount = computed(
  () => versions.value.filter(rule => versionProgress(rule)?.completed === true).length,
)
const summaryText = computed(() =>
  t('dialog.subscribeVersions.summary', { completed: completedVersionCount.value, total: versions.value.length }),
)

// 移动端(sm 以下)启停/删除按钮保持默认命中区,桌面端收紧为 small
const actionBtnSize = computed(() => (display.smAndUp.value ? ('small' as const) : undefined))

// 订阅显示名
const displayName = computed(() => {
  const name = currentSubscribe.value?.name ?? ''
  const season = currentSubscribe.value?.season
  if (season === null || season === undefined) return name
  return `${name} ${formatSeason(season.toString())}`
})

// 持久化版本数组（启停/删除共用）；仅提交 id/version_rules/version_mode 并同步本地副本，杜绝静态快照覆写服务端其他字段
const saving = ref(false)
const deleting = ref(false)
const isBusy = computed(() => saving.value || deleting.value)

async function persistVersions(next: SubscribeVersionRule[]) {
  if (!currentSubscribe.value || saving.value) return
  if (versions.value.length > 0 && next.length === 0) {
    $toast.error(t('dialog.subscribeEdit.versionLastCannotDelete'))
    return
  }
  saving.value = true
  try {
    const versionMode: 'all' | 'any' = next.length ? 'all' : 'any'
    const clonedNext = JSON.parse(JSON.stringify(next)) as SubscribeVersionRule[]
    const payload = {
      id: currentSubscribe.value.id,
      version_rules: clonedNext,
      version_mode: versionMode,
    }
    const result: { success?: boolean; message?: unknown; data?: unknown } = await api.put('subscribe/', payload)
    if (result.success) {
      versions.value = clonedNext
      const patched = result.data && typeof result.data === 'object' ? (result.data as Partial<Subscribe>) : {}
      currentSubscribe.value = {
        ...currentSubscribe.value,
        ...patched,
        version_rules: JSON.parse(JSON.stringify(clonedNext)) as SubscribeVersionRule[],
        version_mode: versionMode,
      }
      emit('save', currentSubscribe.value)
    } else {
      $toast.error(typeof result.message === 'string' && result.message ? result.message : t('subscribe.requestFailed'))
    }
  } catch (error) {
    $toast.error(getApiErrorMessage(error) || t('subscribe.requestFailed'))
    console.log(error)
  } finally {
    saving.value = false
  }
}

// 启用/停用版本
async function toggleVersion(rule: SubscribeVersionRule) {
  if (isBusy.value) return
  const next = versions.value.map(item => (item.id === rule.id ? { ...item, enabled: !rule.enabled } : item))
  await persistVersions(next)
}

// 删除版本：加并发锁与确认后二次剩余数量守卫，防止并发删除清空最后一个版本
async function deleteVersion(rule: SubscribeVersionRule) {
  if (isBusy.value) return
  if (versions.value.length <= 1) {
    $toast.error(t('dialog.subscribeEdit.versionLastCannotDelete'))
    return
  }
  deleting.value = true
  try {
    const confirmed = await createConfirm({
      title: t('common.confirm'),
      content: t('dialog.subscribeVersions.deleteConfirm', { name: rule.name }),
    })
    if (!confirmed) return
    const nextVersions = versions.value.filter(item => item.id !== rule.id)
    if (versions.value.length <= 1 || nextVersions.length < 1) {
      $toast.error(t('dialog.subscribeEdit.versionLastCannotDelete'))
      return
    }
    if (nextVersions.length === versions.value.length) return
    await persistVersions(nextVersions)
  } finally {
    deleting.value = false
  }
}

// 选择版本进入编辑
function selectVersion(rule: SubscribeVersionRule) {
  // saving/deleting 期间行样式只挡指针事件,键盘 Enter 仍会触发行点击,这里拦截
  if (isBusy.value) return
  emit('select', rule.id)
}

// 新增版本
function addVersion() {
  if (isBusy.value) return
  emit('add')
}
</script>

<template>
  <VDialog scrollable max-width="28rem" :fullscreen="!display.smAndUp.value">
    <VCard>
      <VProgressLinear v-if="saving" indeterminate color="primary" absolute />
      <VCardItem class="py-2">
        <VDialogCloseBtn @click="emit('close')" />
        <template #prepend>
          <VIcon icon="mdi-layers-triple-outline" class="me-2" />
        </template>
        <VCardTitle>{{ t('dialog.subscribeVersions.title') }}</VCardTitle>
        <VCardSubtitle class="text-truncate">{{ displayName }}</VCardSubtitle>
      </VCardItem>
      <VDivider />
      <VCardText>
        <LoadingBanner v-if="!currentSubscribe" />
        <div v-else-if="versions.length === 0" class="subscribe-versions-empty">
          <VIcon class="subscribe-versions-empty__icon" icon="mdi-layers-off-outline" size="30" />
          <div class="subscribe-versions-empty__headline">{{ t('dialog.subscribeVersions.noVersions') }}</div>
          <div class="subscribe-versions-empty__description">{{ t('dialog.subscribeVersions.noVersionsHint') }}</div>
          <VBtn color="primary" variant="flat" prepend-icon="mdi-plus" class="px-5 mt-4" @click="addVersion">
            {{ t('dialog.subscribeVersions.addVersion') }}
          </VBtn>
        </div>
        <VList v-else class="py-0 d-flex flex-column ga-2">
          <VListItem
            v-for="rule in versions"
            :key="rule.id"
            class="subscribe-version-item"
            :class="{ 'subscribe-version-item--saving': isBusy }"
            rounded="lg"
            @click="selectVersion(rule)"
          >
            <template #prepend>
              <VIcon
                :icon="versionIcon(rule).icon"
                :color="versionIcon(rule).color"
                :data-version-state-icon="versionIcon(rule).icon"
              />
            </template>
            <div class="subscribe-version-main">
              <VTooltip activator="parent" location="top">{{ t('dialog.subscribeVersions.editVersionHint') }}</VTooltip>
              <VListItemTitle class="subscribe-version-title">
                <span class="subscribe-version-name">{{ rule.name }}</span>
                <VChip
                  v-if="isBestVersionRule(rule)"
                  size="x-small"
                  variant="tonal"
                  color="primary"
                  prepend-icon="mdi-shimmer"
                  class="ms-2 flex-shrink-0"
                >
                  {{
                    isBestVersionFullRule(rule)
                      ? t('dialog.subscribeVersions.bestVersionFull')
                      : t('dialog.subscribeVersions.bestVersion')
                  }}
                </VChip>
                <VChip
                  v-if="versionSubtitle(rule)"
                  size="x-small"
                  variant="tonal"
                  :color="isCompleted(rule) ? 'success' : 'secondary'"
                  class="ms-2 flex-shrink-0"
                >
                  {{ versionSubtitle(rule) }}
                </VChip>
              </VListItemTitle>
              <VListItemSubtitle class="subscribe-version-group">
                <VIcon icon="mdi-account-group-outline" size="14" />
                <span :class="{ 'subscribe-version-group--empty': !rule.release_group }">
                  {{ rule.release_group || t('dialog.subscribeVersions.releaseGroupEmpty') }}
                </span>
              </VListItemSubtitle>
              <VListItemSubtitle v-if="versionProgress(rule) && versionTotal(rule)" class="subscribe-version-progress">
                <span class="text-caption text-medium-emphasis">{{ progressText(rule) }}</span>
                <VProgressLinear
                  v-if="isTvBestVersionRule(rule) && downloadedPercent(rule) > 0"
                  :model-value="progressPercent(rule)"
                  :buffer-value="downloadedPercent(rule)"
                  :color="progressColor(rule)"
                  :buffer-color="progressColor(rule)"
                  bg-opacity="0.18"
                  buffer-opacity="0.45"
                  height="3"
                  rounded
                />
                <VProgressLinear
                  v-else
                  :model-value="progressPercent(rule)"
                  :color="progressColor(rule)"
                  bg-opacity="0.18"
                  height="3"
                  rounded
                />
              </VListItemSubtitle>
              <VListItemSubtitle v-if="decisionText(rule)" class="subscribe-version-decision">
                <VIcon icon="mdi-filter-check-outline" size="14" />
                <span>{{ decisionText(rule) }}</span>
              </VListItemSubtitle>
            </div>
            <template #append>
              <IconBtn
                :size="actionBtnSize"
                :color="rule.enabled ? 'success' : 'grey'"
                :disabled="isBusy"
                :aria-label="rule.enabled ? t('common.pause') : t('common.enable')"
                @click.stop="toggleVersion(rule)"
              >
                <VIcon :icon="rule.enabled ? 'mdi-pause-circle-outline' : 'mdi-play-circle-outline'" size="20" />
                <VTooltip activator="parent" location="top">
                  {{ rule.enabled ? t('common.pause') : t('common.enable') }}
                </VTooltip>
              </IconBtn>
              <IconBtn
                :size="actionBtnSize"
                :disabled="isBusy"
                :aria-label="t('dialog.subscribeEdit.deleteVersion')"
                class="subscribe-version-delete"
                @click.stop="deleteVersion(rule)"
              >
                <VIcon icon="mdi-delete-outline" size="20" />
                <VTooltip activator="parent" location="top">{{ t('dialog.subscribeEdit.deleteVersion') }}</VTooltip>
              </IconBtn>
              <span class="text-disabled ms-1">
                <VIcon icon="mdi-chevron-right" />
              </span>
            </template>
          </VListItem>
        </VList>
      </VCardText>
      <VDivider />
      <VCardActions class="app-dialog-actions">
        <span v-if="versions.length > 0" class="text-caption text-medium-emphasis">{{ summaryText }}</span>
        <VSpacer />
        <VBtn
          color="primary"
          variant="flat"
          prepend-icon="mdi-plus"
          class="px-5"
          :disabled="isBusy"
          @click="addVersion"
        >
          {{ t('dialog.subscribeVersions.addVersion') }}
        </VBtn>
      </VCardActions>
    </VCard>
  </VDialog>
</template>

<style lang="scss" scoped>
.subscribe-version-item {
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));

  &:hover {
    background-color: rgba(var(--v-theme-on-surface), 0.04);
  }

  &:focus-visible {
    outline: 2px solid rgb(var(--v-theme-primary));
    outline-offset: -2px;
  }
}

// 保存中整行降透明度并禁用交互,配合顶部 indeterminate 进度条
.subscribe-version-item--saving {
  opacity: 0.6;
  pointer-events: none;
}

// 第 2 行承载进度文案与进度条,解除 VListItemSubtitle 默认单行截断
.subscribe-version-progress {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  overflow: visible;
  text-overflow: clip;
  white-space: normal;
}

// 字幕组行与决策行共用紧凑排版
.subscribe-version-group,
.subscribe-version-decision {
  display: flex;
  align-items: center;
  gap: 0.25rem;
  margin-block-start: 0.25rem;
  overflow: hidden;
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  font-size: 0.75rem;

  span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}

// 未设字幕组的版本可匹配任意资源，用警告色提示这一风险
.subscribe-version-group--empty {
  color: rgb(var(--v-theme-warning));
}

// 独立包裹主体信息区，隔离编辑提示与右侧 #append 操作按钮的 Tooltip
.subscribe-version-main {
  inline-size: 100%;
  min-inline-size: 0;
}

// 版本名占满剩余宽度并截断，状态徽章固定不被挤压
.subscribe-version-title {
  display: flex;
  align-items: center;
}

.subscribe-version-name {
  flex: 1 1 auto;
  font-weight: 500;
  min-inline-size: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

// 删除按钮默认保持中性，悬停时才强调错误色，与启停按钮视觉重量一致
.subscribe-version-delete:hover {
  color: rgb(var(--v-theme-error));
}

.subscribe-versions-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-block-size: 11rem;
  padding-block: 2rem;
  text-align: center;
}

.subscribe-versions-empty__icon {
  color: rgba(var(--v-theme-on-surface), 0.32);
  margin-block-end: 0.75rem;
}

.subscribe-versions-empty__headline {
  color: rgba(var(--v-theme-on-surface), 0.9);
  font-size: 1.05rem;
  font-weight: 600;
}

.subscribe-versions-empty__description {
  color: rgba(var(--v-theme-on-surface), 0.6);
  font-size: 0.875rem;
  line-height: 1.65;
}
</style>
