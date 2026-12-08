<!-- eslint-disable sonarjs/no-duplicate-string -->
<script lang="ts" setup>
import { cloneDeep } from 'lodash-es'
import { useToast } from 'vue-toastification'
import api, { getApiErrorMessage } from '@/api'
import type { ApiResponse, StorageConf, TransferDirectoryConf } from '@/api/types'
import DirectoryCard from '@/components/cards/DirectoryCard.vue'
import StorageCard from '@/components/cards/StorageCard.vue'
import { useI18n } from '@/composables/useChineseText'
import { useTheme } from 'vuetify'
import { storageAttributes } from '@/api/constants'
import { useSilentSettingRefresh } from '@/composables/useSilentSettingRefresh'
import { openSharedDialog } from '@/composables/useSharedDialog'
import { syncStableList } from '@/utils/stableListSync'
import RenameFormatEditor from '@/components/form/RenameFormatEditor.vue'
import { useGlobalSettingsStore } from '@/stores'

const { t } = useI18n()
const { global: globalTheme } = useTheme()
const globalSettingsStore = useGlobalSettingsStore()

function hasVariantTemplateToken(template: string): boolean {
  let cursor = 0
  while (cursor < template.length) {
    const start = template.indexOf('{{', cursor)
    if (start === -1) return false
    const end = template.indexOf('}}', start + 2)
    if (end === -1) return false
    if (/\bvariant\b/.test(template.slice(start + 2, end))) return true
    cursor = end + 2
  }
  return false
}

function syncTvRenameVariantFlag(template: unknown) {
  if (template === null || template === undefined) {
    // 未自定义时后端使用含 {{variant}} 的 Neo 默认模板
    globalSettingsStore.data.TV_RENAME_FORMAT_HAS_VARIANT = true
    return
  }
  if (typeof template !== 'string') return
  const trimmed = template.trim()
  globalSettingsStore.data.TV_RENAME_FORMAT_HAS_VARIANT = trimmed ? hasVariantTemplateToken(trimmed) : true
}

const props = defineProps({
  active: {
    type: Boolean,
    default: true,
  },
})

// 拖拽排序、分类编辑与自定义存储弹窗按需加载，避免设置框架预加载目录页时带上这些交互依赖。
const Draggable = defineAsyncComponent(() => import('vuedraggable').then(module => module.default))
const CategoryEditDialog = defineAsyncComponent(() => import('@/components/dialog/CategoryEditDialog.vue'))
const StorageCustomConfigDialog = defineAsyncComponent(
  () => import('@/components/dialog/StorageCustomConfigDialog.vue'),
)

// 所有下载目录与已落库基线（用于排序/删除失败回滚）
const directories = ref<TransferDirectoryConf[]>([])
const committedDirectories = ref<TransferDirectoryConf[]>([])

// 为目录条目提供不随优先级重排或改名漂移的稳定渲染键，避免删除中间目录时后续卡片卸载重挂。
const directoryKeys = new WeakMap<TransferDirectoryConf, string>()
const draftDirectoryKeys = ref(new Set<string>())
let directoryKeySeed = 0
function getDirectoryKey(directory: TransferDirectoryConf): string {
  const existing = directoryKeys.get(directory)
  if (existing) return existing
  directoryKeySeed += 1
  const nextKey = `dir-${directoryKeySeed}`
  directoryKeys.set(directory, nextKey)
  return nextKey
}

function isDraftDirectory(directory: TransferDirectoryConf): boolean {
  return draftDirectoryKeys.value.has(getDirectoryKey(directory))
}

function markDraftDirectory(directory: TransferDirectoryConf, isDraft: boolean) {
  const key = getDirectoryKey(directory)
  const next = new Set(draftDirectoryKeys.value)
  if (isDraft) next.add(key)
  else next.delete(key)
  draftDirectoryKeys.value = next
}

// 所有存储与已落库基线
const storages = ref<StorageConf[]>([])
const committedStorages = ref<StorageConf[]>([])

// 为存储条目提供不随改名或拖拽漂移的稳定渲染键
const storageKeys = new WeakMap<StorageConf, string>()
let storageKeySeed = 0
function getStorageKey(storage: StorageConf): string {
  const existing = storageKeys.get(storage)
  if (existing) return existing
  storageKeySeed += 1
  const nextKey = `storage-${storageKeySeed}`
  storageKeys.set(storage, nextKey)
  return nextKey
}

