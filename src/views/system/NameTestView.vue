<script setup lang="ts">
import { computed, ref } from 'vue'
import { useToast } from 'vue-toastification'
import { copyToClipboard } from '@/@core/utils/navigator'
import { requiredValidator } from '@/@validators'
import api, { getApiErrorMessage } from '@/api'
import type { ApiResponse, Context, MediaInfo, TransferNamePreview } from '@/api/types'
import { getMediaSubscribeIdentity } from '@/composables/useMediaSubscribe'
import { useNameTestSession } from '@/composables/useNameTestSession'
import { useShortcutTools } from '@/composables/useShortcutTools'
import { useI18n } from '@/composables/useChineseText'

/** 整理预览中的单项路径或目录展示。 */
interface TransferPreviewItem {
  icon: string
  key: string
  label: string
  monospace?: boolean
  muted?: boolean
  value: string
}

/** 发起整理预览时冻结的识别表单快照，避免异步返回前表单已被改写。 */
interface TransferPreviewRequestSnapshot {
  customWords?: string
  subtitle: string | null
  title: string
}

interface PipelineStep {
  icon: string
  title: string
  value: string
}

interface MediaIdentity {
  id: string
  idPrefix: string
  link?: string
}

// 国际化
const { t } = useI18n()
// 提示
const $toast = useToast()

// 捷径工具（用于跳转到词表管理）
const { visibleShortcuts, openShortcutDialog } = useShortcutTools()

/** 打开词表管理弹窗（叠加在当前弹窗之上，关闭后编辑内容仍在）。 */
function openWordsShortcut() {
  const wordsTool = visibleShortcuts.value.find(shortcut => shortcut.dialog === 'words')
  if (wordsTool) openShortcutDialog(wordsTool)
}

// 识别结果
const nameTestResult = ref<Context>()

// 名称识别表单（会话级保留，弹窗关闭重开不丢失）
const nameTestForm = useNameTestSession()

// 识别按钮状态
const nameTestLoading = ref(false)

// 识别按钮文本
const nameTestText = ref(t('nameTest.recognize'))

// 是否显示结果
const showResult = ref(false)

// 请求错误提示
const nameTestError = ref('')

// 识别词保存中状态
const savingCustomWords = ref(false)

// 整理预览结果、加载态及失败提示，与主识别流程解耦，避免预览失败影响识别结果
const transferPreview = ref<TransferNamePreview | null>(null)
const transferPreviewLoading = ref(false)
const transferPreviewError = ref('')
// 递增请求序号，防止快速连续识别时旧预览响应覆盖最新结果
let transferPreviewRequestSeq = 0

const metaInfo = computed(() => nameTestResult.value?.meta_info)
const mediaInfo = computed(() => nameTestResult.value?.media_info)
const isRecognized = computed(() => Boolean(metaInfo.value?.name))
const isMediaMatched = computed(() => Boolean(mediaInfo.value))
const isMetaOnly = computed(() => isRecognized.value && !isMediaMatched.value)
// 名称（年份）作为结果主标题
const resultTitle = computed(() => {
  const name = mediaInfo.value?.title || metaInfo.value?.name || t('nameTest.unrecognized')
  const year = mediaInfo.value?.year || metaInfo.value?.year
  return year ? `${name}（${year}）` : name
})
const mediaClassification = computed(() => {
  return [mediaInfo.value?.type || metaInfo.value?.type, mediaInfo.value?.category].filter(Boolean).join(' · ') || ''
})
const contentVariant = computed(() => metaInfo.value?.content_variant?.trim() || '')
const resourceChips = computed(() => {
  return [
    metaInfo.value?.web_source,
    metaInfo.value?.edition,
    metaInfo.value?.resource_pix,
    metaInfo.value?.video_encode,
    metaInfo.value?.audio_encode,
    metaInfo.value?.resource_team,
  ].filter(Boolean) as string[]
})
// 有媒体源官方链接时展示「查看详情」入口（跳转 TMDB 等官方页面）
const canViewMediaDetail = computed(() => Boolean(mediaIdentity.value?.link))

