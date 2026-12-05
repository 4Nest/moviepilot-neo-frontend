<script lang="ts" setup>
import type { PropType } from 'vue'
import type { FileItem } from '@/api/types'
import { useDisplay } from 'vuetify'
import type { AxiosRequestConfig, AxiosInstance } from 'axios'
import { useI18n } from '@/composables/useChineseText'
import { useAvailableHeight } from '@/composables/useAvailableHeight'
import { isWindowsDrivePath, normalizeDirectoryPath } from './types'

// 国际化
const { t } = useI18n()

const display = useDisplay()

type TreeRow =
  | { type: 'root'; key: string; level: number }
  | { type: 'loading'; key: string; path: string; level: number }
  | { type: 'directory'; key: string; dir: FileItem; level: number }

// 计算列表可用高度（与右侧子工具栏 + 列头 + 列表总高一致）
const { availableHeight } = useAvailableHeight(106, 360)

// 输入参数
const props = defineProps({
  storage: {
    type: String,
    required: true,
  },
  currentPath: {
    type: String,
    default: '/',
  },
  items: {
    type: Array as PropType<FileItem[]>,
    default: () => [],
  },
  endpoints: Object,
  // Axios 实例是可调用函数，运行时 prop 类型需与其实际形态一致。
  axios: {
    type: Function as PropType<AxiosInstance>,
    required: true,
  },
})

// 对外事件
const emit = defineEmits(['navigate'])

// 树形节点缓存
const treeCache = ref<{ [key: string]: FileItem[] }>({})

// 展开的文件夹
const expandedFolders = ref<string[]>([])

// 是否正在加载
const loading = ref<{ [key: string]: boolean }>({})

// 存储切换代次与路径展开代次，防止慢请求写回或污染当前存储的树缓存
let storageRequestSeed = 0
let pathExpandSeed = 0

// 规范化目录路径：根目录保持 `/`，兼容 Windows 盘符路径不强拼前导 `/`
function normalizeDirPath(path?: string): string {
  if (!path || path === '/') return '/'
  return normalizeDirectoryPath(path) || '/'
}

function normalizeDirItem(item: FileItem): FileItem {
  return {
    ...item,
    path: normalizeDirPath(item.path),
  }
}

// 点击目录
function handleFolderClick(item: FileItem) {
  emit('navigate', normalizeDirItem(item))
}

// 切换文件夹展开状态
async function toggleFolder(rawPath: string) {
  const path = normalizeDirPath(rawPath)
  const index = expandedFolders.value.indexOf(path)
  if (index >= 0) {
    // 折叠文件夹
    expandedFolders.value.splice(index, 1)
  } else {
    // 展开文件夹
    expandedFolders.value.push(path)
    // 如果缓存中没有此目录内容，加载它
    if (!treeCache.value[path]) {
      await loadSubdirectories(path)
    }
  }
}

// 判断文件夹是否展开
function isFolderExpanded(rawPath: string) {
  return expandedFolders.value.includes(normalizeDirPath(rawPath))
}

// 渲染文件夹图标
function renderFolderIcon(isExpanded: boolean) {
  if (isExpanded) {
    return 'mdi-folder-open'
  }
  return 'mdi-folder'
}

// 加载子目录
async function loadSubdirectories(rawPath: string) {
  const path = normalizeDirPath(rawPath)
  // 如果已经在加载中或已有缓存，跳过
  if (loading.value[path] || treeCache.value[path]) return

  const requestSeed = storageRequestSeed
  const targetStorage = props.storage
  // 标记为加载中
  loading.value[path] = true

  try {
    // 构建假的文件项以加载目录内容
    const fakeItem: FileItem = {
      storage: targetStorage,
      type: 'dir',
      name: path.split('/').filter(Boolean).pop() || '/',
      path,
    }

    // 调用API加载目录内容
    const url = props.endpoints?.list.url.replace(/{sort}/g, 'name')

    const config: AxiosRequestConfig<FileItem> = {
      url,
      method: props.endpoints?.list.method || 'get',
      data: fakeItem,
    }

    const result = await props.axios?.request(config)
    if (requestSeed !== storageRequestSeed || targetStorage !== props.storage) return
    if (result && Array.isArray(result)) {
      // 过滤出目录项并统一目录路径格式
      const dirs = result.filter(item => item.type === 'dir').map(normalizeDirItem)

      // 缓存目录内容
      treeCache.value[path] = dirs
    }
  } catch (error) {
    console.error('加载目录失败:', path, error)
  } finally {
    // 取消加载状态
    if (requestSeed === storageRequestSeed && targetStorage === props.storage) {
      loading.value[path] = false
    }
  }
}

