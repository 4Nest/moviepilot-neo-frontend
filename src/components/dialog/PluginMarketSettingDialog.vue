<script lang="ts" setup>
import api from '@/api'
import draggable from 'vuedraggable'
import { useToast } from 'vue-toastification'
import { useI18n } from '@/composables/useChineseText'
import { useDisplay } from 'vuetify'

const display = useDisplay()

const { t } = useI18n()
const $toast = useToast()

type EditorMode = 'list' | 'text'

interface RepoParseResult {
  repos: string[]
  invalidRepos: string[]
  duplicateRepos: string[]
}

const editorMode = ref<EditorMode>('list')
const repoList = ref<string[]>([])
const repoText = ref('')
const newRepoUrl = ref('')
const editingIndex = ref<number | null>(null)
const editingUrl = ref('')
const syncingSources = ref(false)
const saving = ref(false)

const emit = defineEmits(['save', 'close'])

const parsedTextRepos = computed(() => parseRepoInput(repoText.value))
const activeRepoCount = computed(() =>
  editorMode.value === 'text' ? parsedTextRepos.value.repos.length : repoList.value.length,
)
const saveDisabled = computed(
  () => activeRepoCount.value === 0 || (editorMode.value === 'text' && parsedTextRepos.value.invalidRepos.length > 0),
)

/** 判断仓库地址是否为可保存的 HTTP URL。 */
function isValidRepoUrl(url: string) {
  return /^https?:\/\//i.test(url)
}

/** 将粘贴的仓库地址文本解析为有效、无效和重复地址列表。 */
function parseRepoInput(value: string): RepoParseResult {
  const repos: string[] = []
  const invalidRepos: string[] = []
  const duplicateRepos: string[] = []
  const seenRepos = new Set<string>()

  value
    .split(/[\n,，]+/)
    .map(repo => repo.trim())
    .filter(Boolean)
    .forEach(repo => {
      if (!isValidRepoUrl(repo)) {
        invalidRepos.push(repo)

        return
      }

      if (seenRepos.has(repo)) {
        duplicateRepos.push(repo)

        return
      }

      seenRepos.add(repo)
      repos.push(repo)
    })

  return {
    repos,
    invalidRepos,
    duplicateRepos: [...new Set(duplicateRepos)],
  }
}

/** 将列表模式中的仓库地址同步到文本模式。 */
function syncTextFromList() {
  repoText.value = repoList.value.join('\n')
}

/** 将文本模式中的仓库地址同步到列表模式，并忽略无法加入列表的无效地址。 */
function syncListFromText() {
  const result = parseRepoInput(repoText.value)

  repoList.value = result.repos
  syncTextFromList()

  if (result.invalidRepos.length > 0) {
    $toast.warning(t('dialog.pluginMarketSetting.invalidTextIgnored', { count: result.invalidRepos.length }))
  }
}

/** 切换仓库维护模式，并在切换时同步当前模式的编辑内容。 */
function switchEditorMode(mode: EditorMode | undefined) {
  if (!mode || mode === editorMode.value) return

  if (editorMode.value === 'text') {
    syncListFromText()
  }

  if (mode === 'text') {
    syncTextFromList()
  }

  editorMode.value = mode
}

/** 加载插件市场仓库配置。 */
async function queryMarketRepoSetting() {
  try {
    const result: { [key: string]: any } = await api.get('system/setting/public/PLUGIN_MARKET')
    if (result && result.data && result.data.value) {
      repoList.value = parseRepoInput(result.data.value).repos
      syncTextFromList()
    }
  } catch (error) {
    console.log(error)
  }
}

/** 保存插件市场仓库配置。 */
async function saveHandle() {
  if (saving.value) return
  const reposToSave = normalizeCurrentRepos()
  if (!reposToSave) return

  saving.value = true
  try {
    const repoStringToSave = reposToSave.join(',')
    const result: { [key: string]: any } = await api.post('system/setting/PLUGIN_MARKET', repoStringToSave)

    if (result.success) {
      $toast.success(t('dialog.pluginMarketSetting.saveSuccess'))
      emit('save')
    } else $toast.error(t('dialog.pluginMarketSetting.saveFailed', { message: result?.message }))
  } catch (error) {
    console.log(error)
    $toast.error(t('dialog.pluginMarketSetting.saveFailed', { message: error instanceof Error ? error.message : '' }))
  } finally {
    saving.value = false
  }
}

