<script setup lang="ts">
import { copyToClipboard } from '@/@core/utils/navigator'
import api from '@/api'
import type {
  SubscribeDownloadFileInfo,
  SubscribeEpisodeInfo,
  SubscribeLibraryFileInfo,
  SubscrbieInfo,
} from '@/api/types'
import { useGlobalSettingsStore } from '@/stores'
import { getDisplayImageUrl } from '@/utils/imageUtils'
import { useDisplay } from 'vuetify'
import { useI18n } from '@/composables/useChineseText'
import { useToast } from 'vue-toastification'
import { resolveEffectiveStartEpisode, toBooleanFlag } from '@/utils/subscribeNormalize'

type SubscribeFileTab = 'download' | 'library'
type EpisodeStatus = 'library' | 'download' | 'missing'

interface SubscribeEpisodeGroup {
  episodeNumber: number
  episodeLabel: string
  title: string
  description?: string
  backdrop?: string
  download: SubscribeDownloadFileInfo[]
  library: SubscribeLibraryFileInfo[]
  status: EpisodeStatus
  inRange: boolean
}

interface FileStatItem {
  key: string
  label: string
  value: number
  total: number
  icon: string
  color: 'primary' | 'info' | 'success' | 'warning'
}

// i18n
const { t } = useI18n()

// 显示器宽度
const display = useDisplay()

// 全局设置
const globalSettingsStore = useGlobalSettingsStore()
const globalSettings = globalSettingsStore.globalSettings

// 提示框
const $toast = useToast()

// 输入参数
const props = defineProps({
  subid: Number,
})

// 定义触发的自定义事件
const emit = defineEmits(['close'])

// 当前文件类型页签
const activeTab = ref<SubscribeFileTab>('download')

// 当前选中的集数
const selectedEpisodeNumber = ref<number>()

// 订阅文件信息
const subScribeInfo = ref<SubscrbieInfo>()

// 是否加载中
const loading = ref(false)

const loadError = ref(false)

/**
 * 调用 API 查询订阅文件信息。
 */
async function loadSubscribeFilesInfo() {
  try {
    loading.value = true
    loadError.value = false
    subScribeInfo.value = await api.get(`subscribe/files/${props.subid}`)
  } catch (e) {
    console.log(e)
    loadError.value = true
  } finally {
    loading.value = false
  }
}

/**
 * 将图片地址转换为当前全局缓存设置下可展示的地址。
 */
function resolveImageUrl(url?: string) {
  return getDisplayImageUrl(url || '', globalSettings.GLOBAL_IMAGE_CACHE)
}

/**
 * 将 TMDB 缩略背景图切换为原始尺寸后生成可展示地址。
 */