// 独立的保存按钮加载锁
const savingStorages = ref(false)
const savingDirectories = ref(false)
const savingOrganize = ref(false)

// 二级分类策略
const mediaCategories = ref<Record<string, unknown>>({})

// 提示框
const $toast = useToast()

// 数据源
const sourceItems = [
  { 'title': 'TheMovieDb', 'value': 'themoviedb' },
  { 'title': '豆瓣', 'value': 'douban' },
  { 'title': 'Bangumi', 'value': 'bangumi' },
  { 'title': 'AniList', 'value': 'anilist' },
]

// 存储选项（排除已添加的）
const storageOptions = computed(() => {
  const existingTypes = storages.value.map(storage => storage.type)
  return storageAttributes
    .filter(item => !existingTypes.includes(item.type))
    .map(item => ({
      title: t(`storage.${item.type}`),
      value: item.type,
    }))
})

// 系统设置
interface DirectorySystemSettings {
  Basic: {
    SCRAP_SOURCE: string
    MOVIE_RENAME_FORMAT: string | null
    TV_RENAME_FORMAT: string | null
  }
}

const SystemSettings = ref<DirectorySystemSettings>({
  Basic: {
    SCRAP_SOURCE: 'themoviedb',
    MOVIE_RENAME_FORMAT: null,
    TV_RENAME_FORMAT: null,
  },
})

// 挂载型本地盘删除空目录开关
const mountedLocalDiskDeleteEmptyDirs = ref(true)
const mountedLocalDiskDeleteEmptyDirsKey = 'MountedLocalDiskDeleteEmptyDirs'

// 重命名缺参时按需 MediaInfo 本地探测开关（默认关闭）
const transferMediaInfoProbe = ref(false)
const transferMediaInfoProbeKey = 'TransferMediaInfoProbe'

// 分区已保存快照，用于在静默刷新或存储子弹窗回写时保护未保存编辑
const savedStoragesSnapshot = ref('')
const savedDirectoriesSnapshot = ref('')
const savedOrganizeSnapshot = ref('')

function computeStoragesSnapshot() {
  return JSON.stringify(storages.value)
}

function computeDirectoriesSnapshot() {
  return JSON.stringify(directories.value)
}

function computeOrganizeSnapshot() {
  return JSON.stringify({
    systemSettings: SystemSettings.value,
    mountedLocalDiskDeleteEmptyDirs: mountedLocalDiskDeleteEmptyDirs.value,
    transferMediaInfoProbe: transferMediaInfoProbe.value,
  })
}

const isStoragesDirty = computed(
  () => Boolean(savedStoragesSnapshot.value) && computeStoragesSnapshot() !== savedStoragesSnapshot.value,
)
const isDirectoriesDirty = computed(
  () => Boolean(savedDirectoriesSnapshot.value) && computeDirectoriesSnapshot() !== savedDirectoriesSnapshot.value,
)
const isOrganizeDirty = computed(
  () => Boolean(savedOrganizeSnapshot.value) && computeOrganizeSnapshot() !== savedOrganizeSnapshot.value,
)
const isDirectoryPageDirty = computed(() => isStoragesDirty.value || isDirectoriesDirty.value || isOrganizeDirty.value)

// 编辑器主题
// Ace 跟随 Vuetify 当前生效主题，auto 模式下也按实际明暗色渲染。
const editorTheme = computed(() => (globalTheme.current.value.dark ? 'github_dark' : 'github_light_default'))

type RenameMediaType = 'movie' | 'tv'
const activeRenameMediaType = ref<RenameMediaType>('movie')

// 打开共享分类编辑弹窗，保存后刷新本页分类配置。
// closeOn 不含 save:进阶页保存原文仅触发 save,弹窗需保持打开;可视化保存由弹窗自身 emit close 关闭。
function openCategoryDialog() {
  openSharedDialog(
    CategoryEditDialog,
    {},
    {
      save: loadMediaCategories,
    },
    { closeOn: ['close', 'update:modelValue'] },
  )
}

const movieRenameFormat = computed({
  get: () => SystemSettings.value.Basic.MOVIE_RENAME_FORMAT ?? '',
  set: (value: string) => {
    SystemSettings.value.Basic.MOVIE_RENAME_FORMAT = value || null
  },
})

