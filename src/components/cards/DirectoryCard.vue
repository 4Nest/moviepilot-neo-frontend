<script lang="ts" setup>
import { cloneDeep } from 'lodash-es'
import type { StorageConf, TransferDirectoryConf } from '@/api/types'
import api from '@/api'
import { nextTick } from 'vue'
import { useToast } from 'vue-toastification'
import { useI18n } from '@/composables/useChineseText'
import { storageRemoteDict } from '@/api/constants'

// 国际化与提示
const { t } = useI18n()
const $toast = useToast()

// 输入参数
const props = defineProps({
  type: String, // download/library
  directory: {
    type: Object as PropType<TransferDirectoryConf>,
    required: true, // 必填参数
  },
  index: {
    type: Number,
    default: undefined,
  },
  defaultExpanded: {
    type: Boolean,
    default: false,
  },
  // 是否为尚未落库的新建草稿目录
  isNew: {
    type: Boolean,
    default: false,
  },
  // 异步直存回调：提供时编辑在卡片内直接保存落库，不再需要外层保存按钮
  persist: {
    type: Function as PropType<
      (nextDirectory: TransferDirectoryConf, original: TransferDirectoryConf) => Promise<boolean> | boolean
    >,
    default: undefined,
  },
  categories: {
    type: Object as PropType<{ [key: string]: any }>,
    required: true,
  },
  storages: {
    type: Array as PropType<StorageConf[]>,
    required: true,
  },
  width: String,
  height: String,
})

// 卡片是否折叠状态（新增目录默认展开，已保存目录默认收起为高密度流水线行）
const isCollapsed = ref(!props.defaultExpanded)
const saving = ref(false)
// 启用直存模式时仅修改本地草稿副本，避免未保存改动污染父级数据
const localDraft = ref<TransferDirectoryConf>(cloneDeep(props.directory))
const activeDir = computed(() => (props.persist ? localDraft.value : props.directory))
const hasUnsavedChanges = computed(
  () => Boolean(props.persist) && (props.isNew || JSON.stringify(localDraft.value) !== JSON.stringify(props.directory)),
)

watch(
  () => props.directory,
  next => {
    if (props.persist && isCollapsed.value) {
      localDraft.value = cloneDeep(next)
    }
  },
  { deep: true },
)

// 类型下拉字典
const typeItems = computed(() => [
  { title: t('common.all'), value: '' },
  { title: t('mediaType.movie'), value: '电影' },
  { title: t('mediaType.tv'), value: '电视剧' },
])

// 计算资源存储字典（整理方式为下载器时不能为远程存储）
const resourceStorageOptions = computed(() => {
  return props.storages
    .filter(item => !storageRemoteDict[item.type] || activeDir.value.monitor_type !== 'downloader')
    .map(item => ({
      title: item.name,
      value: item.type,
    }))
})

// 存储字典
const libraryStorageOptions = computed(() => {
  return props.storages.map(item => ({
    title: item.name,
    value: item.type,
  }))
})

// 自动整理方式下拉字典
const transferSourceItems = computed(() => [
  { title: t('directory.noTransfer'), value: '' },
  { title: t('directory.downloaderMonitor'), value: 'downloader' },
  { title: t('directory.directoryMonitor'), value: 'monitor' },
  { title: t('directory.manualTransfer'), value: 'manual' },
])

// 常见整理方式兜底文案，防止未加载字典前展示裸英文键
const TRANSFER_TYPE_LABELS: Record<string, string> = {
  copy: '复制',
  link: '硬链接',
  move: '移动',
  rclone_copy: 'Rclone 复制',
  rclone_move: 'Rclone 移动',
  softlink: '软链接',
}

// 匹配优先级序号（来自列表顺序或 directory.priority）
const displayOrder = computed<number | null>(() => {
  if (typeof props.index === 'number' && props.index >= 0) return props.index + 1
  if (typeof activeDir.value.priority === 'number' && activeDir.value.priority >= 0) {
    return activeDir.value.priority + 1
  }
  return null
})

function resolveStorageName(storageType?: string | null): string {
  if (!storageType) return ''
  const matched = props.storages.find(item => item.type === storageType)
  return matched?.name || storageType
}