function resolveHeroImageUrl(url?: string) {
  const originalUrl = (url || '').replace(/\/t\/p\/w\d+\//i, '/t/p/original/')
  return resolveImageUrl(originalUrl)
}

/**
 * 根据订阅媒体类型生成集数展示文案。
 */
function formatEpisodeLabel(episodeNumber: number) {
  if (subScribeInfo.value?.subscribe?.type === '电影') return t('dialog.subscribeFiles.movieEpisode')
  return `E${String(episodeNumber).padStart(2, '0')}`
}

/**
 * 根据单集文件命中情况及 skip_library_check 设置判断当前集状态。
 */
function resolveEpisodeStatus(
  download: SubscribeDownloadFileInfo[],
  library: SubscribeLibraryFileInfo[],
  skipLibraryCheck: boolean,
): EpisodeStatus {
  if (skipLibraryCheck) {
    return download.length ? 'download' : 'missing'
  }
  if (library.length) return 'library'
  if (download.length) return 'download'
  return 'missing'
}

/**
 * 入库条目的驱动器标签：服务器名或 local。
 */
function resolveLibraryStorageLabel(file: SubscribeLibraryFileInfo) {
  if (file.server) return file.server
  return file.storage || 'local'
}

/**
 * 判断路径是否为可打开的详情链接。
 */
function isDetailUrl(path?: string) {
  return !!path && /^https?:\/\//i.test(path)
}

/**
 * 入库条目路径展示文案。
 */
function resolveLibraryPathText(file: SubscribeLibraryFileInfo) {
  if (file.file_path) return file.file_path
  return t('dialog.subscribeFiles.noPath')
}

/**
 * 文件列表项稳定 key（媒体服务器条目可能无路径）。
 */
function resolveFileKey(
  tab: SubscribeFileTab,
  file: SubscribeDownloadFileInfo | SubscribeLibraryFileInfo,
  index: number,
  episodeNumber?: number,
) {
  const prefix = episodeNumber == null ? tab : `${episodeNumber}-${tab}`
  if (tab === 'library') {
    const libraryFile = file as SubscribeLibraryFileInfo
    return `${prefix}-${libraryFile.file_path || libraryFile.itemid || libraryFile.server || libraryFile.server_type || index}`
  }
  return `${prefix}-${(file as SubscribeDownloadFileInfo).file_path || index}`
}

/**
 * 返回集状态对应的本地化展示文案。
 */
function getEpisodeStatusText(status: EpisodeStatus) {
  const statusMap: Record<EpisodeStatus, string> = {
    library: t('dialog.subscribeFiles.statusInLibrary'),
    download: t('dialog.subscribeFiles.statusDownloaded'),
    missing: t('dialog.subscribeFiles.statusMissing'),
  }

  return statusMap[status]
}

/**
 * 返回集状态对应的 Vuetify 主题色。
 */
function getEpisodeStatusColor(status: EpisodeStatus) {
  const colorMap: Record<EpisodeStatus, 'success' | 'info' | 'warning'> = {
    library: 'success',
    download: 'info',
    missing: 'warning',
  }

  return colorMap[status]
}

/**
 * 返回集状态对应的图标。
 */
function getEpisodeStatusIcon(status: EpisodeStatus) {
  const iconMap: Record<EpisodeStatus, string> = {
    library: 'mdi-check-circle-outline',
    download: 'mdi-download-circle-outline',
    missing: 'mdi-clock-outline',
  }

  return iconMap[status]
}

/**
 * 返回订阅状态对应的本地化展示文案。
 */
function getSubscribeStateText(state?: string) {
  const stateMap: Record<string, string> = {
    R: t('dialog.subscribeFiles.subscribeRunning'),
    P: t('dialog.subscribeFiles.subscribePending'),
    S: t('dialog.subscribeFiles.subscribePaused'),
    N: t('dialog.subscribeFiles.subscribeNew'),
  }

  return stateMap[state || ''] || t('common.unknown')
}

/**
 * 返回订阅状态对应的 Vuetify 主题色。
 */
function getSubscribeStateColor(state?: string) {
  if (state === 'R') return 'success'
  if (state === 'S') return 'warning'
  if (state === 'P') return 'info'
  return 'primary'
}

/**
 * 计算数值在总量中的百分比，保证进度条不会溢出。
 */
function calcPercent(value: number, total: number) {
  if (!total) return 0
  return Math.min(Math.max((value / total) * 100, 0), 100)
}

/**
 * 从种子标题或文件路径中提取分辨率标签。
 * 媒体服务器详情 URL 不参与解析。
 */
function resolveResolutionLabel(file?: SubscribeDownloadFileInfo | SubscribeLibraryFileInfo) {
  if (!file) return undefined

  const path = file.file_path || ''
  if (isDetailUrl(path)) {
    if ('torrent_title' in file) {
      const matched = ((file as SubscribeDownloadFileInfo).torrent_title || '').match(/(?:2160|1080|720|480)p|4k|8k/i)
      return matched?.[0]?.toUpperCase()
    }
    return undefined
  }

  const text = 'torrent_title' in file ? `${(file as SubscribeDownloadFileInfo).torrent_title || ''} ${path}` : path
  const matched = text.match(/(?:2160|1080|720|480)p|4k|8k/i)
  return matched?.[0]?.toUpperCase()
}

/**
 * 复制文件路径到剪贴板并提示结果。
 */
async function copyPath(path?: string) {
  if (!path) return

  try {
    const success = await copyToClipboard(path)
    if (success) $toast.success(t('dialog.subscribeFiles.copySuccess'))
    else $toast.error(t('dialog.subscribeFiles.copyFailed'))
  } catch (e) {
    console.log(e)
    $toast.error(t('dialog.subscribeFiles.copyFailed'))
  }
}

/**
 * 切换当前选中的集数。
 */
function selectEpisode(episodeNumber: number) {
  selectedEpisodeNumber.value = episodeNumber
}

// 订阅信息
const subscribe = computed(() => subScribeInfo.value?.subscribe)

const isSkipLibraryCheck = computed(() => toBooleanFlag(subscribe.value?.skip_library_check))

// 有效订阅区间（电视剧）：结合 start_episode / total_episode 计算 [start, end]
const effectiveEpisodeRange = computed<{ start: number; end: number } | null>(() => {
  if (subscribe.value?.type === '电影') return null
  const subscribeTotal = subscribe.value?.total_episode ?? 0
  if (subscribeTotal <= 0) return null
  const start = resolveEffectiveStartEpisode(subscribe.value?.start_episode, 1)
  // 常规区间为 [start, total]；若 start > total（累计集号配置），则目标区间为 [start, start + total - 1]
  const end = subscribeTotal >= start ? subscribeTotal : start + subscribeTotal - 1
  return { start, end }
})

const hasCustomEpisodeRange = computed(() => {
  const range = effectiveEpisodeRange.value
  return Boolean(range && range.start !== 1)
})

function isEpisodeInRange(episodeNumber: number): boolean {
  const range = effectiveEpisodeRange.value
  if (!range) return true
  return episodeNumber >= range.start && episodeNumber <= range.end
}

// 所有集的展示数据
const episodeGroups = computed<SubscribeEpisodeGroup[]>(() => {
  const episodes = subScribeInfo.value?.episodes ?? {}
  const skipLibrary = isSkipLibraryCheck.value

  return Object.keys(episodes)
    .map(key => Number(key))
    .sort((left, right) => left - right)
    .map(episodeNumber => {
      const item = episodes[episodeNumber] as SubscribeEpisodeInfo | undefined
      const download = item?.download ?? []
      const library = item?.library ?? []

      return {
        episodeNumber,
        episodeLabel: formatEpisodeLabel(episodeNumber),
        title: item?.title || formatEpisodeLabel(episodeNumber),
        description: item?.description,
        backdrop: item?.backdrop,
        download,
        library,
        status: resolveEpisodeStatus(download, library, skipLibrary),
        inRange: isEpisodeInRange(episodeNumber),
      }
    })
})

// 处于有效订阅区间内的集，用于统计下载、入库与缺失数，避免非订阅区间拉高缺集数
const effectiveEpisodeGroups = computed(() => episodeGroups.value.filter(item => item.inRange))

// 有效订阅总集数
const totalCount = computed(() => {
  if (subscribe.value?.type === '电影') return Math.max(episodeGroups.value.length, 1)
  const range = effectiveEpisodeRange.value
  if (range) return range.end - range.start + 1
  return episodeGroups.value.length
})

// 有效区间内已下载集数
const downloadedCount = computed(() => effectiveEpisodeGroups.value.filter(item => item.download.length).length)

// 有效区间内已入库集数
const libraryCount = computed(() => effectiveEpisodeGroups.value.filter(item => item.library.length).length)

// 有效区间内缺失集数：开启不检测媒体库时按未下载统计，否则按未入库统计
const missingCount = computed(() => {
  const satisfiedCount = isSkipLibraryCheck.value ? downloadedCount.value : libraryCount.value
  return Math.max(totalCount.value - satisfiedCount, 0)
})

// 顶部统计卡片
const statItems = computed<FileStatItem[]>(() => [
  {
    key: 'download',
    label: t('dialog.subscribeFiles.downloadedCount'),
    value: downloadedCount.value,
    total: totalCount.value,
    icon: 'mdi-cloud-download-outline',
    color: 'info',
  },
  {
    key: 'library',
    label: t('dialog.subscribeFiles.libraryCount'),
    value: libraryCount.value,
    total: totalCount.value,
    icon: 'mdi-server-network',
    color: 'success',
  },
])

// 当前选中集
const selectedEpisode = computed(() => {
  return episodeGroups.value.find(item => item.episodeNumber === selectedEpisodeNumber.value) ?? episodeGroups.value[0]
})

// 当前选中集的当前页签文件列表
const selectedFiles = computed(() => {
  if (!selectedEpisode.value) return []
  return activeTab.value === 'download' ? selectedEpisode.value.download : selectedEpisode.value.library
})

// 顶部主背景图
const heroBackdropUrl = computed(() => {
  return resolveHeroImageUrl(selectedEpisode.value?.backdrop || subscribe.value?.backdrop || subscribe.value?.poster)
})

// 顶部海报图
const posterUrl = computed(() => resolveImageUrl(subscribe.value?.poster))

// 顶部背景图内联变量
const heroStyle = computed(() => ({
  '--subscribe-files-backdrop': heroBackdropUrl.value ? `url("${heroBackdropUrl.value}")` : 'none',
}))

// 当前页签标题
const activeSectionTitle = computed(() => {
  return activeTab.value === 'download' ? t('dialog.subscribeFiles.downloadTab') : t('dialog.subscribeFiles.libraryTab')
})

// 移动端逐集文件列表
const mobileEpisodeGroups = computed(() => {
  return episodeGroups.value.map(item => ({
    ...item,
    activeFiles: activeTab.value === 'download' ? item.download : item.library,
  }))
})

watch(
  episodeGroups,
  episodes => {
    if (!episodes.length) {
      selectedEpisodeNumber.value = undefined
      return
    }

    if (!episodes.some(item => item.episodeNumber === selectedEpisodeNumber.value)) {
      selectedEpisodeNumber.value = episodes[0].episodeNumber
    }
  },
  { immediate: true },
)

onBeforeMount(() => {
  loadSubscribeFilesInfo()
})
</script>

<template>
  <VDialog
    scrollable
    max-width="74rem"
    :height="display.mdAndUp.value ? '90vh' : undefined"
    :fullscreen="!display.mdAndUp.value"
  >
    <VCard class="subscribe-files-dialog no-blur">
      <VDialogCloseBtn @click="emit('close')" />

      <LoadingBanner v-if="loading" />

      <div v-else class="subscribe-files-dialog__body">
        <div v-if="loadError" class="subscribe-files-empty subscribe-files-empty--standalone">
          <VIcon icon="mdi-folder-alert-outline" size="40" />
          <div>{{ t('error.serverError') }}</div>
          <VBtn color="primary" prepend-icon="mdi-refresh" @click="loadSubscribeFilesInfo">
            {{ t('common.retry') }}
          </VBtn>
        </div>

        <div v-else-if="subScribeInfo?.subscribe" class="subscribe-files-shell">
          <section class="subscribe-files-hero" :style="heroStyle">
            <div class="subscribe-files-hero__shade" />
            <div class="subscribe-files-hero__content">
              <div class="subscribe-files-poster-card">
                <VImg :src="posterUrl" cover class="subscribe-files-poster-card__image">
                  <template #placeholder>
                    <VSkeletonLoader class="w-100 h-100" />
                  </template>
                </VImg>
              </div>

              <div class="subscribe-files-hero__meta">
                <h2 class="subscribe-files-hero__title">{{ subscribe?.name }}</h2>
                <div class="subscribe-files-hero__chips">
                  <VChip v-if="subscribe?.season != null" color="primary" variant="tonal" size="small">
                    {{ t('dialog.subscribeFiles.season', { number: subscribe.season }) }}
                  </VChip>
                  <VChip v-if="subscribe?.year" variant="tonal" size="small">{{ subscribe.year }}</VChip>
                  <VChip
                    :color="getSubscribeStateColor(subscribe?.state)"
                    variant="tonal"
                    size="small"
                    prepend-icon="mdi-check-circle-outline"
                  >
                    {{ getSubscribeStateText(subscribe?.state) }}
                  </VChip>
                  <VChip
                    v-if="hasCustomEpisodeRange && effectiveEpisodeRange"
                    color="info"
                    variant="tonal"
                    size="small"
                  >
                    {{
                      t('dialog.subscribeFiles.effectiveRange', {
                        start: effectiveEpisodeRange.start,
                        end: effectiveEpisodeRange.end,
                      })
                    }}
                  </VChip>
                  <VChip v-if="isSkipLibraryCheck" color="warning" variant="tonal" size="small">
                    {{ t('dialog.subscribeEdit.skipLibraryCheck') }}
                  </VChip>
                </div>
                <div
                  v-if="isSkipLibraryCheck"
                  class="mp-inline-note mp-inline-note--warning subscribe-files-skip-note mt-2"
                  data-testid="skip-library-check-hint"
                >
                  <VIcon icon="mdi-alert-outline" size="16" />
                  <span>{{ t('dialog.subscribeFiles.skipLibraryCheckHint') }}</span>
                </div>
                <p class="subscribe-files-hero__description">
                  {{ selectedEpisode?.description || subscribe?.description || t('dialog.subscribeFiles.noOverview') }}
                </p>
                <div class="subscribe-files-stats">
                  <div v-for="item in statItems" :key="item.key" class="subscribe-files-stat-card mp-well">
                    <div class="subscribe-files-stat-card__icon">
                      <VIcon :icon="item.icon" :color="item.color" size="22" />
                    </div>
                    <div class="subscribe-files-stat-card__content">
                      <div class="subscribe-files-stat-card__label">{{ item.label }}</div>
                      <div class="subscribe-files-stat-card__value">{{ item.value }}/{{ item.total }}</div>
                    </div>
                    <VProgressLinear
                      :model-value="calcPercent(item.value, item.total)"
                      :color="item.color"
                      height="3"
                      rounded
                    />
                  </div>
                </div>
              </div>
            </div>
          </section>

          <section class="subscribe-files-content">
            <aside v-if="display.mdAndUp.value" class="subscribe-files-episode-rail mp-well">
              <div class="subscribe-files-episode-rail__header">
                <div>
                  <span>{{ t('dialog.subscribeFiles.episodeList') }}</span>
                  <strong>{{ t('dialog.subscribeFiles.episodeTotal', { count: totalCount }) }}</strong>
                </div>
                <VChip size="small" color="warning" variant="tonal">
                  {{ t('dialog.subscribeFiles.missingCount', { count: missingCount }) }}
                </VChip>
              </div>

              <div class="subscribe-files-episode-list">
                <button
                  v-for="episode in episodeGroups"
                  :key="episode.episodeNumber"
                  class="subscribe-files-episode-item"
                  :class="{
                    'subscribe-files-episode-item--active': selectedEpisode?.episodeNumber === episode.episodeNumber,
                  }"
                  type="button"
                  @click="selectEpisode(episode.episodeNumber)"
                >
                  <span class="subscribe-files-episode-item__label">{{ episode.episodeLabel }}</span>
                  <span class="subscribe-files-episode-item__title">{{ episode.title }}</span>
                  <VChip v-if="!episode.inRange" color="secondary" variant="tonal" size="x-small" class="me-1">
                    {{ t('dialog.subscribeFiles.outsideRange') }}
                  </VChip>
                  <VChip :color="getEpisodeStatusColor(episode.status)" variant="tonal" size="x-small">
                    {{ getEpisodeStatusText(episode.status) }}
                  </VChip>
                  <VIcon
                    class="subscribe-files-episode-item__icon"
                    :icon="getEpisodeStatusIcon(episode.status)"
                    :color="getEpisodeStatusColor(episode.status)"
                    size="18"
                  />
                </button>
              </div>
            </aside>

            <main class="subscribe-files-main">
              <div class="subscribe-files-tabs">
                <VBtnToggle
                  v-model="activeTab"
                  mandatory
                  density="compact"
                  variant="text"
                  class="subscribe-files-tab-group"
                  selected-class="subscribe-files-tab-group__button--active"
                >
                  <VBtn value="download" size="small" class="subscribe-files-tab-group__button">
                    <VIcon size="16" start icon="mdi-download" />
                    {{ t('dialog.subscribeFiles.downloadTab') }}
                  </VBtn>
                  <VBtn value="library" size="small" class="subscribe-files-tab-group__button">
                    <VIcon size="16" start icon="mdi-filmstrip-box-multiple" />
                    {{ t('dialog.subscribeFiles.libraryTab') }}
                  </VBtn>
                </VBtnToggle>
              </div>

              <div v-if="display.mdAndUp.value" class="subscribe-files-detail">
                <div class="subscribe-files-detail__header">
                  <div>
                    <div class="subscribe-files-detail__title">
                      <span>{{ selectedEpisode?.episodeLabel }}</span>
                      <strong>{{ selectedEpisode?.title }}</strong>
                    </div>
                    <div class="subscribe-files-detail__subtitle">
                      {{ activeSectionTitle }}
                    </div>
                  </div>
                  <VChip
                    v-if="selectedEpisode"
                    :color="getEpisodeStatusColor(selectedEpisode.status)"
                    variant="tonal"
                    size="small"
                  >
                    {{ getEpisodeStatusText(selectedEpisode.status) }}
                  </VChip>
                </div>

                <transition name="fade-slide" mode="out-in">
                  <div :key="activeTab" class="subscribe-files-file-list">
                    <template v-if="selectedFiles.length">
                      <article
                        v-for="(file, index) in selectedFiles"
                        :key="resolveFileKey(activeTab, file, index)"
                        class="subscribe-files-file-card mp-well"
                      >
                        <div class="subscribe-files-file-card__media">
                          <VIcon
                            :icon="activeTab === 'download' ? 'mdi-play' : 'mdi-server-network'"
                            :color="activeTab === 'download' ? 'info' : 'success'"
                            size="20"
                          />
                        </div>
                        <div class="subscribe-files-file-card__content">
                          <div class="subscribe-files-file-card__topline">
                            <VChip v-if="resolveResolutionLabel(file)" color="primary" variant="tonal" size="x-small">
                              {{ resolveResolutionLabel(file) }}
                            </VChip>
                            <VChip
                              v-if="activeTab === 'download' && (file as SubscribeDownloadFileInfo).site_name"
                              color="primary"
                              variant="tonal"
                              size="x-small"
                            >
                              {{ (file as SubscribeDownloadFileInfo).site_name }}
                            </VChip>
                            <VChip
                              v-if="
                                activeTab === 'library' && resolveLibraryStorageLabel(file as SubscribeLibraryFileInfo)
                              "
                              color="success"
                              variant="tonal"
                              size="x-small"
                            >
                              {{ resolveLibraryStorageLabel(file as SubscribeLibraryFileInfo) }}
                            </VChip>
                          </div>
                          <h3 class="subscribe-files-file-card__title">
                            {{
                              activeTab === 'download'
                                ? (file as SubscribeDownloadFileInfo).torrent_title ||
                                  t('dialog.subscribeFiles.unknownTorrent')
                                : activeSectionTitle
                            }}
                          </h3>
                          <div v-if="activeTab === 'download'" class="subscribe-files-file-card__meta">
                            <span v-if="(file as SubscribeDownloadFileInfo).downloader">
                              {{ t('dialog.subscribeFiles.downloader') }}：{{
                                (file as SubscribeDownloadFileInfo).downloader
                              }}
                            </span>
                            <span v-if="(file as SubscribeDownloadFileInfo).hash">
                              Hash：{{ (file as SubscribeDownloadFileInfo).hash }}
                            </span>
                          </div>
                          <div class="subscribe-files-path-block">
                            <div class="subscribe-files-path-block__label">
                              <VIcon
                                :icon="
                                  activeTab === 'library' && isDetailUrl(file.file_path)
                                    ? 'mdi-open-in-new'
                                    : 'mdi-folder-outline'
                                "
                                size="16"
                              />
                              {{ t('dialog.subscribeFiles.filePath') }}
                            </div>
                            <a
                              v-if="activeTab === 'library' && isDetailUrl(file.file_path)"
                              class="subscribe-files-path-link"
                              :href="file.file_path"
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              {{ file.file_path }}
                            </a>
                            <code v-else>
                              {{
                                activeTab === 'library'
                                  ? resolveLibraryPathText(file as SubscribeLibraryFileInfo)
                                  : file.file_path || t('dialog.subscribeFiles.noPath')
                              }}
                            </code>
                            <VBtn
                              icon="mdi-content-copy"
                              variant="tonal"
                              size="small"
                              :disabled="!file.file_path"
                              :aria-label="t('dialog.subscribeFiles.copyPath')"
                              @click="copyPath(file.file_path)"
                            />
                          </div>
                        </div>
                      </article>
                    </template>

                    <div v-else class="subscribe-files-empty">
                      <VIcon icon="mdi-folder-search-outline" size="34" />
                      <div>{{ t('dialog.subscribeFiles.noTabFiles', { tab: activeSectionTitle }) }}</div>
                    </div>
                  </div>
                </transition>
              </div>

              <div v-else class="subscribe-files-mobile-list">
                <article
                  v-for="episode in mobileEpisodeGroups"
                  :key="episode.episodeNumber"
                  class="subscribe-files-mobile-card mp-well"
                  :class="`subscribe-files-mobile-card--${episode.status}`"
                >
                  <div class="subscribe-files-mobile-card__header">
                    <div class="subscribe-files-mobile-card__episode">{{ episode.episodeLabel }}</div>
                    <div class="subscribe-files-mobile-card__title">
                      <strong>{{ episode.title }}</strong>
                      <span>{{ activeSectionTitle }}</span>
                    </div>
                    <VChip :color="getEpisodeStatusColor(episode.status)" variant="tonal" size="small">
                      {{ getEpisodeStatusText(episode.status) }}
                    </VChip>
                  </div>

                  <div v-if="episode.activeFiles.length" class="subscribe-files-mobile-card__files">
                    <div
                      v-for="(file, index) in episode.activeFiles"
                      :key="resolveFileKey(activeTab, file, index, episode.episodeNumber)"
                      class="subscribe-files-mobile-file"
                    >
                      <div class="subscribe-files-mobile-file__chips">
                        <VChip v-if="resolveResolutionLabel(file)" color="primary" variant="tonal" size="x-small">
                          {{ resolveResolutionLabel(file) }}
                        </VChip>
                        <VChip
                          v-if="activeTab === 'download' && (file as SubscribeDownloadFileInfo).site_name"
                          color="primary"
                          variant="tonal"
                          size="x-small"
                        >
                          {{ (file as SubscribeDownloadFileInfo).site_name }}
                        </VChip>
                        <VChip
                          v-if="activeTab === 'library' && resolveLibraryStorageLabel(file as SubscribeLibraryFileInfo)"
                          color="success"
                          variant="tonal"
                          size="x-small"
                        >
                          {{ resolveLibraryStorageLabel(file as SubscribeLibraryFileInfo) }}
                        </VChip>
                      </div>
                      <div v-if="activeTab === 'download'" class="subscribe-files-mobile-file__title">
                        {{
                          (file as SubscribeDownloadFileInfo).torrent_title || t('dialog.subscribeFiles.unknownTorrent')
                        }}
                      </div>
                      <div class="subscribe-files-path-block subscribe-files-path-block--mobile">
                        <a
                          v-if="activeTab === 'library' && isDetailUrl(file.file_path)"
                          class="subscribe-files-path-link"
                          :href="file.file_path"
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {{ file.file_path }}
                        </a>
                        <code v-else>
                          {{
                            activeTab === 'library'
                              ? resolveLibraryPathText(file as SubscribeLibraryFileInfo)
                              : file.file_path || t('dialog.subscribeFiles.noPath')
                          }}
                        </code>
                        <VBtn
                          icon="mdi-content-copy"
                          variant="tonal"
                          size="small"
                          :disabled="!file.file_path"
                          :aria-label="t('dialog.subscribeFiles.copyPath')"
                          @click="copyPath(file.file_path)"
                        />
                      </div>
                    </div>
                  </div>

                  <div v-else class="subscribe-files-mobile-card__empty">
                    {{ t('dialog.subscribeFiles.noTabFiles', { tab: activeSectionTitle }) }}
                  </div>
                </article>
              </div>
            </main>
          </section>
        </div>

        <div v-else class="subscribe-files-empty subscribe-files-empty--standalone">
          <VIcon icon="mdi-folder-alert-outline" size="40" />
          <div>{{ t('dialog.subscribeFiles.noData') }}</div>
        </div>
      </div>
    </VCard>
  </VDialog>