const tvRenameFormat = computed({
  get: () => SystemSettings.value.Basic.TV_RENAME_FORMAT ?? '',
  set: (value: string) => {
    SystemSettings.value.Basic.TV_RENAME_FORMAT = value || null
  },
})

const activeRenameFormat = computed({
  get: () => (activeRenameMediaType.value === 'movie' ? movieRenameFormat.value : tvRenameFormat.value),
  set: (value: string) => {
    if (activeRenameMediaType.value === 'movie') movieRenameFormat.value = value
    else tvRenameFormat.value = value
  },
})

// 加载系统设置
async function loadSystemSettings() {
  try {
    const result = (await api.get('system/env')) as unknown as ApiResponse<Record<string, unknown>>
    if (result?.success && result.data) {
      // 将API返回的值赋值给SystemSettings
      for (const sectionKey of Object.keys(SystemSettings.value) as Array<keyof DirectorySystemSettings>) {
        const section = SystemSettings.value[sectionKey] as Record<string, unknown>
        Object.keys(section).forEach((key: string) => {
          if (Object.prototype.hasOwnProperty.call(result.data, key)) {
            section[key] = result.data?.[key]
          }
        })
      }
      if (Object.prototype.hasOwnProperty.call(result.data, 'TV_RENAME_FORMAT')) {
        syncTvRenameVariantFlag(result.data.TV_RENAME_FORMAT)
      }
    }
  } catch (error) {
    console.log(error)
  }
}

// 加载挂载盘空目录清理设置
async function loadMountedLocalDiskDeleteEmptyDirs() {
  try {
    const result: { data?: { value?: boolean | null } } = await api.get(
      `system/setting/${mountedLocalDiskDeleteEmptyDirsKey}`,
    )
    mountedLocalDiskDeleteEmptyDirs.value = result.data?.value ?? true
  } catch (error) {
    console.log(error)
  }
}

// 加载整理缺参 MediaInfo 探测开关设置
async function loadTransferMediaInfoProbe() {
  try {
    const result: { data?: { value?: boolean | null } } = await api.get(`system/setting/${transferMediaInfoProbeKey}`)
    transferMediaInfoProbe.value = Boolean(result.data?.value ?? false)
  } catch (error) {
    console.log(error)
  }
}

// 移动结束：重排优先级并立即保存已落库目录顺序，失败自动回滚
function orderDirectoryCards() {
  directories.value.forEach((item, index) => {
    item.priority = index
  })
}

async function handleDirectoriesReorder(evt?: { oldIndex?: number; newIndex?: number }) {
  orderDirectoryCards()
  if (evt && typeof evt.oldIndex === 'number' && typeof evt.newIndex === 'number' && evt.oldIndex === evt.newIndex) {
    return
  }
  const persistedNext = directories.value
    .filter(item => !isDraftDirectory(item))
    .map((item, idx) => ({ ...cloneDeep(item), priority: idx }))
  const currentOrder = persistedNext.map(item => item.name ?? '').join('\0')
  const committedOrder = committedDirectories.value.map(item => item.name ?? '').join('\0')
  if (currentOrder === committedOrder) return
  const ok = await persistDirectories(persistedNext)
  if (!ok) {
    const drafts = directories.value.filter(item => isDraftDirectory(item))
    syncStableList(directories, [...cloneDeep(committedDirectories.value), ...drafts], {
      keyMap: directoryKeys,
      getStableId: item => item.name ?? '',
    })
    orderDirectoryCards()
  }
}

// 查询存储（管理员设置页使用完整接口以保留 config 凭据，避免脱敏接口丢配置）
async function loadStorages() {
  try {
    const result = (await api.get('system/setting/Storages')) as unknown as ApiResponse<{ value?: StorageConf[] }>

    syncStableList(storages, result?.data?.value ?? [], {
      keyMap: storageKeys,
      getStableId: item => `${item.type ?? ''}:${item.name ?? ''}`,
    })
    committedStorages.value = cloneDeep(storages.value)
  } catch (error) {
    console.log(error)
  }
}