/** 生成媒体源官方详情页地址。 */
function getMediaOfficialLink(media: MediaInfo, source: string, mediaId: string) {
  const encodedId = encodeURIComponent(mediaId)

  switch (source) {
    case 'themoviedb': {
      const mediaType = media.type?.trim().toLowerCase()
      return `https://www.themoviedb.org/${mediaType === '电影' || mediaType === 'movie' ? 'movie' : 'tv'}/${encodedId}`
    }
    case 'douban':
      return `https://movie.douban.com/subject/${encodedId}`
    case 'bangumi':
      return `https://bgm.tv/subject/${encodedId}`
    case 'anilist':
      return `https://anilist.co/anime/${encodedId}`
    default:
      return undefined
  }
}

// 媒体源 ID 前缀（徽章展示用）
const MEDIA_SOURCE_ID_PREFIX: Record<string, string> = {
  anilist: 'AniList',
  bangumi: 'BGM',
  douban: '豆瓣',
  themoviedb: 'TMDB',
}

/** 生成识别结果中的数据源原生 ID，并兼容旧接口字段。 */
function getMediaIdentity(media?: MediaInfo): MediaIdentity | undefined {
  if (!media) return undefined

  const identity = getMediaSubscribeIdentity(media)
  if (!identity) return undefined

  return {
    id: identity.mediaId,
    idPrefix: MEDIA_SOURCE_ID_PREFIX[identity.source] || identity.source.toUpperCase(),
    link: getMediaOfficialLink(media, identity.source, identity.mediaId),
  }
}

const mediaIdentity = computed(() => getMediaIdentity(mediaInfo.value))

const pipelineSteps = computed<PipelineStep[]>(() => {
  const steps: PipelineStep[] = [
    {
      icon: 'mdi-file-document-outline',
      title: t('nameTest.steps.original.title'),
      // 原始输入标题（识别词处理前）
      value: metaInfo.value?.title || nameTestForm.title || '-',
    },
  ]

  // 识别词生效时展示处理后的识别标题
  if (metaInfo.value?.apply_words?.length) {
    steps.push({
      icon: 'mdi-tag-check-outline',
      title: t('nameTest.steps.recognized.title'),
      value: metaInfo.value?.org_string || '-',
    })
  }

  return steps
})

const transferPreviewCopyText = computed(
  () => transferPreview.value?.full_path || transferPreview.value?.rename_path || '',
)

const transferPreviewItems = computed<TransferPreviewItem[]>(() => {
  const preview = transferPreview.value
  if (!preview) return []

  const items: TransferPreviewItem[] = [
    {
      icon: 'mdi-folder-outline',
      key: 'category',
      label: t('nameTest.transferPreview.category'),
      muted: !preview.category,
      value: preview.category || t('nameTest.transferPreview.noCategory'),
    },
  ]
  const previewVariant = preview.content_variant?.trim()
  if (previewVariant) {
    items.push({
      icon: 'mdi-tag-multiple-outline',
      key: 'contentVariant',
      label: t('nameTest.transferPreview.contentVariant'),
      value: previewVariant,
    })
  }
  if (preview.target_dir) {
    items.push({
      icon: 'mdi-folder-star-outline',
      key: 'targetDir',
      label: t('nameTest.transferPreview.targetDir'),
      monospace: true,
      value: preview.target_dir,
    })
  }
  if (preview.file_name) {
    items.push({
      icon: 'mdi-file-video-outline',
      key: 'fileName',
      label: t('nameTest.transferPreview.fileName'),
      monospace: true,
      value: preview.file_name,
    })
  }
  if (preview.full_path) {
    items.push({
      icon: 'mdi-file-tree-outline',
      key: 'fullPath',
      label: t('nameTest.transferPreview.fullPath'),
      monospace: true,
      value: preview.full_path,
    })
  } else if (preview.rename_path) {
    items.push({
      icon: 'mdi-file-tree-outline',
      key: 'renamePath',
      label: t('nameTest.transferPreview.renamePath'),
      monospace: true,
      value: preview.rename_path,
    })
  }
  return items
})