</template>

<style lang="scss" scoped>
.subscribe-files-dialog {
  display: flex;
  overflow: hidden;
  flex: 1 1 auto;
  flex-direction: column;
  background: rgb(var(--v-theme-surface));
  block-size: 100%;
  color: rgb(var(--v-theme-on-surface));
  inline-size: 100%;
  min-block-size: 0;

  --sfd-code-opacity: 0.06;
  --sfd-muted-opacity: 0.68;
}

.subscribe-files-dialog__body {
  display: flex;
  overflow: hidden;
  flex: 1 1 0;
  flex-direction: column;
  min-block-size: 0;
}

.subscribe-files-shell {
  display: flex;
  overflow: hidden;
  flex: 1 1 0;
  flex-direction: column;
  min-block-size: 0;
}

.subscribe-files-hero {
  position: relative;
  overflow: hidden;
  flex: 0 0 auto;
  border-block-end: 1px solid var(--mp-hairline);
  background:
    var(--subscribe-files-backdrop, none) center / cover,
    rgb(var(--v-theme-surface));
}

.subscribe-files-hero__shade {
  position: absolute;
  background: rgba(var(--v-theme-surface), 0.92);
  inset: 0;
}

.subscribe-files-hero__content {
  position: relative;
  z-index: 1;
  display: grid;
  align-items: center;
  gap: 1.5rem;
  grid-template-columns: 7.25rem minmax(0, 1fr);
  padding-block: 1.25rem;
  padding-inline: 1.5rem;
}