/** 同步公开插件源清单并写入配置。 */
async function syncPluginSources() {
  try {
    syncingSources.value = true
    const result: { [key: string]: any } = await api.post('system/setting/PLUGIN_MARKET/sync-wiki', {})

    if (result.success) {
      const repos = Array.isArray(result.data?.repos)
        ? result.data.repos
        : parseRepoInput(result.data?.value || '').repos
      repoList.value = repos
      syncTextFromList()
      $toast.success(
        t('dialog.pluginMarketSetting.syncSuccess', {
          added: result.data?.added_count ?? 0,
          total: result.data?.total_count ?? repos.length,
        }),
      )
    } else {
      $toast.error(t('dialog.pluginMarketSetting.syncFailed', { message: result?.message }))
    }
  } catch (error) {
    console.log(error)
    $toast.error(t('dialog.pluginMarketSetting.syncFailed', { message: error instanceof Error ? error.message : '' }))
  } finally {
    syncingSources.value = false
  }
}

/** 获取当前维护模式下可保存的仓库地址。 */
function normalizeCurrentRepos() {
  if (editorMode.value === 'text') {
    const result = parseRepoInput(repoText.value)

    if (result.invalidRepos.length > 0) {
      $toast.error(t('dialog.pluginMarketSetting.invalidText', { count: result.invalidRepos.length }))

      return null
    }

    repoList.value = result.repos
    syncTextFromList()

    return result.repos
  }

  return repoList.value
}

/** 校验单个仓库地址是否可以加入或更新到列表。 */
function validateRepoUrl(url: string, editingRepoIndex: number | null = null) {
  if (!url) return false

  if (!isValidRepoUrl(url)) {
    $toast.error(t('dialog.pluginMarketSetting.invalidUrl'))

    return false
  }

  const duplicated = repoList.value.some((repo, index) => repo === url && index !== editingRepoIndex)
  if (duplicated) {
    $toast.error(t('dialog.pluginMarketSetting.duplicateUrl'))

    return false
  }

  return true
}

/** 添加一个仓库地址到列表。 */
function addRepo() {
  const url = (newRepoUrl.value ?? '').trim()
  if (!validateRepoUrl(url)) return

  repoList.value.push(url)
  newRepoUrl.value = ''
  syncTextFromList()
}

/** 从列表中删除一个仓库地址。 */
function removeRepo(index: number) {
  repoList.value.splice(index, 1)
  syncTextFromList()
}

/** 进入指定仓库地址的行内编辑状态。 */
function startEdit(index: number) {
  editingIndex.value = index
  editingUrl.value = repoList.value[index]
}

/** 保存当前行内编辑的仓库地址。 */
function saveEdit(index = editingIndex.value) {
  if (index === null) return

  const url = (editingUrl.value ?? '').trim()
  if (!validateRepoUrl(url, index)) return

  repoList.value[index] = url
  syncTextFromList()
  editingIndex.value = null
  editingUrl.value = ''
}

/** 取消当前行内编辑状态。 */
function cancelEdit() {
  editingIndex.value = null
  editingUrl.value = ''
}

/** 将仓库地址格式化为更易扫描的显示名称。 */
function formatRepoDisplay(url: string) {
  try {
    const parsedUrl = new URL(url)
    const pathSegments = parsedUrl.pathname.split('/').filter(Boolean)

    if (
      ['github.com', 'www.github.com', 'raw.githubusercontent.com'].includes(parsedUrl.hostname) &&
      pathSegments.length >= 2
    ) {
      return `${pathSegments[0]}/${pathSegments[1].replace(/\.git$/, '')}`
    }
  } catch {
    // Ignore malformed URLs and fall back to the original value.
  }

  return url
}

/** 返回拖拽列表项的稳定键。 */
function repoItemKey(repo: string) {
  return repo
}

onMounted(() => {
  queryMarketRepoSetting()
})
</script>