// 媒体范围徽标文案（如「全部」「电影」「电视剧 · 动画」）
const mediaScopeLabel = computed(() => {
  const mtype = activeDir.value.media_type?.trim()
  const category = activeDir.value.media_category?.trim()
  if (mtype && category) return `${mtype} · ${category}`
  return category || mtype || t('common.all')
})

// 源存储 / 目标存储展示名
const sourceStorageLabel = computed(() => resolveStorageName(activeDir.value.storage))
const libraryStorageLabel = computed(() => resolveStorageName(activeDir.value.library_storage))

// 是否开启了整理目标
const hasTransferPipeline = computed(() => Boolean(activeDir.value.monitor_type))

// 监控 / 整理模式状态摘要
const monitorModeLabel = computed(() => {
  const matched = transferSourceItems.value.find(item => item.value === (activeDir.value.monitor_type || ''))
  return matched?.title || t('directory.noTransfer')
})

const transferTypeLabel = computed(() => {
  const key = activeDir.value.transfer_type || ''
  if (!key) return ''
  const fromDict = transferTypeItems.value.find(item => item.value === key)?.title
  return fromDict || TRANSFER_TYPE_LABELS[key] || key
})

// 监控模式下拉字典
const MonitorModeItems = computed(() => [
  { title: t('directory.performanceMode'), value: 'fast' },
  { title: t('directory.compatibilityMode'), value: 'compatibility' },
])

// 整理方式下拉字典
const transferTypeItems = ref<{ title: string; value: string }[]>([])

// 整理方式请求代次令牌，防止快速切换存储时旧请求慢返回覆盖新下拉字典
let transferTypeRequestSeed = 0
let isUnmounted = false

// 调用API查询支持的整理方式
async function loadTransferTypeItems() {
  const requestSeed = ++transferTypeRequestSeed
  const targetStorage = activeDir.value.storage
  const targetLibraryStorage = activeDir.value.library_storage
  // 参数不全时不查询并清空旧候选列表
  if (!targetLibraryStorage || !targetStorage) {
    transferTypeItems.value = []
    return
  }
  try {
    // 并行查询下载存储与媒体库存储支持的整理方法
    const [storage_res, library_storage_res] = await Promise.all([
      api.get(`storage/transtype/${encodeURIComponent(targetStorage)}`),
      api.get(`storage/transtype/${encodeURIComponent(targetLibraryStorage)}`),
    ])
    if (isUnmounted || requestSeed !== transferTypeRequestSeed) return
    const storage_transtype = (storage_res as any)?.transtype
    const library_storage_transtype = (library_storage_res as any)?.transtype
    // 为空终止
    if (!library_storage_transtype || !storage_transtype) {
      transferTypeItems.value = []
      return
    }
    // 取交集
    const transtype: { [key: string]: string } = {}
    Object.keys(storage_transtype).forEach(key => {
      if (key in library_storage_transtype) {
        transtype[key] = storage_transtype[key]
      }
    })
    // 非空时设置整理方式下拉字典
    if (transtype && Object.keys(transtype).length > 0) {
      transferTypeItems.value = Object.keys(transtype).map(key => ({
        title: transtype[key],
        value: key,
      }))
      // 如果整理方式下拉字典不为空，且当前值不在新的transferTypeItems里，则设置整理方式为第一个
      if (
        transferTypeItems.value.length > 0 &&
        !transferTypeItems.value.find(item => item.value === activeDir.value.transfer_type)
      ) {
        nextTick(() => {
          if (isUnmounted || requestSeed !== transferTypeRequestSeed) return
          if (transferTypeItems.value.length > 0) {
            activeDir.value.transfer_type = transferTypeItems.value[0].value
          }
        })
      }
      // 如果整理方式下拉字典为空，清空整理方式
      if (transferTypeItems.value.length === 0) {
        activeDir.value.transfer_type = ''
      }
    } else {
      // 无可用整理方式，清除已选值
      transferTypeItems.value = []
      activeDir.value.transfer_type = ''
    }
  } catch (e) {
    if (isUnmounted || requestSeed !== transferTypeRequestSeed) return
    console.log(e)
  }
}

onUnmounted(() => {
  isUnmounted = true
  transferTypeRequestSeed += 1
})