.subscribe-files-poster-card {
  position: relative;
  overflow: hidden;
  border-radius: 10px;
  aspect-ratio: 2 / 3;
  background: var(--mp-surface-recessed);
}

.subscribe-files-poster-card__image {
  block-size: 100%;
}

.subscribe-files-hero__meta {
  min-inline-size: 0;
  padding-inline-end: 2.5rem;
}

.subscribe-files-hero__title {
  overflow: hidden;
  font-size: 1.3rem;
  font-weight: 700;
  letter-spacing: -0.01em;
  line-height: 1.25;
  margin-block: 0 0.4rem;
  text-overflow: ellipsis;
}

.subscribe-files-hero__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.45rem;
}

.subscribe-files-skip-note {
  align-items: center;
  padding: 6px 10px;
  font-size: 0.78rem;
  max-inline-size: 42rem;
}

.subscribe-files-hero__description {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  color: rgba(var(--v-theme-on-surface), 0.74);
  font-size: 0.85rem;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  line-height: 1.5;
  margin-block: 0.5rem 0;
  max-inline-size: 40rem;
}

.subscribe-files-stats {
  display: grid;
  gap: 0.6rem;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  margin-block-start: 0.65rem;
  max-inline-size: 36rem;
}

.subscribe-files-stat-card {
  display: grid;
  align-items: center;
  padding: 0.55rem 0.75rem;
  gap: 0.5rem;
  grid-template-columns: auto 1fr;
}