<template>
  <VDialog max-width="52rem" :fullscreen="!display.mdAndUp.value">
    <VCard class="plugin-market-dialog-card mp-dialog-card">
      <VCardItem class="mp-dialog-header plugin-market-card-item">
        <template #prepend>
          <VIcon icon="mdi-store-cog" size="20" class="me-2 text-primary" />
        </template>
        <VCardTitle class="plugin-market-title">
          {{ t('dialog.pluginMarketSetting.title') }}
        </VCardTitle>
      </VCardItem>
      <VDialogCloseBtn @click="emit('close')" />
      <hr class="mp-hairline" />

      <VCardText class="plugin-market-dialog-body pt-4">
        <div class="plugin-market-toolbar">
          <div class="mp-inline-note mp-inline-note--info plugin-market-toolbar-hint">
            <VIcon icon="mdi-information-outline" size="17" />
            <span>{{ t('dialog.pluginMarketSetting.repoCountHint', { count: activeRepoCount }) }}</span>
          </div>
          <div
            class="mp-segmented plugin-market-mode-switch"
            role="tablist"
            :aria-label="t('dialog.pluginMarketSetting.title')"
          >
            <VTooltip :text="t('dialog.pluginMarketSetting.listMode')" location="top">
              <template #activator="{ props }">
                <button
                  v-bind="props"
                  type="button"
                  class="mp-segmented__btn plugin-market-mode-button"
                  :class="{ 'is-active': editorMode === 'list' }"
                  role="tab"
                  :aria-label="t('dialog.pluginMarketSetting.listMode')"
                  :aria-selected="editorMode === 'list'"
                  @click="switchEditorMode('list')"
                >
                  <VIcon icon="mdi-format-list-bulleted" size="17" />
                </button>
              </template>
            </VTooltip>
            <VTooltip :text="t('dialog.pluginMarketSetting.textMode')" location="top">
              <template #activator="{ props }">
                <button
                  v-bind="props"
                  type="button"
                  class="mp-segmented__btn plugin-market-mode-button"
                  :class="{ 'is-active': editorMode === 'text' }"
                  role="tab"
                  :aria-label="t('dialog.pluginMarketSetting.textMode')"
                  :aria-selected="editorMode === 'text'"
                  @click="switchEditorMode('text')"
                >
                  <VIcon icon="mdi-text-box-edit-outline" size="17" />
                </button>
              </template>
            </VTooltip>
          </div>
        </div>

        <div v-if="editorMode === 'list'" class="plugin-market-list-panel">
          <div class="plugin-market-input">
            <VTextField
              :model-value="newRepoUrl"
              density="compact"
              variant="solo-filled"
              flat
              class="mp-search-field"
              :placeholder="t('dialog.pluginMarketSetting.urlPlaceholder')"
              prepend-inner-icon="mdi-link-plus"
              clearable
              hide-details
              @update:model-value="val => (newRepoUrl = val ?? '')"
              @keyup.enter="addRepo"
            >
              <template #append>
                <VBtn
                  icon="mdi-plus"
                  size="small"
                  variant="tonal"
                  color="primary"
                  :aria-label="t('dialog.pluginMarketSetting.addRepo')"
                  @click="addRepo"
                />
              </template>
            </VTextField>
          </div>

          <div class="plugin-market-list-wrap mp-well">
            <VList v-if="repoList.length > 0" class="plugin-market-repo-list px-0">
              <draggable
                v-model="repoList"
                :item-key="repoItemKey"
                handle=".drag-handle"
                animation="200"
                :disabled="editingIndex !== null"
                @end="syncTextFromList"
              >
                <template #item="{ element: repo, index }">
                  <div>
                    <VListItem class="plugin-market-repo-item py-3">
                      <template #prepend>
                        <VBtn
                          icon="mdi-drag-vertical"
                          size="small"
                          variant="text"
                          color="primary"
                          class="drag-handle me-2"
                          :disabled="editingIndex !== null"
                        />
                      </template>

                      <template v-if="editingIndex !== index">
                        <VListItemTitle>
                          <div class="plugin-market-repo-title">
                            <span class="plugin-market-repo-index">{{ index + 1 }}</span>
                            <span class="plugin-market-repo-name" :title="repo">{{ formatRepoDisplay(repo) }}</span>
                          </div>
                        </VListItemTitle>
                        <VListItemSubtitle class="plugin-market-repo-url mt-1" :title="repo">
                          {{ repo }}
                        </VListItemSubtitle>
                      </template>

                      <VTextField
                        v-else
                        v-model="editingUrl"
                        density="compact"
                        variant="solo-filled"
                        flat
                        hide-details
                        autofocus
                        @keyup.enter="saveEdit(index)"
                        @keydown.esc.stop="cancelEdit"
                      />

                      <template #append v-if="editingIndex !== index">
                        <div class="d-flex align-center">
                          <IconBtn icon="mdi-pencil" size="small" variant="text" @click="startEdit(index)" />
                          <IconBtn
                            icon="mdi-delete"
                            size="small"
                            variant="text"
                            color="error"
                            @click="removeRepo(index)"
                          />
                        </div>
                      </template>

                      <template #append v-else>
                        <div class="d-flex align-center">
                          <VBtn
                            icon="mdi-check"
                            size="small"
                            variant="text"
                            color="primary"
                            :aria-label="t('common.confirm')"
                            @click.stop="saveEdit(index)"
                          />
                          <VBtn
                            icon="mdi-close"
                            size="small"
                            variant="text"
                            color="default"
                            :aria-label="t('common.cancel')"
                            @click.stop="cancelEdit"
                          />
                        </div>
                      </template>
                    </VListItem>
                    <hr v-if="index < repoList.length - 1" class="mp-hairline mx-4" />
                  </div>
                </template>
              </draggable>
            </VList>

            <div v-else class="plugin-market-empty text-center text-medium-emphasis">
              <VIcon icon="mdi-source-repository-multiple" size="48" class="mb-2" />
              <div>{{ t('dialog.pluginMarketSetting.noRepos') }}</div>
            </div>
          </div>
        </div>

        <div v-else class="plugin-market-text-panel">
          <VTextarea
            v-model="repoText"
            variant="solo-filled"
            flat
            no-resize
            hide-details
            prepend-inner-icon="mdi-text-box-edit-outline"
            :placeholder="t('dialog.pluginMarketSetting.textPlaceholder')"
            class="plugin-market-textarea-field"
          />
          <div class="plugin-market-text-hint">
            {{ t('dialog.pluginMarketSetting.textHint') }}
          </div>

          <div
            v-if="parsedTextRepos.invalidRepos.length > 0"
            role="alert"
            class="mp-inline-note mp-inline-note--error plugin-market-invalid-alert"
          >
            <VIcon icon="mdi-alert-circle-outline" size="17" />
            <div class="min-w-0">
              <div>
                {{ t('dialog.pluginMarketSetting.invalidText', { count: parsedTextRepos.invalidRepos.length }) }}
              </div>
              <div class="text-truncate">
                {{ parsedTextRepos.invalidRepos.slice(0, 3).join(', ') }}
              </div>
            </div>
          </div>

          <div v-else-if="parsedTextRepos.duplicateRepos.length > 0" class="mp-inline-note mp-inline-note--warning">
            <VIcon icon="mdi-alert-outline" size="17" />
            <span>{{ t('dialog.pluginMarketSetting.duplicateTextIgnored') }}</span>
          </div>
        </div>
      </VCardText>
      <hr class="mp-hairline" />
      <VCardActions class="app-dialog-actions mp-dialog-footer">
        <VBtn
          color="default"
          variant="tonal"
          size="small"
          prepend-icon="mdi-cloud-sync-outline"
          :loading="syncingSources"
          :disabled="syncingSources"
          @click="syncPluginSources"
        >
          {{ t('dialog.pluginMarketSetting.syncSources') }}
        </VBtn>
        <VSpacer />
        <VBtn color="default" variant="text" size="small" :disabled="saving || syncingSources" @click="emit('close')">
          {{ t('common.cancel') }}
        </VBtn>
        <VBtn
          color="primary"
          variant="flat"
          size="small"
          class="px-4"
          :loading="saving"
          :disabled="saveDisabled || saving || syncingSources"
          @click="saveHandle"
        >
          {{ t('dialog.pluginMarketSetting.save') }}
        </VBtn>
      </VCardActions>
    </VCard>
  </VDialog>