const showTransferPreviewSection = computed(
  () =>
    showResult.value &&
    isRecognized.value &&
    (transferPreviewLoading.value || Boolean(transferPreviewError.value) || Boolean(transferPreview.value)),
)

/** 检查整理预览接口返回值是否包含至少一项可展示字段。 */
function hasTransferPreviewContent(preview?: TransferNamePreview | null): preview is TransferNamePreview {
  if (!preview || typeof preview !== 'object') return false
  return Boolean(
    preview.category ||
    preview.content_variant?.trim() ||
    preview.target_dir ||
    preview.file_name ||
    preview.rename_path ||
    preview.full_path,
  )
}

/** 异步拉取按当前重命名模板与目录配置生成的整理预览。 */
async function loadTransferPreview(seq: number, snapshot: TransferPreviewRequestSnapshot, recognizedMedia: MediaInfo) {
  transferPreviewLoading.value = true
  transferPreviewError.value = ''
  transferPreview.value = null

  const identity = getMediaSubscribeIdentity(recognizedMedia)
  try {
    const response = await api.get<
      ApiResponse<TransferNamePreview | null> | undefined,
      ApiResponse<TransferNamePreview | null> | undefined
    >('transfer/name/preview', {
      params: {
        title: snapshot.title,
        subtitle: snapshot.subtitle || undefined,
        custom_words: snapshot.customWords,
        media_source: identity?.source,
        media_id: identity?.mediaId,
        mtype: recognizedMedia.type || undefined,
      },
    })
    if (seq !== transferPreviewRequestSeq) return
    if (response && response.success === false) {
      transferPreviewError.value = response.message || t('nameTest.transferPreview.failed')
      return
    }
    const preview = response?.data
    if (hasTransferPreviewContent(preview)) {
      transferPreview.value = preview
    }
  } catch (error) {
    if (seq !== transferPreviewRequestSeq) return
    console.error(error)
    transferPreviewError.value = getApiErrorMessage(error) || t('nameTest.transferPreview.failed')
  } finally {
    if (seq === transferPreviewRequestSeq) {
      transferPreviewLoading.value = false
    }
  }
}

/** 复制整理预览中的完整目标路径或相对路径。 */
async function copyTransferPreviewPath() {
  const pathText = transferPreviewCopyText.value
  if (!pathText) return
  try {
    const copied = await copyToClipboard(pathText)
    if (copied) {
      $toast.success(t('nameTest.transferPreview.copied'))
    } else {
      $toast.error(t('nameTest.transferPreview.copyFailed'))
    }
  } catch (error) {
    console.error(error)
    $toast.error(t('nameTest.transferPreview.copyFailed'))
  }
}

/** 将 TMDB 原始图片地址转换为弹窗内更轻量的海报缩略图。 */
function getPosterImage(url = '') {
  if (!url) return ''
  return url.replace('original', 'w500')
}

/** 调用媒体识别接口并刷新解析工作台，输入的识别词会临时应用于本次识别测试。 */
async function nameTest() {
  const normalizedTitle = nameTestForm.title?.trim() || ''
  if (!normalizedTitle) return

  nameTestForm.title = normalizedTitle
  const previewSeq = ++transferPreviewRequestSeq
  const requestSnapshot: TransferPreviewRequestSnapshot = {
    title: normalizedTitle,
    subtitle: nameTestForm.subtitle,
    customWords: nameTestForm.customWords?.trim() || undefined,
  }

  try {
    nameTestLoading.value = true
    nameTestText.value = t('nameTest.recognizing')
    nameTestError.value = ''
    showResult.value = false
    transferPreview.value = null
    transferPreviewError.value = ''
    transferPreviewLoading.value = false
    const result = await api.get<Context, Context>('media/recognize', {
      params: {
        title: requestSnapshot.title,
        subtitle: requestSnapshot.subtitle,
        custom_words: requestSnapshot.customWords,
      },
    })
    if (previewSeq !== transferPreviewRequestSeq) return
    nameTestResult.value = result
    nameTestText.value = t('nameTest.recognizeAgain')
    showResult.value = true
    if (result?.media_info) {
      void loadTransferPreview(previewSeq, requestSnapshot, result.media_info)
    }
  } catch (error) {
    console.error(error)
    if (previewSeq === transferPreviewRequestSeq) {
      nameTestError.value = error instanceof Error ? error.message : t('nameTest.requestFailed')
      nameTestText.value = nameTestResult.value ? t('nameTest.recognizeAgain') : t('nameTest.recognize')
    }
  } finally {
    if (previewSeq === transferPreviewRequestSeq) {
      nameTestLoading.value = false
      if (nameTestText.value === t('nameTest.recognizing')) {
        nameTestText.value = nameTestResult.value ? t('nameTest.recognizeAgain') : t('nameTest.recognize')
      }
    }
  }
}