.subscribe-files-stat-card > .v-progress-linear {
  grid-column: 1 / -1;
}

.subscribe-files-stat-card__content {
  min-inline-size: 0;
}

.subscribe-files-stat-card__icon {
  display: grid;
  border-radius: 50%;
  background: rgba(var(--v-theme-on-surface), 0.05);
  block-size: 2rem;
  inline-size: 2rem;
  place-items: center;
}

.subscribe-files-stat-card__label {
  color: rgba(var(--v-theme-on-surface), var(--sfd-muted-opacity));
  font-size: 0.74rem;
}

.subscribe-files-stat-card__value {
  font-size: 1rem;
  font-variant-numeric: tabular-nums;
  font-weight: 700;
  line-height: 1.2;
}

.subscribe-files-content {
  display: grid;
  overflow: hidden;
  flex: 1 1 0;
  gap: 1rem;
  grid-template-columns: 17rem minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
  min-block-size: 12rem;
  padding: 1rem;
}

.subscribe-files-episode-rail {
  display: flex;
  overflow: hidden;
  flex-direction: column;
  block-size: 100%;
  min-block-size: 0;
}

.subscribe-files-main {
  display: flex;
  overflow: hidden;
  flex-direction: column;
  block-size: 100%;
  min-block-size: 0;
}

