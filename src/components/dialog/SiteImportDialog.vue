<script lang="ts" setup>
import { useToast } from 'vue-toastification'
import type { Site } from '@/api/types'
import { doneNProgress, startNProgress } from '@/api/nprogress'
import api from '@/api'
import { isSafeHttpUrl } from '@/utils/safeUrl'
import { useDisplay } from 'vuetify'
import { useI18n } from '@/composables/useChineseText'

// 国际化
const { t } = useI18n()

// 显示器宽度
const display = useDisplay()

// 提示框
const $toast = useToast()

// 注册事件
const emit = defineEmits(['update:modelValue', 'import-success'])

// 界面阶段枚举
enum ImportStage {
  SELECT_FILE = 'select_file', // 选择文件阶段
  PREVIEW_FILE = 'preview_file', // 文件预览阶段
  IMPORTING = 'importing', // 正在导入阶段
  IMPORT_COMPLETE = 'import_complete', // 导入完成阶段
}

// 当前阶段
const currentStage = ref<ImportStage>(ImportStage.SELECT_FILE)

// 是否拖拽中
const isDragging = ref(false)

// 导入的文件数据（解析自外部 JSON，运行时可能包含无效非对象条目）
const importData = ref<unknown[]>([])

// 导入进度
const importProgress = ref(0)

// 预览数据
const previewData = ref<unknown[]>([])

// 选中的文件
const selectedFile = ref<File | null>(null)

// 导入错误信息
const importErrors = ref<Array<{ site: Site; error: string }>>([])

// 导入成功的站点
const importSuccesses = ref<Site[]>([])

// 是否显示错误详情
const showErrorDetails = ref(false)

// 组件卸载时中断后台导入循环
let aborted = false

// 处理拖拽事件
function handleDragOver(event: DragEvent) {
  event.preventDefault()
  isDragging.value = true
}

function handleDragLeave(event: DragEvent) {
  event.preventDefault()
  isDragging.value = false
}

async function handleDrop(event: DragEvent) {
  event.preventDefault()
  isDragging.value = false

  const files = event.dataTransfer?.files
  if (files && files.length > 0) {
    const file = files[0]
    if (file.type === 'application/json' || file.name.endsWith('.json')) {
      selectedFile.value = file
      await processFile(file)
    } else {
      $toast.error(t('site.messages.invalidFileType'))
    }
  }
}

// 判断条目是否为非 null 普通对象
function isPlainSiteObject(item: unknown): item is Record<string, unknown> {
  return typeof item === 'object' && item !== null && !Array.isArray(item)
}

// 处理文件
async function processFile(file: File) {
  try {
    const text = await file.text()
    const data = JSON.parse(text)

    if (!Array.isArray(data)) {
      $toast.error(t('site.messages.invalidFileFormat'))
      return
    }
    if (data.length === 0) {
      $toast.error(t('site.messages.noDataToImport'))
      return
    }
    if (!data.some(isPlainSiteObject)) {
      $toast.error(t('site.messages.invalidFileFormat'))
      return
    }

    const nonObjectCount = data.filter(item => !isPlainSiteObject(item)).length
    if (nonObjectCount > 0) {
      $toast.warning(`文件包含 ${nonObjectCount} 条无效的非对象记录，导入时将自动跳过`)
    }

    importData.value = data
    previewData.value = data.slice(0, 5) // 只显示前5个站点作为预览
    currentStage.value = ImportStage.PREVIEW_FILE
  } catch (error) {
    console.error('Parse file error:', error)
    $toast.error(t('site.messages.parseFileError'))
  }
}

// 验证站点数据（防御 null/非对象/缺失字段与非法协议 URL）
function validateSiteData(site: unknown): site is Site {
  if (!isPlainSiteObject(site)) return false
  const name = typeof site.name === 'string' ? site.name.trim() : ''
  const domain = typeof site.domain === 'string' ? site.domain.trim() : ''
  const url = typeof site.url === 'string' ? site.url.trim() : ''
  return Boolean(name && domain && url && isSafeHttpUrl(url))
}

function getPreviewSiteName(site: unknown): string {
  if (!isPlainSiteObject(site)) return t('site.preview.invalid')
  const name = typeof site.name === 'string' ? site.name.trim() : ''
  return name || t('site.preview.unnamed')
}