// 整理方式无数据提示
const computedNoDataText = computed(() => {
  if (!activeDir.value.library_storage && !activeDir.value.storage) {
    return t('directory.pleaseSelectStorage')
  } else if (!activeDir.value.library_storage) {
    return t('directory.pleaseSelectLibraryStorage')
  } else if (!activeDir.value.storage) {
    return t('directory.pleaseSelectDownloadStorage')
  } else {
    return t('directory.noSupportedTransferType')
  }
})

// 覆盖模式下拉字典
const overwriteModeItems = computed(() => [
  { title: t('directory.never'), value: 'never' },
  { title: t('directory.always'), value: 'always' },
  { title: t('directory.byFileSize'), value: 'size' },
  { title: t('directory.keepLatestOnly'), value: 'latest' },
])

// 定义触发的自定义事件
const emit = defineEmits(['close', 'cancel', 'changed', 'update:modelValue'])

// 按钮点击
function onClose() {
  emit('close')
}

function toggleCollapsed() {
  isCollapsed.value = !isCollapsed.value
}

// 取消卡片内编辑：新建草稿直接放弃，已有目录还原本地修改并收起
function handleCancel() {
  if (saving.value) return
  if (props.isNew) {
    emit('cancel')
    return
  }
  localDraft.value = cloneDeep(props.directory)
  isCollapsed.value = true
}

// 直接保存单条目录改动并收起卡片
async function handleSave() {
  if (!props.persist || saving.value) return
  const trimmedName = localDraft.value.name?.trim() ?? ''
  if (!trimmedName) {
    $toast.error(t('common.nameRequired'))
    return
  }
  localDraft.value.name = trimmedName
  saving.value = true
  try {
    const nextSnapshot = cloneDeep(localDraft.value)
    const ok = await props.persist(nextSnapshot, props.directory)
    if (ok !== false) {
      localDraft.value = nextSnapshot
      isCollapsed.value = true
    }
  } finally {
    saving.value = false
  }
}

// 根据选中的媒体类型，获取对应的媒体类别
const getCategories = computed(() => {
  const default_value = [{ title: t('common.all'), value: '' }]
  if (!props.categories || !props.categories[activeDir.value?.media_type ?? '']) return default_value
  return default_value.concat(props.categories[activeDir.value.media_type ?? ''])
})

const showDownloadSubfolderSwitches = computed(
  () =>
    !activeDir.value.media_type ||
    activeDir.value.media_type === '' ||
    !activeDir.value.media_category ||
    activeDir.value.media_category === '',
)

// 监听 资源存储与媒体库储存 变化，重新加载整理方式下拉字典
watch(
  [() => activeDir.value.library_storage, () => activeDir.value.storage],
  ([newLibraryStorage, newStorage], [oldLibraryStorage, oldStorage]) => {
    if (newLibraryStorage !== oldLibraryStorage || newStorage !== oldStorage) {
      loadTransferTypeItems()
    }
  },
  { immediate: true },
)

// 媒体类别和类型变更非空时，将按类型分类和按类别分类置为false
watch(
  [() => activeDir.value.media_type, () => activeDir.value.media_category],
  ([newMediaType, newMediaCategory], [oldMediaType, oldMediaCategory]) => {
    if (newMediaType && newMediaType !== oldMediaType) {
      activeDir.value.download_type_folder = false
      activeDir.value.library_type_folder = false
    }
    if (newMediaCategory && newMediaCategory !== oldMediaCategory) {
      activeDir.value.download_category_folder = false
      activeDir.value.library_category_folder = false
    }
  },
)

// 监听monitor_type变化，如果为downloader则设置为本地
watch(
  () => activeDir.value.monitor_type,
  newMonitorType => {
    if (newMonitorType === 'downloader') {
      activeDir.value.storage = 'local'
    }
  },
)
</script>