/** 判断单行识别词是否为临时引用全局词表的 @global 占位符。 */
function isGlobalWordsToken(line: string) {
  return line.trim().toLowerCase() === '@global'
}

/** 将识别词文本拆分为可追加至全局词表的规则列表，过滤空白行与临时 @global 占位符。 */
function parseSavableCustomWordLines(text: string) {
  return text.split('\n').filter(line => {
    const trimmed = line.trim()
    return trimmed.length > 0 && !isGlobalWordsToken(trimmed)
  })
}

const savableCustomWordLines = computed(() => parseSavableCustomWordLines(nameTestForm.customWords || ''))

/** 将当前输入的识别词追加保存到系统识别词表末尾（自动跳过 @global 占位符）。 */
async function saveCustomWords() {
  if (savingCustomWords.value) return

  const newLines = savableCustomWordLines.value
  if (!newLines.length) return

  savingCustomWords.value = true
  try {
    const queryResult: { [key: string]: any } = await api.get('system/setting/CustomIdentifiers')
    // 严格校验查询成功且返回数组，防止异常响应退化为空数组并覆写清空原有全部识别词
    if (queryResult?.success !== true || !Array.isArray(queryResult?.data?.value)) {
      $toast.error(queryResult?.message || t('nameTest.saveWordsFailed'))
      return
    }
    const existingLines: string[] = queryResult.data.value
    const appendLines = newLines.filter(line => !existingLines.includes(line))

    if (!appendLines.length) {
      $toast.warning(t('nameTest.saveWordsNoChange'))
      return
    }

    const saveResult: { [key: string]: any } = await api.post('system/setting/CustomIdentifiers', [
      ...existingLines,
      ...appendLines,
    ])

    if (saveResult?.success) $toast.success(t('nameTest.saveWordsSuccess'))
    else $toast.error(saveResult?.message || t('nameTest.saveWordsFailed'))
  } catch (error) {
    console.error(error)
    $toast.error(t('nameTest.saveWordsFailed'))
  } finally {
    savingCustomWords.value = false
  }
}
</script>