// 初始加载根目录
async function loadRootDirectories() {
  await loadSubdirectories('/')
}

// 监听存储切换，清空缓存并重新加载新存储的根目录
watch(
  () => props.storage,
  async (newStorage, oldStorage) => {
    if (!newStorage || newStorage === oldStorage) return
    storageRequestSeed++
    pathExpandSeed++
    treeCache.value = {}
    expandedFolders.value = []
    loading.value = {}
    await loadRootDirectories()
  },
)

// 监听当前路径变化，自动展开当前路径及所有父级目录
watch(
  () => props.currentPath,
  async newPath => {
    if (!newPath) return
    const seed = storageRequestSeed
    const expandSeed = ++pathExpandSeed
    const targetStorage = props.storage
    const normalizedPath = normalizeDirPath(newPath)

    // 如果当前路径不是根目录，自动展开父目录
    if (normalizedPath !== '/') {
      const parts = normalizedPath.split('/').filter(Boolean)
      const isWinDrive = isWindowsDrivePath(normalizedPath)
      let currentPath = isWinDrive ? '' : '/'

      // 确保根目录已加载
      if (!treeCache.value['/']) {
        await loadSubdirectories('/')
        if (seed !== storageRequestSeed || expandSeed !== pathExpandSeed || targetStorage !== props.storage) return
      }

      // 展开并加载到当前路径的所有父级目录（统一以 `/` 结尾，兼容 Windows 盘符）
      const ancestorParts = parts.slice(0, -1)
      for (const part of ancestorParts) {
        currentPath += `${part}/`

        // 如果该父级路径未展开，则展开它
        if (!expandedFolders.value.includes(currentPath)) {
          expandedFolders.value.push(currentPath)
        }

        // 确保父级子目录已加载
        if (!treeCache.value[currentPath]) {
          await loadSubdirectories(currentPath)
          if (seed !== storageRequestSeed || expandSeed !== pathExpandSeed || targetStorage !== props.storage) return
        }
      }
    }
  },
  { immediate: true },
)

// 监听目录变化，缓存当前目录的内容
watch(
  () => props.items,
  (newItems, oldItems) => {
    if (newItems) {
      if (oldItems === undefined && newItems.length === 0) return
      // 若列表中携带与当前存储不一致的旧项（切存储过渡态），跳过避免串写新存储缓存
      if (newItems.some(item => item.storage && item.storage !== props.storage)) return
      // 过滤出目录项并统一目录路径格式
      const dirs = newItems.filter(item => item.type === 'dir').map(normalizeDirItem)

      // 缓存当前目录内容
      treeCache.value[normalizeDirPath(props.currentPath)] = dirs
    }
  },
  { immediate: true },
)

// 是否为移动端
const isMobile = computed(() => {
  return display.smAndDown.value
})

// 可用的根目录列表
const rootDirectories = computed(() => {
  return treeCache.value['/'] || []
})

// 只生成当前可见的目录行，避免折叠/隐藏节点继续留在 DOM 中
const visibleTreeRows = computed<TreeRow[]>(() => {
  const rows: TreeRow[] = [{ type: 'root', key: 'root', level: 0 }]

  if (loading.value['/']) {
    rows.push({ type: 'loading', key: 'loading:/', path: '/', level: 0 })
    return rows
  }

  rootDirectories.value.forEach(dir => addVisibleDirectoryRows(dir, 0, rows))

  return rows
})

function addVisibleDirectoryRows(dir: FileItem, level: number, rows: TreeRow[]) {
  const path = dir.path || ''

  rows.push({
    type: 'directory',
    key: path || `${level}:${dir.name}`,
    dir,
    level,
  })

  if (!path || !isFolderExpanded(path)) {
    return
  }

  if (loading.value[path]) {
    rows.push({
      type: 'loading',
      key: `loading:${path}`,
      path,
      level: level + 1,
    })
    return
  }

  treeCache.value[path]?.forEach(child => addVisibleDirectoryRows(child, level + 1, rows))
}

function getTreeRowStyle(level: number) {
  return {
    paddingInlineStart: level > 0 ? `${8 + level * 14}px` : undefined,
  }
}

// 组件挂载时初始加载
onMounted(async () => {
  await loadRootDirectories()
})
</script>