<template>
  <VCard
    v-bind="$attrs"
    variant="flat"
    class="directory-card"
    :class="{ 'is-expanded': !isCollapsed }"
    :width="props.width"
    :height="props.height"
  >
    <!-- 顶部流水线概览行：拖拽序位 + 目录身份 + 源→目标路径流向 + 运行状态与操作 -->
    <div
      class="directory-card__summary-row"
      role="button"
      tabindex="0"
      :aria-expanded="!isCollapsed"
      @click="toggleCollapsed"
      @keydown.enter.prevent="toggleCollapsed"
      @keydown.space.prevent="toggleCollapsed"
    >
      <!-- 左侧：拖拽手柄、匹配顺序号、文件夹底座、名称与范围标签 -->
      <div class="directory-card__identity">
        <span
          class="directory-card__drag cursor-move"
          :title="t('directory.dragReorder')"
          :aria-label="t('directory.dragReorder')"
          @click.stop
        >
          <VIcon class="cursor-move" icon="mdi-drag-vertical" size="17" />
        </span>

        <span v-if="displayOrder !== null" class="directory-card__order" :title="`匹配顺序 #${displayOrder}`">
          {{ displayOrder }}
        </span>

        <span class="directory-card__icon-badge" :class="{ 'is-active': !isCollapsed }">
          <VIcon :icon="isCollapsed ? 'mdi-folder-outline' : 'mdi-folder-open-outline'" size="17" />
        </span>

        <div class="directory-card__title-group">
          <span class="directory-card__name" :title="activeDir.name || '未命名目录'">
            {{ activeDir.name || '未命名目录' }}
          </span>
          <span class="directory-card__scope-chip">{{ mediaScopeLabel }}</span>
          <span v-if="isCollapsed && hasUnsavedChanges" class="directory-card__unsaved-chip">未保存</span>
        </div>
      </div>

      <!-- 中段：清晰源目录 → 目标目录流水线路径带 -->
      <div class="directory-card__pipeline">
        <div
          class="directory-card__endpoint"
          :class="{ 'is-empty': !activeDir.download_path }"
          :title="activeDir.download_path || '未配置资源目录'"
        >
          <span v-if="sourceStorageLabel" class="directory-card__storage-tag">{{ sourceStorageLabel }}</span>
          <span class="directory-card__path">
            {{ activeDir.download_path || '未配置资源目录' }}
          </span>
        </div>

        <template v-if="hasTransferPipeline">
          <VIcon icon="mdi-arrow-right" size="14" class="directory-card__arrow" />
          <div
            class="directory-card__endpoint"
            :class="{ 'is-empty': !activeDir.library_path }"
            :title="activeDir.library_path || '未配置媒体库目录'"
          >
            <span v-if="libraryStorageLabel" class="directory-card__storage-tag">{{ libraryStorageLabel }}</span>
            <span class="directory-card__path">
              {{ activeDir.library_path || '未配置媒体库目录' }}
            </span>
          </div>
        </template>
      </div>

      <!-- 右侧：整理模式语义胶囊 -->
      <div class="directory-card__status-badges" @click.stop>
        <span class="directory-card__mode-badge" :class="hasTransferPipeline ? 'is-enabled' : 'is-passive'">
          {{ monitorModeLabel }}
          <template v-if="hasTransferPipeline && transferTypeLabel"> · {{ transferTypeLabel }}</template>
        </span>
      </div>

      <!-- 尾部：展开/收起与删除操作 -->
      <div class="directory-card__actions" @click.stop>
        <VBtn
          variant="text"
          color="default"
          icon
          class="directory-card__action-btn"
          :title="isCollapsed ? t('directory.expandConfig') : t('directory.collapseConfig')"
          :aria-label="isCollapsed ? t('directory.expandConfig') : t('directory.collapseConfig')"
          @click.stop="toggleCollapsed"
        >
          <VIcon
            icon="mdi-chevron-down"
            size="18"
            class="directory-card__chevron"
            :class="{ 'is-rotated': !isCollapsed }"
          />
        </VBtn>
        <VBtn
          variant="text"
          color="default"
          icon
          class="directory-card__action-btn directory-card__action-btn--delete"
          :title="t('common.delete')"
          :aria-label="t('common.delete')"
          @click.stop="onClose"
        >
          <VIcon icon="mdi-close" size="17" />
        </VBtn>
      </div>
    </div>

    <!-- 展开态：别名编辑条 + 左右双列对称流水线表单 -->
    <VCardText v-if="!isCollapsed" class="directory-card__body">
      <VForm @submit.prevent="() => {}">
        <!-- 别名编辑行 -->
        <div class="directory-card__alias-bar">
          <VTextField
            v-model="activeDir.name"
            variant="solo-filled"
            flat
            density="compact"
            hide-details="auto"
            :rules="[(v: string) => Boolean(v?.trim()) || t('common.nameRequired')]"
            :label="t('directory.alias')"
            class="directory-card__alias-input"
          />
          <span class="directory-card__alias-tip"> 拖拽左侧手柄调整匹配顺序，按从上到下优先命中 </span>
        </div>

        <!-- 双列流向配置面板：左下载源 / 右入库整理 -->
        <div class="directory-card__columns">
          <!-- 第一小节：资源下载目录 -->
          <div class="directory-card__section mp-well">
            <div class="directory-card__section-head">
              <VIcon icon="mdi-tray-arrow-down" size="15" class="directory-card__section-icon" />
              <span>{{ t('directory.downloadSection') }}</span>
            </div>

            <VRow class="directory-card__form-row">
              <VCol cols="12" sm="6">
                <VAutocomplete
                  v-model="activeDir.media_type"
                  variant="solo-filled"
                  flat
                  density="compact"
                  hide-details="auto"
                  :items="typeItems"
                  :label="t('directory.mediaType')"
                  @update:modelValue="activeDir.media_category = ''"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VAutocomplete
                  v-model="activeDir.media_category"
                  variant="solo-filled"
                  flat
                  density="compact"
                  hide-details="auto"
                  :items="getCategories"
                  :label="t('directory.mediaCategory')"
                />
              </VCol>
              <VCol cols="12" sm="4">
                <VAutocomplete
                  v-model="activeDir.storage"
                  variant="solo-filled"
                  flat
                  density="compact"
                  hide-details="auto"
                  :items="resourceStorageOptions"
                  :label="t('directory.resourceStorage')"
                />
              </VCol>
              <VCol cols="12" sm="8">
                <VPathField
                  v-model="activeDir.download_path"
                  :storage="activeDir.storage"
                  variant="solo-filled"
                  flat
                  density="compact"
                  hide-details="auto"
                  :label="t('directory.resourceDirectory')"
                />
              </VCol>
            </VRow>

            <div v-if="showDownloadSubfolderSwitches" class="directory-card__switch-box mt-3">
              <VSwitch
                v-if="!activeDir.media_type || activeDir.media_type === ''"
                v-model="activeDir.download_type_folder"
                :label="t('directory.sortByType')"
                color="primary"
                density="compact"
                hide-details
                inset
              />
              <VSwitch
                v-if="!activeDir.media_category || activeDir.media_category === ''"
                v-model="activeDir.download_category_folder"
                :label="t('directory.sortByCategory')"
                color="primary"
                density="compact"
                hide-details
                inset
              />
            </div>
          </div>

          <!-- 第二小节：媒体库入库与整理 -->
          <div class="directory-card__section mp-well">
            <div class="directory-card__section-head">
              <VIcon icon="mdi-folder-sync-outline" size="15" class="directory-card__section-icon" />
              <span>{{ t('directory.librarySection') }}</span>
            </div>

            <VRow class="directory-card__form-row">
              <VCol cols="12" :sm="activeDir.monitor_type === 'monitor' ? 6 : 12">
                <VSelect
                  v-model="activeDir.monitor_type"
                  variant="solo-filled"
                  flat
                  density="compact"
                  hide-details="auto"
                  :items="transferSourceItems"
                  :label="t('directory.autoTransfer')"
                />
              </VCol>
              <VCol v-if="activeDir.monitor_type === 'monitor'" cols="12" sm="6">
                <VSelect
                  v-model="activeDir.monitor_mode"
                  variant="solo-filled"
                  flat
                  density="compact"
                  hide-details="auto"
                  :items="MonitorModeItems"
                  :label="t('directory.monitorMode')"
                />
              </VCol>

              <template v-if="activeDir.monitor_type">
                <VCol cols="12" sm="4">
                  <VAutocomplete
                    v-model="activeDir.library_storage"
                    variant="solo-filled"
                    flat
                    density="compact"
                    hide-details="auto"
                    :items="libraryStorageOptions"
                    :label="t('directory.libraryStorage')"
                  />
                </VCol>
                <VCol cols="12" sm="8">
                  <VPathField
                    v-model="activeDir.library_path"
                    :storage="activeDir.library_storage"
                    variant="solo-filled"
                    flat
                    density="compact"
                    hide-details="auto"
                    :label="t('directory.libraryDirectory')"
                  />
                </VCol>
                <VCol cols="12" sm="6">
                  <VSelect
                    v-model="activeDir.transfer_type"
                    variant="solo-filled"
                    flat
                    density="compact"
                    hide-details="auto"
                    :items="transferTypeItems"
                    :label="t('directory.transferType')"
                    :no-data-text="computedNoDataText"
                  />
                </VCol>
                <VCol cols="12" sm="6">
                  <VSelect
                    v-model="activeDir.overwrite_mode"
                    variant="solo-filled"
                    flat
                    density="compact"
                    hide-details="auto"
                    :items="overwriteModeItems"
                    :label="t('directory.overwriteMode')"
                  />
                </VCol>
              </template>
            </VRow>

            <div v-if="activeDir.monitor_type" class="directory-card__switch-box mt-3">
              <VSwitch
                v-if="!activeDir.media_type || activeDir.media_type === ''"
                v-model="activeDir.library_type_folder"
                :label="t('directory.sortByType')"
                color="primary"
                density="compact"
                hide-details
                inset
              />
              <VSwitch
                v-if="!activeDir.media_category || activeDir.media_category === ''"
                v-model="activeDir.library_category_folder"
                :label="t('directory.sortByCategory')"
                color="primary"
                density="compact"
                hide-details
                inset
              />
              <VSwitch
                v-model="activeDir.renaming"
                :label="t('directory.smartRename')"
                color="primary"
                density="compact"
                hide-details
                inset
              />
              <VSwitch
                v-model="activeDir.scraping"
                :label="t('directory.scrapingMetadata')"
                color="primary"
                density="compact"
                hide-details
                inset
              />
              <VSwitch
                v-model="activeDir.notify"
                :label="t('directory.sendNotification')"
                color="primary"
                density="compact"
                hide-details
                inset
              />
            </div>

            <div v-else class="mp-inline-note directory-card__no-transfer-note">
              <VIcon icon="mdi-information-outline" size="15" />
              <span>当前仅作下载目录使用，不会自动整理入库</span>
            </div>
          </div>
        </div>

        <div v-if="props.persist" class="directory-card__editor-actions">
          <VBtn color="default" variant="text" size="small" :disabled="saving" @click="handleCancel">
            {{ t('common.cancel') }}
          </VBtn>
          <VBtn
            color="primary"
            variant="flat"
            size="small"
            rounded="lg"
            class="px-4"
            :loading="saving"
            :disabled="saving"
            @click="handleSave"
          >
            {{ t('common.save') }}
          </VBtn>
        </div>
      </VForm>
    </VCardText>
  </VCard>