<template>
  <div class="shortcut-workbench">
    <section class="shortcut-panel shortcut-input-panel">
      <VForm validate-on="submit lazy" @submit.prevent="nameTest">
        <div class="shortcut-form-stack">
          <VTextarea
            v-model="nameTestForm.title"
            :label="t('nameTest.title')"
            :hint="t('nameTest.titleHint')"
            density="compact"
            variant="solo-filled"
            flat
            :rules="[requiredValidator]"
            rows="2"
            max-rows="4"
            auto-grow
            prepend-inner-icon="mdi-movie-open"
          />
          <VTextarea
            v-model="nameTestForm.subtitle"
            :label="t('nameTest.subtitle')"
            :hint="t('nameTest.subtitleHint')"
            density="compact"
            variant="solo-filled"
            flat
            rows="2"
            max-rows="4"
            auto-grow
            prepend-inner-icon="mdi-subtitles"
          />
          <div>
            <VTextarea
              v-model="nameTestForm.customWords"
              class="custom-words-textarea"
              :label="t('nameTest.customWords')"
              :placeholder="t('nameTest.customWordsPlaceholder')"
              :hint="t('nameTest.customWordsHint')"
              persistent-placeholder
              density="compact"
              variant="solo-filled"
              flat
              rows="7"
              prepend-inner-icon="mdi-tag-text-outline"
            />
          </div>

          <div class="shortcut-action-bar">
            <VBtn
              type="button"
              size="small"
              height="32"
              variant="text"
              color="primary"
              class="me-auto"
              @click="openWordsShortcut"
            >
              <template #prepend>
                <VIcon icon="mdi-format-list-bulleted" size="16" />
              </template>
              {{ t('nameTest.openWords') }}
            </VBtn>
            <VBtn
              type="button"
              size="small"
              height="32"
              variant="tonal"
              color="primary"
              :disabled="!savableCustomWordLines.length"
              :loading="savingCustomWords"
              @click="saveCustomWords"
            >
              <template #prepend>
                <VIcon icon="mdi-content-save-outline" size="16" />
              </template>
              {{ t('nameTest.saveWords') }}
            </VBtn>
            <VBtn
              type="submit"
              size="small"
              height="32"
              color="primary"
              variant="flat"
              class="shortcut-submit-btn"
              :disabled="nameTestLoading"
              :loading="nameTestLoading"
            >
              <template #prepend>
                <VIcon icon="mdi-movie-search-outline" size="16" />
              </template>
              {{ nameTestText }}
            </VBtn>
          </div>
        </div>
      </VForm>

      <div v-if="nameTestError" class="mp-inline-note mp-inline-note--error mt-3" role="alert">
        <VIcon icon="mdi-alert-circle-outline" size="16" />
        <span>{{ nameTestError }}</span>
      </div>
    </section>

    <section class="shortcut-panel shortcut-result-panel">
      <div v-if="showResult" class="result-stack">
        <div
          class="result-hero mp-well"
          :class="{ 'result-hero--failed': !isRecognized, 'result-hero--partial': isMetaOnly }"
        >
          <div v-if="mediaInfo?.poster_path" class="hero-poster">
            <VImg :src="getPosterImage(mediaInfo.poster_path)" aspect-ratio="2/3" cover>
              <template #placeholder>
                <VSkeletonLoader class="h-100 w-100" />
              </template>
            </VImg>
          </div>
          <div v-else class="hero-poster hero-poster--empty">
            <VIcon
              :icon="
                isMediaMatched
                  ? 'mdi-movie-open-check'
                  : isMetaOnly
                    ? 'mdi-file-document-alert-outline'
                    : 'mdi-movie-open-remove'
              "
              size="26"
            />
          </div>

          <div class="min-w-0 hero-body">
            <div class="hero-heading">
              <VIcon v-if="!isRecognized" icon="mdi-alert-circle-outline" color="error" size="18" />
              <span class="hero-title-text">{{ resultTitle }}</span>
            </div>
            <div v-if="metaInfo?.season_episode" class="hero-episode">
              {{ metaInfo.season_episode }}
            </div>
            <div v-if="mediaClassification" class="hero-classification">
              {{ mediaClassification }}
            </div>
            <div v-if="isMetaOnly" class="hero-meta-only-hint" role="status" data-testid="name-test-meta-only-hint">
              <VIcon icon="mdi-information-outline" size="13" class="flex-shrink-0" />
              <span>{{ t('nameTest.metaOnlyHint') }}</span>
            </div>
            <div v-if="contentVariant || resourceChips.length || canViewMediaDetail" class="hero-chips">
              <VChip
                v-if="contentVariant"
                class="hero-chip hero-chip--variant"
                color="secondary"
                size="small"
                variant="tonal"
                :title="t('nameTest.contentVariantLabel', { variant: contentVariant })"
                data-testid="name-test-content-variant"
              >
                <template #prepend>
                  <VIcon icon="mdi-tag-multiple-outline" size="13" />
                </template>
                {{ t('nameTest.contentVariantLabel', { variant: contentVariant }) }}
              </VChip>
              <VChip
                v-for="chip in resourceChips"
                :key="chip"
                class="hero-chip"
                color="primary"
                size="small"
                variant="tonal"
                :title="chip"
              >
                {{ chip }}
              </VChip>
              <VChip
                v-if="canViewMediaDetail"
                class="media-id-badge"
                color="primary"
                size="small"
                variant="tonal"
                :href="mediaIdentity?.link"
                target="_blank"
                rel="noopener noreferrer"
              >
                <template #prepend>
                  <VIcon icon="mdi-open-in-new" size="13" />
                </template>
                {{ mediaIdentity?.idPrefix }}ID：{{ mediaIdentity?.id }}
              </VChip>
            </div>
          </div>
        </div>

        <div class="pipeline mp-well">
          <div v-for="(step, idx) in pipelineSteps" :key="step.title" class="pipeline-step">
            <div class="pipeline-marker">
              <VIcon :icon="step.icon" color="primary" size="16" />
              <span v-if="idx < pipelineSteps.length - 1" class="pipeline-connector" />
            </div>
            <div class="pipeline-body">
              <div class="pipeline-label">
                {{ step.title }}
              </div>
              <div class="pipeline-value">
                {{ step.value }}
              </div>
            </div>
          </div>
        </div>

        <div v-if="showTransferPreviewSection" class="transfer-preview mp-well" data-testid="transfer-preview">
          <div class="transfer-preview-header">
            <div class="transfer-preview-title">
              <VIcon icon="mdi-folder-move-outline" size="16" />
              <span>{{ t('nameTest.transferPreview.title') }}</span>
            </div>
            <VBtn
              v-if="transferPreviewCopyText"
              type="button"
              size="x-small"
              variant="text"
              color="primary"
              prepend-icon="mdi-content-copy"
              @click="copyTransferPreviewPath"
            >
              {{ t('nameTest.transferPreview.copyPath') }}
            </VBtn>
          </div>

          <div v-if="transferPreviewLoading" class="transfer-preview-state text-body-2 text-medium-emphasis">
            <VProgressCircular indeterminate size="16" width="2" color="primary" />
            <span>{{ t('nameTest.transferPreview.loading') }}</span>
          </div>

          <div v-else-if="transferPreviewError" class="transfer-preview-state text-body-2 text-medium-emphasis">
            <VIcon icon="mdi-information-outline" size="16" />
            <span>{{ transferPreviewError }}</span>
          </div>

          <dl v-else-if="transferPreviewItems.length" class="transfer-preview-list">
            <div
              v-for="item in transferPreviewItems"
              :key="item.key"
              class="transfer-preview-row"
              :data-preview-field="item.key"
            >
              <dt class="transfer-preview-label">
                <VIcon :icon="item.icon" size="15" />
                <span>{{ item.label }}</span>
              </dt>
              <dd
                class="transfer-preview-value"
                :class="{
                  'transfer-preview-value--mono': item.monospace,
                  'text-medium-emphasis': item.muted,
                }"
              >
                {{ item.value }}
              </dd>
            </div>
          </dl>
        </div>

        <div v-if="metaInfo?.apply_words?.length" class="applied-words mp-well">
          <div class="applied-words-label">
            {{ t('nameTest.steps.words.title') }}
          </div>
          <div class="words-chips">
            <VChip
              v-for="word in metaInfo.apply_words"
              :key="word"
              class="applied-word-chip"
              size="small"
              variant="tonal"
            >
              {{ word }}
            </VChip>
          </div>
        </div>
      </div>
      <div v-else class="mp-well mp-empty-hint shortcut-empty-state">
        <span class="empty-state__icon">
          <VIcon icon="mdi-movie-search-outline" size="20" />
        </span>
        <span class="empty-state__text">
          {{ t('nameTest.waitingResult') }}
        </span>
      </div>
    </section>
  </div>