<template>
  <aside v-if="!isMobile" class="file-navigator" :style="{ blockSize: `${availableHeight}px` }">
    <VVirtualScroll :items="visibleTreeRows" :item-height="32" class="tree-container">
      <template #default="{ item }">
        <div
          v-if="item.type === 'root'"
          :key="item.key"
          class="tree-item root-item"
          :class="{ 'active': normalizeDirPath(currentPath) === '/' }"
          @click="
            handleFolderClick({
              storage: storage,
              type: 'dir',
              name: '/',
              path: '/',
            })
          "
        >
          <div class="folder-content">
            <VIcon icon="mdi-folder-home-outline" size="17" class="tree-folder-icon tree-folder-icon--root me-2" />
            <span class="folder-name">{{ t('file.rootDirectory') }}</span>
          </div>
        </div>

        <div
          v-else-if="item.type === 'loading'"
          :key="item.key"
          class="tree-loading"
          :style="getTreeRowStyle(item.level)"
        >
          <VProgressCircular indeterminate size="13" width="2" color="primary" class="me-2" />
          <span class="text-caption">
            {{ item.path === '/' ? t('file.loadingDirectoryStructure') : t('common.loading') }}
          </span>
        </div>

        <div
          v-else
          :key="item.key"
          class="tree-item"
          :class="{ 'active': normalizeDirPath(currentPath) === normalizeDirPath(item.dir.path) }"
          :style="getTreeRowStyle(item.level)"
        >
          <div class="folder-toggle" @click.stop="toggleFolder(item.dir.path || '')">
            <VProgressCircular v-if="loading[item.dir.path || '']" indeterminate size="13" width="2" color="primary" />
            <VIcon
              v-else
              size="15"
              class="folder-toggle__icon"
              :icon="isFolderExpanded(item.dir.path || '') ? 'mdi-chevron-down' : 'mdi-chevron-right'"
            />
          </div>
          <div class="folder-content" @click.stop="handleFolderClick(item.dir)">
            <VIcon
              size="17"
              :icon="renderFolderIcon(isFolderExpanded(item.dir.path || ''))"
              class="tree-folder-icon me-1"
            />
            <span class="folder-name" :title="item.dir.name">
              {{ item.dir.name }}
            </span>
          </div>
        </div>
      </template>
    </VVirtualScroll>
  </aside>
</template>

<style lang="scss" scoped>
.file-navigator {
  display: flex;
  overflow: hidden;
  flex-direction: column;
  flex-shrink: 0;
  border-inline-end: 1px solid var(--mp-hairline);
  background: var(--mp-surface-recessed);
  block-size: 100%;
  inline-size: 240px;
  padding-block: 6px;
}

.tree-container {
  flex: 1;
  min-block-size: 0;
}

.tree-item {
  display: flex;
  box-sizing: border-box;
  align-items: center;
  margin-block: 1px;
  margin-inline: 6px;
  padding-inline: 6px 8px;
  border-radius: 6px;
  block-size: 30px;
  color: rgba(var(--v-theme-on-surface), 0.78);
  cursor: pointer;
  font-size: 13px;
  transition:
    background-color 0.14s ease,
    color 0.14s ease;

  &:hover {
    background-color: rgba(var(--v-theme-on-surface), 0.05);
    color: rgb(var(--v-theme-on-surface));
  }

  &.active {
    background-color: var(--mp-nav-pill-active-bg, rgba(var(--v-theme-on-surface), 0.08));
    color: rgb(var(--v-theme-on-surface));
    font-weight: 600;
  }
}

.folder-toggle {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  border-radius: 4px;
  block-size: 20px;
  color: rgba(var(--v-theme-on-surface), 0.48);
  inline-size: 20px;
  margin-inline-end: 2px;

  &:hover {
    background: rgba(var(--v-theme-on-surface), 0.06);
    color: rgb(var(--v-theme-on-surface));
  }
}

.folder-content {
  display: flex;
  overflow: hidden;
  flex: 1 1 auto;
  align-items: center;
  block-size: 100%;
  gap: 4px;
  min-inline-size: 0;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tree-folder-icon {
  flex-shrink: 0;
  color: rgba(var(--v-theme-warning), 0.82);
}

.tree-folder-icon--root {
  color: rgba(var(--v-theme-on-surface), 0.68);
}

.tree-item.active .tree-folder-icon {
  color: rgb(var(--v-theme-warning));
}

.tree-item.active .tree-folder-icon--root {
  color: rgb(var(--v-theme-on-surface));
}

.root-item {
  font-weight: 500;
  padding-inline-start: 10px;
}

.folder-name {
  overflow: hidden;
  flex: 1 1 auto;
  min-inline-size: 0;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tree-loading {
  display: flex;
  align-items: center;
  block-size: 30px;
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  margin-inline: 6px;
  padding-inline: 10px;
}
</style>