</template>

<style scoped>
.directory-card {
  border: 1px solid transparent;
  border-radius: 10px !important;
  background-color: var(--mp-surface-recessed) !important;
  box-shadow: none !important;
  transition:
    border-color 0.16s var(--mp-motion-ease-standard),
    background-color 0.16s var(--mp-motion-ease-standard);
}

.directory-card:hover {
  background-color: var(--mp-tile-hover-bg) !important;
}

.directory-card.is-expanded {
  border-color: var(--mp-tile-selected-border);
  background-color: rgba(var(--v-theme-on-surface), 0.022) !important;
}

.directory-card :deep(.v-field) {
  border: 1px solid transparent;
  border-radius: var(--app-field-radius);
  background-color: var(--mp-field-bg);
  box-shadow: none;
  transition:
    border-color 0.16s var(--mp-motion-ease-standard),
    background-color 0.16s var(--mp-motion-ease-standard);
}

.directory-card :deep(.v-field:hover) {
  background-color: var(--mp-field-hover-bg);
}

.directory-card :deep(.v-field--focused) {
  border-color: rgba(var(--v-theme-primary), 0.55);
  background-color: rgb(var(--v-theme-surface));
}

.directory-card :deep(.v-field__outline) {
  display: none;
}

/* ===== 顶部全宽流水线概览行 ===== */
.directory-card__summary-row {
  display: grid;
  align-items: center;
  padding: 11px 12px 11px 10px;
  cursor: pointer;
  gap: 8px 12px;
  grid-template-areas: 'identity pipeline status actions';
  grid-template-columns: minmax(220px, 256px) minmax(0, 1fr) auto auto;
  outline: none;
}