.subscribe-files-episode-rail__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0.75rem 0.85rem;
  border-block-end: 1px solid var(--mp-hairline);
  gap: 0.75rem;
}

.subscribe-files-episode-rail__header div {
  display: grid;
  gap: 0.15rem;
}

.subscribe-files-episode-rail__header span {
  color: rgba(var(--v-theme-on-surface), var(--sfd-muted-opacity));
  font-size: 0.8rem;
}

.subscribe-files-episode-list {
  display: flex;
  overflow: auto;
  flex: 1 1 auto;
  flex-direction: column;
  padding: 0.5rem;
  gap: 0.3rem;
  min-block-size: 0;
}

.subscribe-files-episode-item {
  display: grid;
  align-items: center;
  padding: 0.55rem 0.65rem;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: rgb(var(--v-theme-on-surface));
  column-gap: 0.6rem;
  cursor: pointer;
  grid-template-columns: 2.5rem minmax(0, 1fr) auto auto;
  text-align: start;
  transition:
    background-color 0.16s var(--mp-motion-ease-standard),
    border-color 0.16s var(--mp-motion-ease-standard);
}

.subscribe-files-episode-item:hover:not(.subscribe-files-episode-item--active) {
  background: var(--mp-tile-hover-bg);
}

.subscribe-files-episode-item--active {
  border-color: var(--mp-tile-selected-border);
  background: var(--mp-tile-selected-bg);
}