</template>

<style scoped lang="scss">
/* stylelint-disable selector-pseudo-class-no-unknown */

.plugin-market-dialog-card {
  display: flex;
  flex: 0 1 auto !important;
  flex-direction: column;
  block-size: min(80vh, 46rem);
  max-block-size: min(80vh, 46rem);
}

.mp-dialog-header {
  flex: 0 0 auto;
  padding-block: 14px;
  padding-inline: 22px 48px;
}

.mp-dialog-footer {
  gap: 8px;
  padding-block: 10px !important;
  padding-inline: 20px !important;
}

.plugin-market-title {
  min-inline-size: 0;
}

.plugin-market-dialog-body {
  display: flex;
  overflow: hidden;
  flex: 1;
  flex-direction: column;
  gap: 0.875rem;
  min-block-size: 0;
  padding-block: 18px !important;
  padding-inline: 22px !important;
}

.plugin-market-toolbar {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  min-block-size: 2.25rem;
}

.plugin-market-toolbar-hint {
  align-items: center;
  min-inline-size: 0;
  padding-block: 6px;
  padding-inline: 10px;

  span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}

.plugin-market-mode-switch {
  flex-shrink: 0;
}

.plugin-market-mode-button {
  padding-inline: 9px;
}

.plugin-market-list-panel,
.plugin-market-text-panel {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 0.65rem;
  min-block-size: 0;
}