.directory-card__summary-row:focus-visible {
  border-radius: 9px;
  outline: 2px solid rgba(var(--v-theme-primary), 0.55);
  outline-offset: -2px;
}

.directory-card__identity {
  grid-area: identity;
  display: flex;
  align-items: center;
  gap: 8px;
  min-inline-size: 0;
}

.directory-card__drag {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  block-size: 26px;
  color: rgba(var(--v-theme-on-surface), 0.38);
  inline-size: 20px;
  transition: color 0.14s ease;
}

.directory-card__drag:hover {
  color: rgba(var(--v-theme-on-surface), 0.8);
}

.directory-card__order {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  background: rgba(var(--v-theme-on-surface), 0.06);
  block-size: 22px;
  color: rgba(var(--v-theme-on-surface), 0.66);
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  inline-size: 22px;
}

.directory-card__icon-badge {
  display: inline-flex;
  flex: 0 0 32px;
  align-items: center;
  justify-content: center;
  border-radius: 8px;
  background: var(--mp-tile-bg);
  block-size: 32px;
  color: rgba(var(--v-theme-on-surface), 0.72);
  inline-size: 32px;
  transition:
    background-color 0.16s ease,
    color 0.16s ease;
}

.directory-card__icon-badge.is-active {
  background: rgba(var(--v-theme-primary), 0.12);
  color: rgb(var(--v-theme-primary));
}