</template>

<style scoped>
/* stylelint-disable selector-pseudo-class-no-unknown */

.shortcut-workbench {
  display: grid;
  flex: 1 1 auto;
  gap: 20px;
  grid-template-columns: minmax(0, 1.08fr) minmax(0, 1fr);
  padding-block-start: 4px;
  block-size: 100%;
  inline-size: 100%;
  min-block-size: 0;
  min-inline-size: 0;
}

.shortcut-panel {
  min-block-size: 0;
  min-inline-size: 0;
  overflow-y: auto;
}

.shortcut-form-stack {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.shortcut-form-stack :deep(.v-field) {
  border: 1px solid transparent;
  border-radius: 9px;
  background: var(--mp-surface-recessed);
  box-shadow: none;
  transition:
    border-color 0.16s var(--mp-motion-ease-standard),
    background-color 0.16s var(--mp-motion-ease-standard);
}

.shortcut-form-stack :deep(.v-field:hover) {
  background: var(--mp-tile-hover-bg);
}

.shortcut-form-stack :deep(.v-field--focused) {
  border-color: rgba(var(--v-theme-primary), 0.55);
  background: rgb(var(--v-theme-surface));
}

/* 识别词输入框：默认更高且保留原生右下角垂直拖拽手柄，避免被 Vuetify 内边距与自动增高锁死 */
.custom-words-textarea :deep(.v-field) {
  padding-inline-end: 4px;
}

.custom-words-textarea :deep(textarea.v-field__input) {
  min-block-size: 156px;
  padding-inline-end: 10px;
  line-height: 1.55;
  overflow-y: auto;
  resize: vertical;
}

.shortcut-action-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  border-block-start: 1px solid var(--mp-hairline);
  gap: 8px;
  margin-block-start: 2px;
  padding-block-start: 12px;
}