// 持久化存储列表（新增/自定义编辑/删除/拖拽排序均直接落库，不再需要点击外层保存按钮）
async function persistStorages(nextList: StorageConf[]): Promise<boolean> {
  if (savingStorages.value) return false
  savingStorages.value = true
  try {
    const result = (await api.post('system/setting/Storages', nextList)) as unknown as ApiResponse
    if (result?.success) {
      syncStableList(storages, nextList, {
        keyMap: storageKeys,
        getStableId: item => `${item.type ?? ''}:${item.name ?? ''}`,
      })
      committedStorages.value = cloneDeep(storages.value)
      savedStoragesSnapshot.value = computeStoragesSnapshot()
      $toast.success(t('setting.directory.storageSaveSuccess'))
      return true
    }
    $toast.error(result?.message || t('setting.directory.storageSaveFailed'))
    return false
  } catch (error) {
    console.log(error)
    $toast.error(getApiErrorMessage(error) || t('setting.directory.storageSaveFailed'))
    return false
  } finally {
    savingStorages.value = false
  }
}

// 查询目录
async function loadDirectories() {
  try {
    const result = (await api.get('system/setting/public/Directories')) as unknown as ApiResponse<{
      value?: TransferDirectoryConf[]
    }>
    syncStableList(directories, result?.data?.value ?? [], {
      keyMap: directoryKeys,
      getStableId: item => item.name ?? '',
    })
    draftDirectoryKeys.value = new Set()
    committedDirectories.value = cloneDeep(directories.value)
  } catch (error) {
    console.log(error)
  }
}

// 持久化目录列表（单条保存/删除/排序均直接落库）
async function persistDirectories(nextPersistedList: TransferDirectoryConf[]): Promise<boolean> {
  if (savingDirectories.value) return false
  const payload = nextPersistedList.map((item, idx) => ({
    ...cloneDeep(item),
    priority: idx,
  }))
  const names = payload.map(item => item.name?.trim() ?? '')
  if (names.some(name => !name)) {
    $toast.error(t('common.nameRequired'))
    return false
  }
  if (new Set(names).size !== names.length) {
    $toast.error(t('setting.directory.duplicateDirectoryName'))
    return false
  }
  savingDirectories.value = true
  try {
    const result = (await api.post('system/setting/Directories', payload)) as unknown as ApiResponse
    if (result?.success) {
      committedDirectories.value = cloneDeep(payload)
      savedDirectoriesSnapshot.value = JSON.stringify(payload)
      $toast.success(t('setting.directory.directorySaveSuccess'))
      return true
    }
    $toast.error(result?.message || t('setting.directory.directorySaveFailed'))
    return false
  } catch (error) {
    console.log(error)
    $toast.error(getApiErrorMessage(error) || t('setting.directory.directorySaveFailed'))
    return false
  } finally {
    savingDirectories.value = false
  }
}

// 单条目录在卡片内点击保存时直接落库（不提交其他未保存新建草稿）
async function handlePersistDirectory(
  nextDirectory: TransferDirectoryConf,
  original: TransferDirectoryConf,
): Promise<boolean> {
  const targetIndex = directories.value.indexOf(original)
  if (targetIndex === -1) return false
  const nextPersisted: TransferDirectoryConf[] = []
  directories.value.forEach((item, idx) => {
    if (idx === targetIndex) {
      nextPersisted.push(nextDirectory)
    } else if (!isDraftDirectory(item)) {
      nextPersisted.push(item)
    }
  })
  const ok = await persistDirectories(nextPersisted)
  if (ok) {
    const prevKey = getDirectoryKey(original)
    const committedItem: TransferDirectoryConf = {
      ...cloneDeep(nextDirectory),
      priority: targetIndex,
    }
    directoryKeys.set(committedItem, prevKey)
    directories.value[targetIndex] = committedItem
    markDraftDirectory(committedItem, false)
    orderDirectoryCards()
  }
  return ok
}

// 添加媒体库目录：插入一条默认展开的新建草稿，用户在卡片内填完点保存即落库
function addDirectory() {
  let name = `${t('setting.directory.defaultDirName')}${directories.value.length + 1}`
  while (directories.value.some(item => item.name === name)) {
    name = `${t('setting.directory.defaultDirName')}${
      parseInt(name.split(t('setting.directory.defaultDirName'))[1]) + 1
    }`
  }
  const newDirectory: TransferDirectoryConf = {
    name: name,
    storage: 'local',
    download_path: '',
    priority: directories.value.length,
    monitor_type: '',
    media_type: '',
    media_category: '',
    transfer_type: '',
  }
  markDraftDirectory(newDirectory, true)
  directories.value.push(newDirectory)
  orderDirectoryCards()
}