.directory-card__title-group {
  display: flex;
  align-items: center;
  gap: 7px;
  min-inline-size: 0;
}

.directory-card__name {
  overflow: hidden;
  color: rgb(var(--v-theme-on-surface));
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.35;
  max-inline-size: 180px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.directory-card__scope-chip {
  flex-shrink: 0;
  border-radius: 5px;
  background: rgba(var(--v-theme-on-surface), 0.07);
  color: rgba(var(--v-theme-on-surface), 0.74);
  font-size: 11px;
  font-weight: 500;
  line-height: 1.3;
  padding-block: 2px;
  padding-inline: 6px;
  white-space: nowrap;
}

.directory-card__unsaved-chip {
  flex-shrink: 0;
  border-radius: 5px;
  background: rgba(var(--v-theme-warning), 0.14);
  color: rgb(var(--v-theme-warning));
  font-size: 11px;
  font-weight: 500;
  line-height: 1.3;
  padding-block: 2px;
  padding-inline: 6px;
  white-space: nowrap;
}

/* 中间源→目标路径流向带 */
.directory-card__pipeline {
  grid-area: pipeline;
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 8px;
  min-inline-size: 0;
}

.directory-card__endpoint {
  display: inline-flex;
  flex: 0 1 auto;
  align-items: center;
  overflow: hidden;
  border-radius: 7px;
  background: rgba(var(--v-theme-on-surface), 0.045);
  gap: 6px;
  max-inline-size: 100%;
  min-inline-size: 0;
  padding-block: 4px;
  padding-inline: 8px;
}

.directory-card__endpoint.is-empty {
  background: transparent;
  padding-inline: 2px;
}

.directory-card__storage-tag {
  flex-shrink: 0;
  border-radius: 4px;
  background: rgba(var(--v-theme-on-surface), 0.08);
  color: rgba(var(--v-theme-on-surface), 0.68);
  font-size: 11px;
  font-weight: 500;
  line-height: 1.25;
  padding-block: 1px;
  padding-inline: 5px;
  white-space: nowrap;
}

.directory-card__path {
  overflow: hidden;
  color: rgba(var(--v-theme-on-surface), 0.86);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.directory-card__endpoint.is-empty .directory-card__path {
  color: rgba(var(--v-theme-on-surface), 0.44);
  font-family: inherit;
}

.directory-card__arrow {
  flex-shrink: 0;
  color: rgba(var(--v-theme-primary), 0.72);
}

/* 右侧状态胶囊与操作按钮 */
.directory-card__status-badges {
  grid-area: status;
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
}

.directory-card__mode-badge {
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1.3;
  padding-block: 3px;
  padding-inline: 9px;
  white-space: nowrap;
}

.directory-card__mode-badge.is-enabled {
  background: rgba(var(--v-theme-primary), 0.11);
  color: rgb(var(--v-theme-primary));
}

.directory-card__mode-badge.is-passive {
  background: rgba(var(--v-theme-on-surface), 0.06);
  color: rgba(var(--v-theme-on-surface), 0.58);
}

.directory-card__actions {
  grid-area: actions;
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 2px;
}

.directory-card__action-btn {
  padding: 0 !important;
  border-radius: 7px !important;
  block-size: 28px !important;
  color: rgba(var(--v-theme-on-surface), 0.56) !important;
  inline-size: 28px !important;
  min-inline-size: 28px !important;
}

.directory-card__action-btn:hover {
  background: rgba(var(--v-theme-on-surface), 0.07) !important;
  color: rgb(var(--v-theme-on-surface)) !important;
}

.directory-card__action-btn--delete:hover {
  background: rgba(var(--v-theme-error), 0.12) !important;
  color: rgb(var(--v-theme-error)) !important;
}

.directory-card__chevron {
  transition: transform 0.18s var(--mp-motion-ease-standard);
}

.directory-card__chevron.is-rotated {
  transform: rotate(180deg);
}

/* ===== 展开态编辑区 ===== */
.directory-card__body {
  padding: 14px !important;
  border-block-start: 1px solid var(--mp-hairline);
}

.directory-card__alias-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 14px;
  margin-block-end: 12px;
}

.directory-card__alias-input {
  flex: 1 1 240px;
  max-inline-size: 360px;
}

.directory-card__alias-tip {
  color: rgba(var(--v-theme-on-surface), 0.52);
  font-size: 12px;
  line-height: 1.4;
}

.directory-card__columns {
  display: grid;
  align-items: stretch;
  gap: 12px;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.directory-card__section {
  display: flex;
  flex-direction: column;
  padding: 13px 14px 14px;
}

.directory-card__section-head {
  display: flex;
  align-items: center;
  color: rgba(var(--v-theme-on-surface), 0.78);
  font-size: 12.5px;
  font-weight: 600;
  gap: 6px;
  margin-block-end: 12px;
}

.directory-card__section-icon {
  color: rgba(var(--v-theme-on-surface), 0.56);
}

.directory-card__form-row {
  flex: 0 0 auto;
  align-content: flex-start;
  row-gap: 4px;
}

.directory-card__switch-box {
  display: grid;
  padding-block: 10px 2px;
  padding-inline: 2px;
  border-block-start: 1px solid var(--mp-hairline);
  gap: 6px 14px;
  grid-template-columns: repeat(auto-fill, minmax(136px, 1fr));
  margin-block-start: 10px;
}

.directory-card__switch-box :deep(.v-selection-control) {
  min-block-size: 24px;
}

.directory-card__switch-box :deep(.v-label) {
  font-size: 12.5px;
}

.directory-card__no-transfer-note {
  align-items: center;
  margin-block-start: 12px;
}

.directory-card__editor-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  margin-block-start: 12px;
  padding-block-start: 10px;
  border-block-start: 1px solid var(--mp-hairline);
}

/* ===== 响应式自适应 ===== */
@media (width <= 1080px) {
  .directory-card__summary-row {
    grid-template-areas:
      'identity status actions'
      'pipeline pipeline pipeline';
    grid-template-columns: minmax(0, 1fr) auto auto;
    row-gap: 8px;
  }

  .directory-card__pipeline {
    flex-wrap: wrap;
    padding-inline-start: 28px;
  }
}

@media (width <= 880px) {
  .directory-card__columns {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (width <= 600px) {
  .directory-card__summary-row {
    padding: 10px;
    grid-template-areas:
      'identity actions'
      'pipeline pipeline'
      'status status';
    grid-template-columns: minmax(0, 1fr) auto;
    row-gap: 8px;
  }

  .directory-card__pipeline {
    flex-direction: column;
    align-items: stretch;
    gap: 4px;
    padding-inline-start: 0;
  }

  .directory-card__endpoint {
    inline-size: 100%;
  }

  .directory-card__arrow {
    align-self: flex-start;
    margin-inline-start: 10px;
    transform: rotate(90deg);
  }

  .directory-card__status-badges {
    justify-content: flex-start;
  }

  .directory-card__alias-input {
    max-inline-size: 100%;
  }
}
</style>