function getPreviewSiteUrl(site: unknown): string {
  if (!isPlainSiteObject(site)) return '条目格式无效（需为站点对象）'
  const url = typeof site.url === 'string' ? site.url.trim() : ''
  if (!url) return t('site.preview.noUrl')
  if (!isSafeHttpUrl(url)) return `${url}（仅支持 http/https 地址）`
  return url
}

// 批量导入站点
async function importSites() {
  if (currentStage.value === ImportStage.IMPORTING) return
  if (importData.value.length === 0) {
    $toast.error(t('site.messages.noDataToImport'))
    return
  }

  // 验证数据
  const validSites = importData.value.filter(validateSiteData)
  if (validSites.length === 0) {
    $toast.error(t('site.messages.noValidData'))
    return
  }

  if (validSites.length !== importData.value.length) {
    $toast.warning(t('site.messages.someInvalidData', { valid: validSites.length, total: importData.value.length }))
  }

  // 进入导入阶段
  aborted = false
  currentStage.value = ImportStage.IMPORTING
  startNProgress()
  importProgress.value = 0

  try {
    let successCount = 0
    let failCount = 0
    importErrors.value = [] // 清空之前的错误信息
    importSuccesses.value = [] // 清空之前的成功信息

    for (let i = 0; i < validSites.length; i++) {
      if (aborted) break
      const site = validSites[i]
      try {
        // 移除id字段，避免冲突
        const { id, ...siteData } = site
        const result: { success: boolean; message?: string } = await api.post('site/', siteData)
        if (aborted) break
        if (result.success) {
          // 记录成功的站点
          successCount++
          importSuccesses.value.push(site)
        } else {
          failCount++
          // 记录失败信息
          importErrors.value.push({
            site,
            error: result.message || t('site.messages.importFailed'),
          })
        }
      } catch (error) {
        if (aborted) break
        console.error(`Import site ${site.name} failed:`, error)
        failCount++
        // 记录错误信息
        importErrors.value.push({
          site,
          error: error instanceof Error ? error.message : t('site.messages.importFailed'),
        })
      }
      // 更新进度
      importProgress.value = Math.round(((i + 1) / validSites.length) * 100)
    }

    if (aborted) return

    // 进入完成阶段
    currentStage.value = ImportStage.IMPORT_COMPLETE

    // 显示导入结果
    if (failCount === 0 && successCount > 0) {
      // 全部成功，直接关闭对话框
      $toast.success(t('site.messages.importSuccess', { count: successCount }))
      closeDialog(true)
    } else if (successCount === 0 && failCount > 0) {
      // 全部失败的情况
      $toast.error(t('site.messages.importAllFailed', { count: failCount }))
      showErrorDetails.value = true
    } else {
      // 部分成功部分失败的情况
      $toast.error(t('site.messages.importPartialFailed', { success: successCount, failed: failCount }))
      showErrorDetails.value = true
    }
  } catch (error) {
    if (aborted) return
    console.error('Import sites failed:', error)
    $toast.error(t('site.messages.importFailed'))
    // 出错时回到预览阶段
    currentStage.value = ImportStage.PREVIEW_FILE
  } finally {
    doneNProgress()
  }
}

// 重置到文件选择阶段
function resetToFileSelection() {
  currentStage.value = ImportStage.SELECT_FILE
  importData.value = []
  previewData.value = []
  importProgress.value = 0
  isDragging.value = false
  selectedFile.value = null
  importErrors.value = []
  importSuccesses.value = []
  showErrorDetails.value = false
}

// 关闭对话框
function closeDialog(success: boolean = false) {
  if (currentStage.value === ImportStage.IMPORTING) return
  if (success === true) {
    emit('import-success')
  }
  emit('update:modelValue', false)
}

// 监听文件选择
watch(selectedFile, async newFile => {
  if (newFile) {
    await processFile(newFile)
  }
})

onUnmounted(() => {
  aborted = true
  doneNProgress()
})
</script>