// 取消未保存的新建目录草稿
function cancelNewDirectory(directory: TransferDirectoryConf) {
  const index = directories.value.indexOf(directory)
  if (index > -1) {
    markDraftDirectory(directory, false)
    directories.value.splice(index, 1)
    orderDirectoryCards()
  }
}

// 移除媒体库目录：新建草稿直接丢弃，已落库目录立即保存删除（失败自动回滚）
async function removeDirectory(directory: TransferDirectoryConf) {
  const index = directories.value.indexOf(directory)
  if (index === -1) return
  if (isDraftDirectory(directory)) {
    cancelNewDirectory(directory)
    return
  }
  if (savingDirectories.value) return
  const snapshot = directories.value.slice()
  directories.value.splice(index, 1)
  orderDirectoryCards()
  const persistedRemaining = directories.value.filter(item => !isDraftDirectory(item))
  const ok = await persistDirectories(persistedRemaining)
  if (!ok) {
    directories.value = snapshot
    orderDirectoryCards()
  }
}

// 调用API查询自动分类配置
async function loadMediaCategories() {
  try {
    mediaCategories.value = await api.get('media/category')
  } catch (error) {
    console.log(error)
  }
}

// 新建自定义存储直存回调
async function handleCreateCustomStorage(created: StorageConf): Promise<boolean> {
  const nextType = created.type?.trim() || ''
  const nextName = created.name?.trim() || ''
  if (!nextType || !nextName) {
    $toast.error(t('common.nameRequired'))
    return false
  }
  if (storages.value.some(item => item.type === nextType || item.name === nextName)) {
    $toast.error(t('common.nameExists', { name: nextName }))
    return false
  }
  return persistStorages([...storages.value, { ...created, type: nextType, name: nextName }])
}

// 编辑已有自定义存储直存回调
async function handleUpdateCustomStorage(nextStorage: StorageConf, original: StorageConf): Promise<boolean> {
  const index = storages.value.indexOf(original)
  if (index === -1) return false
  const nextType = nextStorage.type?.trim() || ''
  const nextName = nextStorage.name?.trim() || ''
  if (!nextType || !nextName) {
    $toast.error(t('common.nameRequired'))
    return false
  }
  if (storages.value.some((item, idx) => idx !== index && (item.type === nextType || item.name === nextName))) {
    $toast.error(t('common.nameExists', { name: nextName }))
    return false
  }
  const nextList = [...storages.value]
  const prevKey = getStorageKey(original)
  const updated: StorageConf = { ...nextStorage, type: nextType, name: nextName }
  storageKeys.set(updated, prevKey)
  nextList[index] = updated
  return persistStorages(nextList)
}

// 添加存储：自定义存储直弹配置窗保存落库，预定义存储直接添加并落库（失败自动回滚）
async function addStorage(storageType = 'custom') {
  if (storageType === 'custom') {
    let seq = storages.value.length + 1
    while (storages.value.some(item => item.name === `${t(`storage.${storageType}`)} ${seq}`)) {
      seq += 1
    }
    const name = `${t(`storage.${storageType}`)} ${seq}`

    let typeSeq = seq
    while (storages.value.some(item => item.type === `custom${typeSeq}`)) {
      typeSeq += 1
    }
    const type = `custom${typeSeq}`

    openSharedDialog(
      StorageCustomConfigDialog,
      {
        storage: { name, type, config: {} },
        persist: handleCreateCustomStorage,
      },
      {},
      { closeOn: ['close', 'update:modelValue'] },
    )
    return
  }

  if (savingStorages.value) return
  const name = t(`storage.${storageType}`)
  const snapshot = cloneDeep(storages.value)
  const nextList: StorageConf[] = [
    ...storages.value,
    {
      name,
      type: storageType,
      config: {},
    },
  ]
  storages.value = nextList
  const ok = await persistStorages(nextList)
  if (!ok) {
    syncStableList(storages, snapshot, {
      keyMap: storageKeys,
      getStableId: item => `${item.type ?? ''}:${item.name ?? ''}`,
    })
  }
}