.subscribe-files-episode-item__label {
  display: grid;
  border-radius: 8px;
  background: rgba(var(--v-theme-primary), 0.12);
  block-size: 2.2rem;
  color: rgb(var(--v-theme-primary));
  font-size: 0.8rem;
  font-variant-numeric: tabular-nums;
  font-weight: 700;
  inline-size: 2.2rem;
  place-items: center;
}

.subscribe-files-episode-item__title {
  overflow: hidden;
  font-size: 0.86rem;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.subscribe-files-episode-item__icon {
  opacity: 0.88;
}

.subscribe-files-tabs {
  padding-block: 0 0.75rem;
  padding-inline: 0.25rem;
}

.subscribe-files-tab-group {
  display: grid;
  overflow: hidden;
  padding: 3px;
  border: none;
  border-radius: 8px;
  background: var(--mp-tab-groove-bg);
  block-size: 32px;
  gap: 2px;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  inline-size: min(24rem, 100%);
}

.subscribe-files-tab-group :deep(.v-btn) {
  min-inline-size: 0;
}

.subscribe-files-tab-group :deep(.v-btn__content) {
  flex-wrap: nowrap;
  white-space: nowrap;
}

.subscribe-files-tab-group :deep(.v-icon) {
  flex: 0 0 auto;
}

.subscribe-files-tab-group__button {
  border: 1px solid transparent;
  border-radius: 6px !important;
  block-size: 26px !important;
  color: rgba(var(--v-theme-on-surface), 0.64);
  font-size: 0.8125rem;
  font-weight: 500;
  letter-spacing: 0;
  min-block-size: 26px !important;
  text-transform: none;
}

.subscribe-files-tab-group__button--active {
  border-color: var(--mp-tab-active-border);
  background: var(--mp-tab-active-bg) !important;
  box-shadow: var(--mp-tab-active-shadow);
  color: rgb(var(--v-theme-on-surface)) !important;
  font-weight: 600;
}

.subscribe-files-detail {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  padding: 0 0.25rem;
  min-block-size: 0;
}

.subscribe-files-detail__header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
  padding-block-end: 0.65rem;
  border-block-end: 1px solid var(--mp-hairline);
  margin-block-end: 0.75rem;
}

.subscribe-files-detail__title {
  display: flex;
  align-items: baseline;
  gap: 0.5rem;
}

.subscribe-files-detail__title span {
  color: rgb(var(--v-theme-primary));
  font-variant-numeric: tabular-nums;
  font-weight: 700;
}

.subscribe-files-detail__title strong {
  font-size: 1rem;
}

.subscribe-files-detail__subtitle {
  color: rgba(var(--v-theme-on-surface), var(--sfd-muted-opacity));
  font-size: 0.8rem;
  margin-block-start: 0.15rem;
}

.subscribe-files-file-list {
  display: flex;
  overflow: auto;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 0.7rem;
  min-block-size: 0;
  padding-block-end: 0.25rem;
}

.subscribe-files-file-card {
  display: grid;
  padding: 0.85rem 1rem;
  gap: 0.8rem;
  grid-template-columns: auto minmax(0, 1fr);
}

.subscribe-files-file-card__media {
  display: grid;
  border-radius: 8px;
  background: rgba(var(--v-theme-on-surface), 0.05);
  block-size: 2.35rem;
  inline-size: 2.35rem;
  place-items: center;
}

.subscribe-files-file-card__content {
  min-inline-size: 0;
}

.subscribe-files-file-card__topline,
.subscribe-files-mobile-file__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
}