.shortcut-submit-btn {
  min-inline-size: 84px;
}

.result-stack {
  display: grid;
  gap: 10px;
  grid-template-columns: minmax(0, 1fr);
  min-inline-size: 0;
}

.result-stack > * {
  min-inline-size: 0;
}

.result-hero {
  display: grid;
  align-items: center;
  padding: 12px 14px;
  gap: 13px;
  grid-template-columns: 68px minmax(0, 1fr);
  inline-size: 100%;
  min-inline-size: 0;
}

.result-hero--failed {
  background: rgba(var(--v-theme-error), 0.08);
}

.result-hero--partial {
  background: rgba(var(--v-theme-warning), 0.08);
}

.hero-poster {
  overflow: hidden;
  border: none;
  border-radius: 8px;
  aspect-ratio: 2 / 3;
  background: var(--mp-tile-bg);
}

.hero-poster--empty {
  display: grid;
  place-items: center;
  color: rgba(var(--v-theme-on-surface), 0.45);
}

.hero-body {
  overflow: hidden;
  min-inline-size: 0;
}

.hero-heading {
  display: flex;
  align-items: center;
  gap: 6px;
}

.hero-title-text {
  min-inline-size: 0;
  color: rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity));
  font-size: 15.5px;
  font-weight: 650;
  line-height: 1.3;
}

/* 季集突出显示 */
.hero-episode {
  color: rgb(var(--v-theme-primary));
  font-size: 13.5px;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  letter-spacing: 0.02em;
  margin-block-start: 3px;
}

.hero-classification {
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  font-size: 12px;
  margin-block-start: 3px;
}

.hero-meta-only-hint {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-block-start: 4px;
  color: rgb(var(--v-theme-warning));
  font-size: 11.5px;
  line-height: 1.35;
}

.hero-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-block-start: 8px;
  min-inline-size: 0;
}

.hero-chip,
.media-id-badge {
  block-size: 22px;
  font-size: 11.5px;
  max-inline-size: 100%;
  max-width: 100%;
}