// 移除存储并立即保存，失败自动回滚
async function removeStorage(storage: StorageConf) {
  if (savingStorages.value) return
  const index = storages.value.indexOf(storage)
  if (index === -1) return
  const snapshot = cloneDeep(storages.value)
  const nextList = storages.value.filter((_, idx) => idx !== index)
  storages.value = nextList
  const ok = await persistStorages(nextList)
  if (!ok) {
    syncStableList(storages, snapshot, {
      keyMap: storageKeys,
      getStableId: item => `${item.type ?? ''}:${item.name ?? ''}`,
    })
  }
}

// 拖拽排序存储直接落库，顺序未变不请求，失败自动回滚
async function handleStoragesReorder(evt?: { oldIndex?: number; newIndex?: number }) {
  if (evt && typeof evt.oldIndex === 'number' && typeof evt.newIndex === 'number' && evt.oldIndex === evt.newIndex) {
    return
  }
  const currentOrder = storages.value.map(item => `${item.type}:${item.name}`).join('\0')
  const committedOrder = committedStorages.value.map(item => `${item.type}:${item.name}`).join('\0')
  if (currentOrder === committedOrder) return
  const ok = await persistStorages([...storages.value])
  if (!ok) {
    syncStableList(storages, cloneDeep(committedStorages.value), {
      keyMap: storageKeys,
      getStableId: item => `${item.type ?? ''}:${item.name ?? ''}`,
    })
  }
}

// 预定义存储弹窗完成配置后刷新最新存储列表与空间信息
async function handleStorageConfigured() {
  await loadStorages()
  savedStoragesSnapshot.value = computeStoragesSnapshot()
}

// 保存设置
async function saveSystemSettings(value: Record<string, unknown>) {
  if (savingOrganize.value) return
  savingOrganize.value = true
  try {
    // 响应拦截器返回业务响应体，并行组合前需收窄 Axios 的静态返回类型。
    const [envResult, mountedDiskResult, mediaInfoProbeResult] = await Promise.all([
      api.post('system/env', value) as unknown as Promise<ApiResponse>,
      api.post(
        `system/setting/${mountedLocalDiskDeleteEmptyDirsKey}`,
        mountedLocalDiskDeleteEmptyDirs.value,
      ) as unknown as Promise<ApiResponse>,
      api.post(
        `system/setting/${transferMediaInfoProbeKey}`,
        transferMediaInfoProbe.value,
      ) as unknown as Promise<ApiResponse>,
    ])
    if (envResult?.success && mountedDiskResult?.success && mediaInfoProbeResult?.success) {
      if (Object.prototype.hasOwnProperty.call(value, 'TV_RENAME_FORMAT')) {
        syncTvRenameVariantFlag(value.TV_RENAME_FORMAT)
      }
      savedOrganizeSnapshot.value = computeOrganizeSnapshot()
      $toast.success(t('setting.directory.organizeSaveSuccess'))
    } else $toast.error(t('setting.directory.organizeSaveFailed'))
  } catch (error) {
    console.log(error)
    $toast.error(getApiErrorMessage(error) || t('setting.directory.organizeSaveFailed'))
  } finally {
    savingOrganize.value = false
  }
}

async function loadPageData() {
  await Promise.all([
    loadDirectories(),
    loadStorages(),
    loadMediaCategories(),
    loadSystemSettings(),
    loadMountedLocalDiskDeleteEmptyDirs(),
    loadTransferMediaInfoProbe(),
  ])
  savedStoragesSnapshot.value = computeStoragesSnapshot()
  savedDirectoriesSnapshot.value = computeDirectoriesSnapshot()
  savedOrganizeSnapshot.value = computeOrganizeSnapshot()
}

// 加载数据
onMounted(() => {
  loadPageData()
})

useSilentSettingRefresh(
  async () => {
    if (savingStorages.value || savingDirectories.value || savingOrganize.value) return
    await loadPageData()
  },
  {
    active: computed(() => props.active),
    isDirty: isDirectoryPageDirty,
  },
)
</script>