<template>
  <VDialog
    scrollable
    max-width="50rem"
    :persistent="currentStage === ImportStage.IMPORTING"
    :fullscreen="!display.mdAndUp.value"
  >
    <VCard>
      <VCardItem class="mp-dialog-header">
        <template #prepend>
          <VIcon icon="mdi-upload" size="20" class="me-2 text-primary" />
        </template>
        <VCardTitle>{{ t('site.actions.import') }}</VCardTitle>
        <VCardSubtitle>{{ t('site.hints.import') }}</VCardSubtitle>
      </VCardItem>
      <VDialogCloseBtn
        :disabled="currentStage === ImportStage.IMPORTING"
        @click="closeDialog(importSuccesses.length > 0)"
      />
      <hr class="mp-hairline" />

      <VCardText class="site-import-body">
        <!-- 阶段1：选择文件阶段 -->
        <div v-if="currentStage === ImportStage.SELECT_FILE" class="upload-area">
          <div
            class="upload-zone mp-well"
            :class="{ dragging: isDragging }"
            @dragover="handleDragOver"
            @dragleave="handleDragLeave"
            @drop="handleDrop"
          >
            <VFileInput
              v-model="selectedFile"
              accept=".json"
              variant="solo-filled"
              flat
              density="compact"
              :label="t('site.fields.selectFile')"
              :hint="t('site.hints.selectFile')"
              prepend-icon="mdi-file-upload"
            />
            <div class="text-center mt-4">
              <VIcon icon="mdi-cloud-upload-outline" size="42" color="primary" />
              <p class="text-body-1 mt-2 mb-1">{{ t('site.hints.dragDropFile') }}</p>
              <p class="text-caption text-medium-emphasis mb-0">{{ t('site.hints.supportedFormat') }}</p>
            </div>
          </div>
        </div>

        <!-- 阶段2：文件预览阶段 -->
        <div v-if="currentStage === ImportStage.PREVIEW_FILE" class="preview-area">
          <div class="mp-inline-note mp-inline-note--info mb-4">
            <VIcon icon="mdi-information-outline" size="18" />
            <span>{{ t('site.messages.previewData', { count: importData.length }) }}</span>
          </div>

          <!-- 预览列表 -->
          <section class="mp-well site-import-panel">
            <div class="site-import-panel__header">
              <span>
                {{ t('site.preview.title') }} ({{
                  t('site.preview.showing', { count: previewData.length, total: importData.length })
                }})
              </span>
            </div>
            <div class="site-preview-list">
              <div
                v-for="(site, index) in previewData"
                :key="index"
                class="site-preview-item"
                :class="{ 'site-preview-item--error': !validateSiteData(site) }"
              >
                <VIcon
                  :icon="validateSiteData(site) ? 'mdi-check-circle-outline' : 'mdi-alert-circle-outline'"
                  :color="validateSiteData(site) ? 'success' : 'error'"
                  size="18"
                  class="flex-shrink-0"
                />
                <div class="site-preview-item__meta">
                  <div class="site-preview-item__title">{{ getPreviewSiteName(site) }}</div>
                  <div class="site-preview-item__subtitle">{{ getPreviewSiteUrl(site) }}</div>
                </div>
                <VChip v-if="!validateSiteData(site)" size="x-small" color="error" variant="tonal">
                  {{ t('site.preview.invalid') }}
                </VChip>
              </div>
            </div>
          </section>
        </div>

        <!-- 阶段3：正在导入阶段 -->
        <div v-if="currentStage === ImportStage.IMPORTING" class="importing-area">
          <section class="mp-well site-import-panel site-import-progress">
            <div class="site-import-progress__label">
              <VIcon icon="mdi-progress-upload" size="18" color="primary" />
              <span>{{ t('site.messages.importing', { progress: importProgress }) }}</span>
            </div>
            <VProgressLinear v-model="importProgress" color="primary" height="8" rounded />
          </section>
        </div>

        <!-- 阶段4：导入完成阶段 -->
        <div v-if="currentStage === ImportStage.IMPORT_COMPLETE" class="result-area">
          <!-- 成功导入的站点 -->
          <div v-if="importSuccesses.length > 0" class="mp-inline-note mp-inline-note--success mb-4">
            <VIcon icon="mdi-check-circle-outline" size="18" />
            <span>{{ t('site.messages.importSuccess', { count: importSuccesses.length }) }}</span>
          </div>

          <!-- 错误详情 -->
          <div v-if="showErrorDetails && importErrors.length > 0" class="error-details">
            <div class="mp-inline-note mp-inline-note--error mb-4">
              <VIcon icon="mdi-alert-circle-outline" size="18" />
              <span>{{ t('site.messages.importErrors', { count: importErrors.length }) }}</span>
            </div>

            <section class="mp-well site-import-panel">
              <div class="site-import-panel__header">
                {{ t('site.errors.title') }}
              </div>
              <!-- 错误信息详情 -->
              <VExpansionPanels variant="accordion" flat class="site-import-errors-panels">
                <VExpansionPanel v-for="(error, index) in importErrors" :key="index">
                  <VExpansionPanelTitle>
                    {{ error.site.name || t('site.preview.unnamed') }} - {{ t('site.errors.details') }}
                  </VExpansionPanelTitle>
                  <VExpansionPanelText>
                    <div class="mp-inline-note mp-inline-note--error">
                      <VIcon icon="mdi-alert-circle-outline" size="16" />
                      <span>{{ error.error }}</span>
                    </div>
                  </VExpansionPanelText>
                </VExpansionPanel>
              </VExpansionPanels>
            </section>
          </div>
        </div>
      </VCardText>

      <template v-if="currentStage === ImportStage.PREVIEW_FILE || currentStage === ImportStage.IMPORT_COMPLETE">
        <hr class="mp-hairline" />
        <VCardActions class="app-dialog-actions">
          <VBtn color="default" variant="tonal" @click="resetToFileSelection">
            {{ t('common.reset') }}
          </VBtn>
          <VSpacer />
          <template v-if="currentStage === ImportStage.PREVIEW_FILE">
            <VBtn color="default" variant="text" @click="closeDialog(false)">
              {{ t('common.cancel') }}
            </VBtn>
            <VBtn color="primary" variant="flat" class="px-5" :disabled="importData.length === 0" @click="importSites">
              {{ t('site.actions.startImport') }}
            </VBtn>
          </template>
          <VBtn v-else color="primary" variant="flat" class="px-5" @click="closeDialog(importSuccesses.length > 0)">
            {{ t('common.close') }}
          </VBtn>
        </VCardActions>
      </template>
    </VCard>
  </VDialog>