.plugin-market-input {
  flex-shrink: 0;
}

.plugin-market-list-wrap {
  flex: 1;
  min-block-size: 0;
  overflow-y: auto;
}

.plugin-market-repo-list {
  border: 0;
  border-radius: inherit !important;
  background: transparent !important;
  box-shadow: none !important;
}

.plugin-market-repo-item {
  min-block-size: 3.5rem;
}

.plugin-market-repo-title {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  min-inline-size: 0;
}

.plugin-market-repo-name,
.plugin-market-repo-url {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  line-break: anywhere;
  -webkit-line-clamp: 2;
  overflow-wrap: anywhere;
  white-space: normal;
  word-break: break-word;
}

.plugin-market-repo-url {
  line-height: 1.4;
}

.plugin-market-repo-index {
  flex: 0 0 auto;
  color: rgba(var(--v-theme-on-surface), 0.48);
  font-size: 0.8125rem;
  font-variant-numeric: tabular-nums;
  inline-size: 1.75rem;
}

.plugin-market-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-block-size: 14rem;
}

.plugin-market-textarea-field {
  flex: 1;
  min-block-size: 0;

  :deep(.v-input__control),
  :deep(.v-field),
  :deep(.v-field__field) {
    block-size: 100%;
  }

  :deep(.v-field) {
    border: 1px solid transparent;
    border-radius: 10px !important;
    background-color: var(--mp-surface-recessed) !important;
    box-shadow: none !important;
    transition:
      border-color 0.16s var(--mp-motion-ease-standard),
      background-color 0.16s var(--mp-motion-ease-standard);
  }

  :deep(.v-field:hover) {
    background-color: var(--mp-tile-hover-bg) !important;
  }

  :deep(.v-field--focused) {
    border-color: rgba(var(--v-theme-primary), 0.55) !important;
    background-color: rgb(var(--v-theme-surface)) !important;
  }

  :deep(textarea) {
    block-size: 100%;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace;
    font-size: 0.8125rem;
    line-height: 1.6;
    overflow-y: auto;
    padding-block: 0.75rem;
    white-space: pre-wrap;
    word-break: break-word;
  }
}

.plugin-market-text-hint {
  flex: 0 0 auto;
  color: rgba(var(--v-theme-on-surface), 0.62);
  font-size: 0.8125rem;
  line-height: 1.4;
  padding-inline: 4px;
}

.plugin-market-invalid-alert {
  min-inline-size: 0;
}

@media (width <= 600px) {
  .plugin-market-dialog-card {
    block-size: 100dvh;
    max-block-size: none;
  }

  .plugin-market-card-item {
    padding-block: 0.75rem 0.625rem;
    padding-inline: 1rem 3rem;
  }

  .plugin-market-dialog-body {
    gap: 0.625rem;
    padding-block: 0.75rem !important;
    padding-inline: 1rem !important;
  }

  .plugin-market-toolbar {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
  }

  .plugin-market-mode-switch {
    flex: 0 0 auto;
  }

  .plugin-market-toolbar-hint {
    flex: 1 1 auto;
  }

  .plugin-market-list-panel,
  .plugin-market-text-panel {
    gap: 0.625rem;
  }

  .plugin-market-list-wrap {
    min-block-size: 0;
  }

  .plugin-market-empty {
    min-block-size: 10rem;
  }
}
</style>