<template>
  <div class="mp-setting-stack">
    <VCard id="sec-dir-storage" class="mp-setting-card">
      <VCardItem>
        <template #prepend>
          <div class="mp-setting-card__icon mp-setting-card__icon--info">
            <VIcon icon="mdi-harddisk" size="18" />
          </div>
        </template>
        <VCardTitle class="d-flex align-center gap-2">
          <span>{{ t('setting.directory.storage') }}</span>
          <span v-if="storages.length > 0" class="mp-count-pill">{{ storages.length }}</span>
        </VCardTitle>
        <VCardSubtitle>{{ t('setting.directory.storageDesc') }}</VCardSubtitle>
        <template #append>
          <VBtn size="small" color="secondary" variant="tonal" rounded="lg" prepend-icon="mdi-plus">
            添加存储
            <VMenu activator="parent" close-on-content-click>
              <VList>
                <VListItem v-for="item in storageOptions" :key="item.value" @click="addStorage(item.value)">
                  <VListItemTitle>{{ item.title }}</VListItemTitle>
                </VListItem>
                <VListItem @click="addStorage('custom')">
                  <VListItemTitle>{{ t('storage.custom') }}</VListItemTitle>
                </VListItem>
              </VList>
            </VMenu>
          </VBtn>
        </template>
      </VCardItem>
      <VCardText>
        <Draggable
          v-if="storages.length"
          v-model="storages"
          handle=".cursor-move"
          :item-key="getStorageKey"
          tag="div"
          :component-data="{ 'class': 'grid gap-3 grid-app-card' }"
          @end="handleStoragesReorder"
        >
          <template #item="{ element }">
            <StorageCard
              :storage="element"
              :persist-custom="handleUpdateCustomStorage"
              @close="removeStorage(element)"
              @done="handleStorageConfigured"
            />
          </template>
        </Draggable>
        <div v-else class="mp-empty-hint">
          <VIcon icon="mdi-harddisk" size="16" class="mp-empty-hint__icon" />
          <span>暂未添加存储，可点击右上角「添加存储」新增配置</span>
        </div>
      </VCardText>
    </VCard>

    <VCard id="sec-dir-library" class="mp-setting-card">
      <VCardItem>
        <template #prepend>
          <div class="mp-setting-card__icon mp-setting-card__icon--primary">
            <VIcon icon="mdi-folder-multiple-outline" size="18" />
          </div>
        </template>
        <VCardTitle class="d-flex align-center gap-2">
          <span>{{ t('setting.directory.directory') }}</span>
          <span v-if="directories.length > 0" class="mp-count-pill">{{ directories.length }}</span>
        </VCardTitle>
        <VCardSubtitle>{{ t('setting.directory.directoryDesc') }}</VCardSubtitle>
        <template #append>
          <div class="d-flex flex-wrap align-center justify-end gap-2">
            <VBtn
              size="small"
              color="primary"
              variant="tonal"
              rounded="lg"
              prepend-icon="mdi-shape-plus"
              @click="openCategoryDialog"
            >
              {{ t('setting.category.title') }}
            </VBtn>
            <VBtn
              size="small"
              color="secondary"
              variant="tonal"
              rounded="lg"
              prepend-icon="mdi-plus"
              @click="addDirectory"
            >
              添加目录
            </VBtn>
          </div>
        </template>
      </VCardItem>
      <VCardText>
        <Draggable
          v-if="directories.length"
          v-model="directories"
          handle=".cursor-move"
          :item-key="getDirectoryKey"
          tag="div"
          @end="handleDirectoriesReorder"
          :component-data="{ 'class': 'directory-list' }"
        >
          <template #item="{ element, index }">
            <DirectoryCard
              :directory="element"
              :index="index"
              :default-expanded="isDraftDirectory(element)"
              :is-new="isDraftDirectory(element)"
              :persist="handlePersistDirectory"
              :categories="mediaCategories"
              :storages="storages"
              @cancel="cancelNewDirectory(element)"
              @close="removeDirectory(element)"
            />
          </template>
        </Draggable>
        <div v-else class="mp-empty-hint">
          <VIcon icon="mdi-folder-outline" size="16" class="mp-empty-hint__icon" />
          <span>暂未添加目录，可点击右上角「添加目录」新增配置</span>
        </div>
      </VCardText>
    </VCard>

    <VCard id="sec-dir-organize" class="mp-setting-card">
      <VCardItem>
        <template #prepend>
          <div class="mp-setting-card__icon mp-setting-card__icon--success">
            <VIcon icon="mdi-file-tree-outline" size="18" />
          </div>
        </template>
        <VCardTitle>{{ t('setting.directory.organizeAndScrap') }}</VCardTitle>
        <VCardSubtitle>{{ t('setting.directory.organizeAndScrapDesc') }}</VCardSubtitle>
        <template #append>
          <VBtn
            type="button"
            size="small"
            color="primary"
            variant="tonal"
            rounded="lg"
            prepend-icon="mdi-content-save-outline"
            :loading="savingOrganize"
            :disabled="savingOrganize"
            class="px-4 text-no-wrap"
            @click="saveSystemSettings(SystemSettings.Basic)"
          >
            {{ t('common.save') }}
          </VBtn>
        </template>
      </VCardItem>
      <VCardText>
        <VForm @submit.prevent="saveSystemSettings(SystemSettings.Basic)">
          <VRow align="start">
            <VCol cols="12" md="6">
              <VSelect
                v-model="SystemSettings.Basic.SCRAP_SOURCE"
                :items="sourceItems"
                :label="t('setting.directory.scrapSource')"
                :hint="t('setting.directory.scrapSourceHint')"
                prepend-inner-icon="mdi-database"
              />
            </VCol>
            <VCol cols="12" md="6">
              <div class="mp-switch-card" :title="t('setting.directory.mountedLocalDiskDeleteEmptyDirsHint')">
                <VSwitch
                  v-model="mountedLocalDiskDeleteEmptyDirs"
                  :label="t('setting.directory.mountedLocalDiskDeleteEmptyDirs')"
                  :hint="t('setting.directory.mountedLocalDiskDeleteEmptyDirsHint')"
                  color="primary"
                  density="compact"
                  inset
                />
              </div>
            </VCol>
            <VCol cols="12" md="6">
              <div class="mp-switch-card" :title="t('setting.directory.transferMediaInfoProbeHint')">
                <VSwitch
                  v-model="transferMediaInfoProbe"
                  :label="t('setting.directory.transferMediaInfoProbe')"
                  :hint="t('setting.directory.transferMediaInfoProbeHint')"
                  color="primary"
                  density="compact"
                  inset
                />
              </div>
            </VCol>
            <VCol cols="12">
              <VDivider class="my-2" />
              <div class="rename-format-section-head">
                <div class="rename-format-section-title">{{ t('renameFormat.sectionTitle') }}</div>
                <div class="rename-format-section-desc">{{ t('renameFormat.sectionDesc') }}</div>
              </div>
              <RenameFormatEditor
                v-model="activeRenameFormat"
                :media-type="activeRenameMediaType"
                :editor-theme="editorTheme"
              >
                <template #toolbar>
                  <div
                    class="mp-segmented rename-format-media-segmented"
                    role="tablist"
                    :aria-label="t('renameFormat.sectionTitle')"
                  >
                    <button
                      type="button"
                      role="tab"
                      :aria-selected="activeRenameMediaType === 'movie'"
                      class="mp-segmented__btn"
                      :class="{ 'is-active': activeRenameMediaType === 'movie' }"
                      @click="activeRenameMediaType = 'movie'"
                    >
                      <VIcon icon="mdi-movie-open-outline" size="15" />
                      <span>{{ t('mediaType.movie') }}</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      :aria-selected="activeRenameMediaType === 'tv'"
                      class="mp-segmented__btn"
                      :class="{ 'is-active': activeRenameMediaType === 'tv' }"
                      @click="activeRenameMediaType = 'tv'"
                    >
                      <VIcon icon="mdi-television" size="15" />
                      <span>{{ t('mediaType.tv') }}</span>
                    </button>
                  </div>
                </template>
              </RenameFormatEditor>
            </VCol>
          </VRow>
        </VForm>
      </VCardText>
    </VCard>
  </div>
</template>

<style scoped>
.directory-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.rename-format-section-head {
  margin-block: 10px 13px;
}

.rename-format-section-title {
  color: rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity));
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.4;
}

.rename-format-section-desc {
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  font-size: 12px;
  margin-block-start: 2px;
}

@media (width <= 600px) {
  .rename-format-media-segmented {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    inline-size: 100%;
  }

  .rename-format-media-segmented .mp-segmented__btn {
    inline-size: 100%;
  }
}
</style>