</template>

<style scoped>
.mp-dialog-header {
  padding-block: 14px;
  padding-inline: 22px 48px;
}

.site-import-body {
  padding: 20px 22px !important;
}

.upload-area {
  padding-block: 4px;
}

.upload-zone {
  padding: 24px 20px;
  border: 1px dashed var(--mp-border-hover, rgba(var(--v-theme-on-surface), 0.22));
  border-radius: 10px;
  text-align: center;
  transition:
    border-color 0.16s var(--mp-motion-ease-standard),
    background-color 0.16s var(--mp-motion-ease-standard);
}

.upload-zone.dragging {
  border-color: rgb(var(--v-theme-primary));
  background-color: rgba(var(--v-theme-primary), 0.08);
}

.site-import-panel {
  padding: 14px 16px;
}

.site-import-panel__header {
  color: rgba(var(--v-theme-on-surface), 0.72);
  font-size: 0.8125rem;
  font-weight: 600;
  margin-block-end: 10px;
}

.site-preview-list {
  display: flex;
  flex-direction: column;
}

.site-preview-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 10px;
  border-radius: 8px;
}

.site-preview-item + .site-preview-item {
  border-block-start: 1px solid var(--mp-hairline);
}

.site-preview-item--error {
  background-color: rgba(var(--v-theme-error), 0.08);
}

.site-preview-item__meta {
  flex: 1 1 auto;
  min-inline-size: 0;
}

.site-preview-item__title {
  overflow: hidden;
  color: rgba(var(--v-theme-on-surface), 0.92);
  font-size: 0.875rem;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.site-preview-item__subtitle {
  overflow: hidden;
  color: rgba(var(--v-theme-on-surface), 0.58);
  font-size: 0.75rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.site-import-progress {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 18px;
}

.site-import-progress__label {
  display: flex;
  align-items: center;
  gap: 8px;
  color: rgba(var(--v-theme-on-surface), 0.9);
  font-size: 0.875rem;
  font-variant-numeric: tabular-nums;
  font-weight: 500;
}

.site-import-errors-panels {
  background: transparent;
}

@media (max-width: 600px) {
  .mp-dialog-header {
    padding-inline: 16px 48px;
  }

  .site-import-body {
    padding: 16px !important;
  }
}
</style>