.hero-chip :deep(.v-chip__content) {
  display: block;
  min-inline-size: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 媒体 ID 标签：沿用资源标签样式，同时保留官方详情页链接。 */
.media-id-badge {
  font-variant-numeric: tabular-nums;
  text-decoration: none;
}

.pipeline {
  display: flex;
  min-inline-size: 0;
  flex-direction: column;
  padding: 12px 14px;
  inline-size: 100%;
}

.shortcut-result-panel {
  display: flex;
  flex-direction: column;
  min-inline-size: 0;
}

.pipeline-step {
  display: grid;
  gap: 10px;
  grid-template-columns: 20px minmax(0, 1fr);
  min-inline-size: 0;
}

.pipeline-marker {
  display: flex;
  flex-direction: column;
  align-items: center;
  min-block-size: 100%;
  padding-block-start: 2px;
}

.pipeline-connector {
  flex: 1;
  background: var(--mp-hairline);
  inline-size: 1px;
  margin-block-start: 4px;
}

.pipeline-body {
  min-inline-size: 0;
  padding-block-end: 10px;
}

.pipeline-step:last-child .pipeline-body {
  padding-block-end: 0;
}

.pipeline-label {
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  font-size: 11.5px;
  line-height: 1.3;
}

.pipeline-value {
  color: rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity));
  font-size: 13px;
  font-weight: 500;
  line-height: 1.45;
  margin-block-start: 3px;
  overflow-wrap: anywhere;
  word-break: normal;
}

.transfer-preview {
  display: grid;
  padding: 12px 14px;
  gap: 10px;
  min-inline-size: 0;
}

.transfer-preview-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.transfer-preview-title {
  display: inline-flex;
  align-items: center;
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  font-size: 11.5px;
  gap: 5px;
  letter-spacing: 0.02em;
}

.transfer-preview-state {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.transfer-preview-list {
  display: grid;
  padding: 0;
  margin: 0;
  gap: 8px;
}

.transfer-preview-row {
  display: grid;
  gap: 2px;
  min-inline-size: 0;
}

.transfer-preview-label {
  display: inline-flex;
  align-items: center;
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  font-size: 11.5px;
  gap: 5px;
  letter-spacing: 0.02em;
}

.transfer-preview-value {
  margin: 0;
  color: rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity));
  font-size: 13px;
  font-weight: 500;
  line-height: 1.45;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.transfer-preview-value--mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12.5px;
  line-height: 1.45;
}

.applied-words {
  display: grid;
  padding: 12px 14px;
  gap: 8px;
}

.applied-words-label {
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  font-size: 11.5px;
}

.words-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  min-inline-size: 0;
}

.applied-word-chip {
  block-size: auto;
  max-inline-size: 100%;
  padding: 4px 10px;
  border-radius: 7px;
  font-family: 'JetBrains Mono', 'Fira Code', Consolas, monospace;
  font-size: 12px;
  line-height: 1.45;
  white-space: normal;
}

.applied-word-chip :deep(.v-chip__content) {
  min-inline-size: 0;
  overflow-wrap: anywhere;
  white-space: normal;
}

.shortcut-empty-state {
  flex: 1 1 auto;
  flex-direction: column;
  justify-content: center;
  min-block-size: 14rem;
  padding: 24px;
  gap: 10px;
  text-align: center;
}

.empty-state__icon {
  display: grid;
  place-items: center;
  border: none;
  border-radius: 9px;
  background: rgba(var(--v-theme-primary), 0.1);
  block-size: 36px;
  color: rgb(var(--v-theme-primary));
  inline-size: 36px;
}

.empty-state__text {
  font-size: 12.5px;
}

@media (width <= 760px) {
  .shortcut-workbench {
    block-size: auto;
    gap: 16px;
    grid-template-columns: minmax(0, 1fr);
  }

  .shortcut-panel {
    overflow-y: visible;
  }

  .hero-heading {
    flex-wrap: wrap;
  }

  .hero-title-text {
    overflow: visible;
    text-overflow: clip;
    white-space: normal;
  }
}

@media (width <= 600px) {
  .shortcut-workbench {
    gap: 12px;
    padding-block-end: env(safe-area-inset-bottom, 0px);
  }

  .result-hero {
    gap: 10px;
    padding: 10px 12px;
  }

  .hero-title-text {
    font-size: 14.5px;
    overflow-wrap: anywhere;
    word-break: normal;
  }

  .pipeline,
  .transfer-preview,
  .applied-words {
    padding: 10px 12px;
  }
}

@media (width <= 420px) {
  .result-hero {
    grid-template-columns: 60px minmax(0, 1fr);
  }
}
</style>