.subscribe-files-file-card__title {
  overflow: hidden;
  font-size: 0.92rem;
  font-weight: 600;
  line-height: 1.45;
  margin-block: 0.45rem 0.3rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.subscribe-files-file-card__meta {
  display: flex;
  flex-wrap: wrap;
  color: rgba(var(--v-theme-on-surface), var(--sfd-muted-opacity));
  font-size: 0.78rem;
  gap: 0.35rem 0.8rem;
  margin-block-end: 0.6rem;
}

.subscribe-files-path-block {
  display: grid;
  align-items: center;
  padding: 0.55rem 0.65rem;
  border-radius: 8px;
  background: rgba(var(--v-theme-on-surface), var(--sfd-code-opacity));
  gap: 0.45rem;
  grid-template-columns: minmax(0, 1fr) auto;
}

.subscribe-files-path-block__label {
  display: flex;
  align-items: center;
  color: rgba(var(--v-theme-on-surface), var(--sfd-muted-opacity));
  font-size: 0.75rem;
  gap: 0.25rem;
  grid-column: 1 / -1;
}

.subscribe-files-path-block code,
.subscribe-files-path-link {
  overflow: hidden;
  color: rgba(var(--v-theme-on-surface), 0.88);
  font-family: 'JetBrains Mono', SFMono-Regular, Consolas, monospace;
  font-size: 0.78rem;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.subscribe-files-path-link {
  color: rgb(var(--v-theme-primary));
  text-decoration: underline;
  text-underline-offset: 0.15em;
}

.subscribe-files-path-link:hover {
  opacity: 0.88;
}

.subscribe-files-empty {
  display: grid;
  align-content: center;
  border-radius: 10px;
  background: var(--mp-surface-recessed);
  color: rgba(var(--v-theme-on-surface), var(--sfd-muted-opacity));
  gap: 0.5rem;
  justify-items: center;
  min-block-size: 12rem;
}

.subscribe-files-empty--standalone {
  margin: 1.5rem;
  min-block-size: 24rem;
}

.subscribe-files-mobile-list {
  display: flex;
  overflow: hidden auto;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 0.75rem;
  min-block-size: 0;
  padding-block: 0.5rem 1rem;
  padding-inline: 0.75rem;
}

.subscribe-files-mobile-card {
  border-radius: 10px;
}

.subscribe-files-mobile-card__header {
  display: grid;
  align-items: center;
  padding: 0.8rem 0.85rem;
  gap: 0.65rem;
  grid-template-columns: 2.75rem minmax(0, 1fr) auto;
}

.subscribe-files-mobile-card__episode {
  display: grid;
  flex-shrink: 0;
  border-radius: 8px;
  background: rgba(var(--v-theme-primary), 0.12);
  block-size: 2.75rem;
  color: rgb(var(--v-theme-primary));
  font-size: 0.95rem;
  font-variant-numeric: tabular-nums;
  font-weight: 700;
  inline-size: 2.75rem;
  min-inline-size: 2.75rem;
  place-items: center;
}

.subscribe-files-mobile-card__title {
  display: grid;
  min-inline-size: 0;
}

.subscribe-files-mobile-card__title strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.subscribe-files-mobile-card__title span,
.subscribe-files-mobile-card__empty {
  color: rgba(var(--v-theme-on-surface), var(--sfd-muted-opacity));
  font-size: 0.78rem;
}

.subscribe-files-mobile-card__files {
  display: grid;
  padding: 0.75rem 0.85rem;
  border-block-start: 1px solid var(--mp-hairline);
  gap: 0.7rem;
}

.subscribe-files-mobile-file {
  display: grid;
  gap: 0.5rem;
}

.subscribe-files-mobile-file__title {
  overflow: hidden;
  font-size: 0.85rem;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.subscribe-files-path-block--mobile {
  grid-template-columns: minmax(0, 1fr) auto;
}

.subscribe-files-mobile-card__empty {
  padding-block: 0 0.85rem;
  padding-inline: 0.85rem;
}

.fade-slide-enter-active,
.fade-slide-leave-active {
  transition:
    opacity 0.16s ease,
    transform 0.16s ease;
}

.fade-slide-enter-from,
.fade-slide-leave-to {
  opacity: 0;
  transform: translateY(0.25rem);
}

.subscribe-files-dialog.v-theme--light {
  --sfd-code-opacity: 0.045;
  --sfd-muted-opacity: 0.64;
}

@media (width <= 960px) {
  .subscribe-files-dialog {
    border: 0;
    block-size: 100%;
    min-block-size: 100%;
  }

  .subscribe-files-dialog__body {
    flex: 1 1 auto;
    block-size: 100%;
    min-block-size: 0;
  }

  .subscribe-files-shell {
    flex: 1 1 auto;
    block-size: 100%;
    min-block-size: 0;
  }

  .subscribe-files-hero {
    flex: 0 0 auto;
  }

  .subscribe-files-hero__content {
    display: grid;
    align-items: center;
    padding-block: 0.75rem;
    padding-inline: 1rem;
    gap: 0.875rem;
    grid-template-columns: 6rem minmax(0, 1fr);
  }

  .subscribe-files-poster-card {
    border-radius: 10px;
  }

  .subscribe-files-hero__meta {
    padding-inline-end: 2.25rem;
  }

  .subscribe-files-hero__title {
    font-size: 1.25rem;
    margin-block: 0 0.35rem;
  }

  .subscribe-files-hero__description {
    display: none;
  }

  .subscribe-files-stats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.5rem;
    margin-block-start: 0.5rem;
  }

  .subscribe-files-stat-card {
    padding: 0.5rem 0.6rem;
    gap: 0.4rem;
    grid-template-columns: minmax(0, 1fr);
  }

  .subscribe-files-stat-card__content {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.35rem;
  }

  .subscribe-files-stat-card__label,
  .subscribe-files-stat-card__value {
    white-space: nowrap;
  }

  .subscribe-files-stat-card__icon {
    display: none;
  }

  .subscribe-files-stat-card__value {
    font-size: 1rem;
  }

  .subscribe-files-content {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    padding: 0;
    min-block-size: 0;
  }

  .subscribe-files-main {
    display: flex;
    overflow: hidden;
    flex: 1 1 auto;
    flex-direction: column;
    min-block-size: 0;
  }

  .subscribe-files-tabs {
    flex: 0 0 auto;
    padding-block: 0.75rem 0.25rem;
    padding-inline: 0.75rem;
  }

  .subscribe-files-tab-group {
    inline-size: 100%;
  }

  .subscribe-files-mobile-card__header {
    align-items: start;
    gap: 0.5rem 0.75rem;
    grid-template-columns: 2.75rem minmax(0, 1fr);
    grid-template-rows: auto auto;
  }

  .subscribe-files-mobile-card__episode {
    align-self: start;
    grid-row: 1 / span 2;
  }

  .subscribe-files-mobile-card__title {
    grid-column: 2;
    grid-row: 1;
  }

  .subscribe-files-mobile-card__header .v-chip {
    grid-column: 2;
    grid-row: 2;
    justify-self: start;
  }
}

@media (width <= 560px) {
  .subscribe-files-hero__content {
    grid-template-columns: 5.25rem minmax(0, 1fr);
  }
}
</style>
