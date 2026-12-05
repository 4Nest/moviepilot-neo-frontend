<script lang="ts" setup>
import { useToast } from 'vue-toastification'
import { useConfirm } from '@/composables/useConfirm'
import api from '@/api'
import type { ApiResponse, Plugin, PluginRating } from '@/api/types'
import { getLogoUrl } from '@/utils/imageUtils'
import { openSafeExternalUrl, sanitizeHttpUrl } from '@/utils/safeUrl'
import { usePluginCardAccent } from '@/composables/usePluginCardAccent'
import { formatDownloadCount } from '@/@core/utils/formatters'
import { useDisplay } from 'vuetify'
import { useI18n } from '@/composables/useChineseText'
import { openSharedDialog } from '@/composables/useSharedDialog'
import { usePluginSidebarNavStore } from '@/stores/pluginSidebarNav'

// 插件日志面板只有点击“查看日志”时才需要，延后加载可减轻插件列表首屏。
const PluginConfigDialog = defineAsyncComponent(() => import('../dialog/PluginConfigDialog.vue'))
const PluginDataDialog = defineAsyncComponent(() => import('../dialog/PluginDataDialog.vue'))
const ProgressDialog = defineAsyncComponent(() => import('../dialog/ProgressDialog.vue'))
const PluginCloneDialog = defineAsyncComponent(() => import('../dialog/PluginCloneDialog.vue'))
const PluginLogDialog = defineAsyncComponent(() => import('../dialog/PluginLogDialog.vue'))
const PluginMarketDetailDialog = defineAsyncComponent(() => import('../dialog/PluginMarketDetailDialog.vue'))
const PluginVersionHistoryDialog = defineAsyncComponent(() => import('../dialog/PluginVersionHistoryDialog.vue'))

// 输入参数
const props = defineProps({
  plugin: Object as PropType<Plugin>,
  count: Number, // 下载次数
  action: Boolean, // 动作标识
  width: String,
  height: String,
  sortable: {
    type: Boolean,
    default: false,
  },
})

// 定义触发的自定义事件
const emit = defineEmits(['remove', 'save', 'actionDone', 'rating'])

// 多语言
const { t } = useI18n()

const hasCardRating = computed(() => (props.plugin?.rating_count || 0) > 0)
const hasCardStatus = computed(() => Boolean(props.plugin?.has_update) || hasCardRating.value)
const cardRatingValue = computed(() => Number(props.plugin?.average_rating || 0).toFixed(1))
const cardRatingSummary = computed(() =>
  t('plugin.ratingSummary', {
    rating: cardRatingValue.value,
    count: props.plugin?.rating_count || 0,
  }),
)

// 显示器宽度
const display = useDisplay()

const { accentStyle, imageRef, resetAccentColor, updateAccentColor } = usePluginCardAccent()

// 提示框
const $toast = useToast()

const pluginSidebarNavStore = usePluginSidebarNavStore()

// 确认框
const createConfirm = useConfirm()

// 菜单显示状态
const menuVisible = ref(false)

// 用户头像是否加载完成
const isAvatarLoaded = ref(false)

// 图片是否加载失败
const imageLoadError = ref(false)

let progressDialogController: ReturnType<typeof openSharedDialog> | null = null
let cloneDialogController: ReturnType<typeof openSharedDialog> | null = null
let marketDetailDialogController: ReturnType<typeof openSharedDialog> | null = null
let versionHistoryDialogController: ReturnType<typeof openSharedDialog> | null = null

/** 打开插件操作进度弹窗，插件卡片自身不再持有进度弹窗实例。 */
function showPluginProgress(text: string) {
  progressDialogController?.close()
  progressDialogController = openSharedDialog(ProgressDialog, { text }, {}, { closeOn: false })
}

/** 关闭当前插件操作进度弹窗。 */
function closePluginProgress() {
  progressDialogController?.close()
  progressDialogController = null
}

// 监听动作标识，如为true则打开详情
watch(
  () => props.action,
  (newAction, oldAction) => {
    if (newAction && !oldAction) {
      openPluginDetail()
      emit('actionDone')
    }
  },
)

// 图片加载完成
async function imageLoaded() {
  await updateAccentColor()
}

function imageFailed() {
  imageLoadError.value = true
  resetAccentColor()
}

// 显示更新日志
function showUpdateHistory(showUpdateAction: boolean = false) {
  versionHistoryDialogController?.close()
  versionHistoryDialogController = openSharedDialog(
    PluginVersionHistoryDialog,
    { plugin: props.plugin, showUpdateAction },
    { update: updatePlugin },
    { closeOn: ['close', 'update:modelValue'] },
  )
}

// 调用API卸载插件
async function uninstallPlugin() {
  const isConfirmed = await createConfirm({
    title: t('common.confirm'),
    content: t('plugin.confirmUninstall', { name: props.plugin?.plugin_name }),
  })

  if (!isConfirmed) return

  showPluginProgress(t('plugin.uninstalling', { name: props.plugin?.plugin_name }))
  try {
    const result: ApiResponse<unknown> = await api.delete(`plugin/${props.plugin?.id}`)
    if (result.success) {
      $toast.success(t('plugin.uninstallSuccess', { name: props.plugin?.plugin_name }))

      emit('remove', props.plugin?.id)
      // 生命周期成功后刷新动态导航。
      void pluginSidebarNavStore.ensureSidebarNav(true)
    } else {
      $toast.error(
        t('plugin.uninstallFailed', {
          name: props.plugin?.plugin_name,
          message: result.message,
        }),
      )
    }
  } catch (error) {
    $toast.error(
      t('plugin.uninstallFailed', {
        name: props.plugin?.plugin_name,
        message: t('common.serverConnectionFailed'),
      }),
    )
    console.error(error)
  } finally {
    closePluginProgress()
  }
}

// 显示插件数据
async function showPluginInfo() {
  openSharedDialog(
    PluginDataDialog,
    { plugin: props.plugin },
    {
      switch: showPluginConfig,
    },
    { closeOn: ['close', 'switch'] },
  )
}

// 显示插件配置
async function showPluginConfig() {
  openSharedDialog(
    PluginConfigDialog,
    { plugin: props.plugin },
    {
      save: configDone,
      switch: showPluginInfo,
    },
    { closeOn: ['close', 'save', 'switch'] },
  )
}

// 计算图标路径
const iconPath: Ref<string> = computed(() => {
  if (imageLoadError.value) return getLogoUrl('plugin')
  // 如果是网络图片则使用代理后返回
  if (props.plugin?.plugin_icon?.startsWith('http'))
    return `${import.meta.env.VITE_API_BASE_URL}system/img/1?imgurl=${encodeURIComponent(
      props.plugin?.plugin_icon,
    )}&cache=true`

  return `./plugin_icon/${props.plugin?.plugin_icon}`
})

/** 解析插件作者头像地址，支持从 GitHub 用户主页及仓库地址提取 owner，非法协议或空值时返回空字符串避免无效代理请求。 */
function resolvePluginAuthorAvatarPath(authorUrl?: string): string {
  const safeUrl = sanitizeHttpUrl(authorUrl)
  if (!safeUrl) return ''

  let trimmedEnd = safeUrl.length
  while (trimmedEnd > 0 && safeUrl[trimmedEnd - 1] === '/') {
    trimmedEnd -= 1
  }
  let avatarUrl = `${safeUrl.slice(0, trimmedEnd)}.png`
  try {
    const url = new URL(safeUrl)
    const hostname = url.hostname.toLowerCase()
    if (hostname === 'github.com' || hostname === 'www.github.com') {
      const owner = url.pathname
        .split('/')
        .filter(Boolean)[0]
        ?.replace(/\.png$/i, '')
      if (!owner) return ''
      avatarUrl = `https://github.com/${owner}.png`
    }
  } catch {
    return ''
  }

  return `${import.meta.env.VITE_API_BASE_URL}system/img/1?imgurl=${encodeURIComponent(avatarUrl)}&cache=true`
}

// 经过 http(s): 白名单净化的作者主页链接
const safeAuthorUrl = computed(() => sanitizeHttpUrl(props.plugin?.author_url))

// 插件作者头像路径
const authorPath: Ref<string> = computed(() => resolvePluginAuthorAvatarPath(props.plugin?.author_url))

watch(authorPath, () => {
  isAvatarLoaded.value = false
})

// 重置插件
async function resetPlugin() {
  const isConfirmed = await createConfirm({
    title: t('common.confirm'),
    content: t('plugin.confirmReset', { name: props.plugin?.plugin_name }),
  })

  if (!isConfirmed) return

  try {
    const result: ApiResponse<unknown> = await api.get(`plugin/reset/${props.plugin?.id}`)
    if (result.success) {
      $toast.success(t('plugin.resetSuccess', { name: props.plugin?.plugin_name }))
      emit('save')
      // 生命周期成功后刷新动态导航。
      void pluginSidebarNavStore.ensureSidebarNav(true)
    } else {
      $toast.error(
        t('plugin.resetFailed', {
          name: props.plugin?.plugin_name,
          message: result.message,
        }),
      )
    }
  } catch (error) {
    $toast.error(
      t('plugin.resetFailed', {
        name: props.plugin?.plugin_name,
        message: t('common.serverConnectionFailed'),
      }),
    )
    console.error(error)
  }
}

// 更新插件
async function updatePlugin(releaseVersion?: string, repoUrl?: string) {
  if (!releaseVersion && props.plugin?.system_version_compatible === false) {
    $toast.error(props.plugin?.system_version_message || t('plugin.incompatibleSystemVersion'))
    return
  }

  if (releaseVersion) {
    const isConfirmed = await createConfirm({
      title: t('common.confirm'),
      content: t('plugin.confirmInstallOldRelease', {
        name: props.plugin?.plugin_name,
        version: releaseVersion,
      }),
      confirmText: t('common.confirm'),
    })

    if (!isConfirmed) return
  }

  try {
    showPluginProgress(
      releaseVersion
        ? t('plugin.installing', { name: props.plugin?.plugin_name, version: releaseVersion })
        : t('plugin.updating', { name: props.plugin?.plugin_name }),
    )

    const result: ApiResponse<unknown> = await api.get(`plugin/install/${props.plugin?.id}`, {
      cancelOnNavigation: false,
      params: {
        repo_url: repoUrl || props.plugin?.repo_url,
        release_version: releaseVersion,
        force: true,
      },
    })

    if (result.success) {
      $toast.success(t('plugin.updateSuccess', { name: props.plugin?.plugin_name }))
      versionHistoryDialogController?.close()
      versionHistoryDialogController = null

      emit('save')
      // 生命周期成功后刷新动态导航。
      void pluginSidebarNavStore.ensureSidebarNav(true)
    } else {
      $toast.error(
        t('plugin.updateFailed', {
          name: props.plugin?.plugin_name,
          message: result.message,
        }),
      )
    }
  } catch (error) {
    $toast.error(
      t('plugin.updateFailed', {
        name: props.plugin?.plugin_name,
        message: t('common.serverConnectionFailed'),
      }),
    )
    console.error(error)
  } finally {
    closePluginProgress()
  }
}

/** 将 raw.githubusercontent.com 插件地址转换为可访问的 GitHub 项目主页。 */
function normalizePluginRepoUrl(repoUrl?: string) {
  if (!repoUrl || !repoUrl.includes('raw.githubusercontent.com')) return repoUrl

  try {
    const rawUrl = new URL(repoUrl)
    const [user, repo] = rawUrl.pathname.split('/').filter(Boolean)

    if (user && repo) return `https://github.com/${user}/${repo}`
  } catch (error) {
    console.error(error)
  }

  return repoUrl
}

/** 判断插件当前是否已经有可用的远程项目地址。 */
function hasRemoteRepoUrl(plugin?: Plugin) {
  return Boolean(plugin?.repo_url && !plugin.repo_url.startsWith('local://'))
}

/** 优先解析安全的 http(s) 插件仓库地址，本地插件或缺少/非法仓库地址时回退到安全的作者主页。 */
function resolvePluginPageUrl(plugin?: Plugin): string {
  if (!plugin) return ''

  const safeRepoUrl = hasRemoteRepoUrl(plugin) ? sanitizeHttpUrl(normalizePluginRepoUrl(plugin.repo_url)) : null
  if (safeRepoUrl) return safeRepoUrl

  return sanitizeHttpUrl(plugin.author_url) || ''
}

/** 读取已安装插件的最新市场详情，并保留本地运行状态字段。 */
async function fetchInstalledPluginDetail(force = false) {
  let pluginDetail = props.plugin
  if (!props.plugin?.id) return pluginDetail

  try {
    const historyPlugin: Plugin = await api.get(`plugin/history/${props.plugin.id}`, {
      params: {
        force,
      },
    })
    pluginDetail = { ...(props.plugin || {}), ...(historyPlugin || {}), installed: true } as Plugin
  } catch (error) {
    console.error(error)
  }
  return pluginDetail
}

/** 使用插件市场详情弹窗展示已安装插件信息和评分入口。 */
async function showPluginAbout() {
  // 有更新时强刷市场索引，确保详情弹窗的更新操作使用最新 Release 版本。
  const pluginDetail = await fetchInstalledPluginDetail(Boolean(props.plugin?.has_update))
  if (!pluginDetail) return

  marketDetailDialogController?.close()
  marketDetailDialogController = openSharedDialog(
    PluginMarketDetailDialog,
    {
      plugin: pluginDetail,
      count: props.count,
    },
    {
      install: () => {
        emit('save')
        // 详情弹窗的安装事件只刷新父列表，动态导航由卡片补充同步。
        void pluginSidebarNavStore.ensureSidebarNav(true)
      },
      rating: (pluginRating: PluginRating) => emit('rating', pluginRating),
    },
    { closeOn: ['close', 'install', 'update:modelValue'] },
  )
}

/** 使用单插件查询返回的可信仓库打开主页，统一经过 http(s): 白名单校验与 noopener 防护。 */
async function visitPluginPage() {
  const popup = window.open('about:blank', '_blank')
  if (popup) popup.opener = null

  const pluginDetail = await fetchInstalledPluginDetail()
  const safeRepoUrl = sanitizeHttpUrl(resolvePluginPageUrl(pluginDetail))

  if (safeRepoUrl) {
    if (popup) {
      popup.location.replace(safeRepoUrl)
      return
    }

    openSafeExternalUrl(safeRepoUrl)
    return
  }

  popup?.close()
}

// 打开插件详情
function openPluginDetail() {
  if (props.plugin?.has_page) showPluginInfo()
  else showPluginConfig()
}

function handleCardClick() {
  if (props.sortable) {
    return
  }

  openPluginDetail()
}

// 配置完成
function configDone() {
  emit('save')
}

/** 显示插件分身共享弹窗。 */
function showPluginClone() {
  cloneDialogController?.close()
  cloneDialogController = openSharedDialog(
    PluginCloneDialog,
    { plugin: props.plugin },
    { clone: executePluginClone },
    { closeOn: ['close', 'update:modelValue'] },
  )
}

// 执行插件分身
async function executePluginClone(cloneForm: {
  suffix: string
  name: string
  description: string
  version: string
  icon: string
}) {
  if (!cloneForm.suffix.trim()) {
    $toast.error(t('plugin.suffixRequired'))
    return
  }

  try {
    showPluginProgress(t('plugin.cloning', { name: props.plugin?.plugin_name }))

    const result: ApiResponse<unknown> = await api.post(`plugin/clone/${props.plugin?.id}`, {
      suffix: cloneForm.suffix.trim(),
      name: cloneForm.name.trim(),
      description: cloneForm.description.trim(),
      version: cloneForm.version.trim(),
      icon: cloneForm.icon.trim(),
    })

    if (result.success) {
      $toast.success(t('plugin.cloneSuccess', { name: cloneForm.name }))
      cloneDialogController?.close()
      cloneDialogController = null
      emit('remove')
      // 生命周期成功后刷新动态导航。
      void pluginSidebarNavStore.ensureSidebarNav(true)
    } else {
      $toast.error(t('plugin.cloneFailed', { message: result.message }))
    }
  } catch (error) {
    $toast.error(t('plugin.cloneFailedGeneral'))
    console.error(error)
  } finally {
    closePluginProgress()
  }
}

onUnmounted(() => {
  closePluginProgress()
  cloneDialogController?.close()
  marketDetailDialogController?.close()
  versionHistoryDialogController?.close()
})

// 弹出菜单
const dropdownItems = ref([
  {
    title: t('plugin.about'),
    value: 10,
    show: true,
    props: {
      prependIcon: 'mdi-information-outline',
      click: showPluginAbout,
    },
  },
  {
    title: t('plugin.viewData'),
    value: 1,
    show: props.plugin?.has_page,
    props: {
      prependIcon: 'mdi-information-outline',
      click: showPluginInfo,
    },
  },
  {
    title: t('plugin.settings'),
    value: 2,
    show: true,
    props: {
      prependIcon: 'mdi-cog-outline',
      click: showPluginConfig,
    },
  },
  {
    title: t('plugin.clone'),
    value: 8,
    show: true,
    props: {
      prependIcon: 'mdi-content-copy',
      color: 'info',
      click: showPluginClone,
    },
  },
  {
    title: t('plugin.update'),
    value: 3,
    show: props.plugin?.has_update,
    props: {
      prependIcon: 'mdi-arrow-up-circle-outline',
      color: 'success',
      click: () => showUpdateHistory(true),
    },
  },
  {
    title: t('plugin.reset'),
    value: 4,
    show: true,
    props: {
      prependIcon: 'mdi-cancel',
      color: 'warning',
      click: resetPlugin,
    },
  },
  {
    title: t('plugin.uninstall'),
    value: 5,
    show: true,
    props: {
      prependIcon: 'mdi-trash-can-outline',
      color: 'error',
      click: uninstallPlugin,
    },
  },
  {
    title: t('plugin.versionHistory'),
    value: 9,
    show: !props.plugin?.has_update,
    props: {
      prependIcon: 'mdi-update',
      click: () => showUpdateHistory(false),
    },
  },
  {
    title: t('plugin.viewLogs'),
    value: 6,
    show: true,
    props: {
      prependIcon: 'mdi-file-document-outline',
      click: () => {
        openSharedDialog(PluginLogDialog, { plugin: props.plugin }, {}, { closeOn: ['close', 'update:modelValue'] })
      },
    },
  },
  {
    title: t('plugin.projectHome'),
    value: 7,
    show: true,
    props: {
      prependIcon: 'mdi-github',
      click: visitPluginPage,
    },
  },
])

// 监听插件状态变化
watch(
  () => props.plugin?.has_update,
  newHasUpdate => {
    const updateItemIndex = dropdownItems.value.findIndex(item => item.value === 3)
    if (updateItemIndex !== -1) dropdownItems.value[updateItemIndex].show = newHasUpdate

    const updateHistoryItemIndex = dropdownItems.value.findIndex(item => item.value === 9)
    if (updateHistoryItemIndex !== -1) dropdownItems.value[updateHistoryItemIndex].show = !newHasUpdate
  },
)

// 监听插件窗口状态变化
watch(
  () => props.plugin?.page_open,
  newOpenState => {
    if (newOpenState) openPluginDetail()
  },
  { immediate: true },
)
</script>

<template>
  <div class="h-full">
    <!-- 插件卡片 -->
    <VHover>
      <template #default="hover">
        <!-- Hover 命中区域保持静止，避免卡片上浮后底边反复触发 mouseleave。 -->
        <div v-bind="hover.props" class="plugin-card-hover-area h-full">
          <VCard
            :width="props.width"
            :height="props.height"
            @click="handleCardClick"
            class="plugin-card app-hover-lift-card flex flex-col h-full"
            :class="{
              'app-hover-lift-card--hovering': hover.isHovering && !props.sortable,
              'cursor-move': props.sortable,
            }"
            :style="accentStyle"
            :ripple="!props.sortable"
          >
            <div class="plugin-card__banner flex-grow">
              <div class="plugin-card__header">
                <VCardTitle
                  class="plugin-card__title text-high-emphasis whitespace-nowrap overflow-hidden text-ellipsis"
                  :class="{ 'plugin-card__title--with-status': hasCardStatus }"
                >
                  <VBadge dot inline :color="props.plugin?.state ? 'success' : 'secondary'" />
                  {{ props.plugin?.plugin_name }}
                  <span class="plugin-card__version text-medium-emphasis">v{{ props.plugin?.plugin_version }}</span>
                </VCardTitle>
              </div>
              <div class="plugin-card__main relative flex flex-row items-start justify-between grow">
                <div class="relative flex-1 min-w-0">
                  <div class="plugin-card__desc text-medium-emphasis overflow-hidden line-clamp-3">
                    {{ props.plugin?.plugin_desc }}
                  </div>
                </div>
                <div
                  class="plugin-card__icon-slot relative flex-shrink-0 self-center"
                  :class="{ 'cursor-move': props.sortable && display.mdAndUp.value }"
                >
                  <VAvatar size="42" class="plugin-card__icon-avatar">
                    <VImg
                      ref="imageRef"
                      :src="iconPath"
                      contain
                      class="w-full h-full"
                      @load="imageLoaded"
                      @error="imageFailed"
                    />
                  </VAvatar>
                </div>
              </div>
            </div>
            <VCardText class="plugin-card__footer relative flex items-center justify-between w-full overflow-hidden">
              <div class="flex flex-nowrap items-center w-full pe-8 min-w-0">
                <div class="plugin-card__author flex flex-nowrap max-w-40 items-center">
                  <VImg
                    :src="authorPath"
                    width="18"
                    height="18"
                    max-width="18"
                    max-height="18"
                    class="author-avatar"
                    :class="{ 'author-avatar--loaded': isAvatarLoaded && Boolean(authorPath) }"
                    @load="isAvatarLoaded = true"
                    @error="isAvatarLoaded = false"
                  >
                    <template #default>
                      <VIcon v-if="!isAvatarLoaded || !authorPath" size="14" icon="mdi-github" />
                    </template>
                  </VImg>
                  <span v-if="props.sortable || !safeAuthorUrl" class="overflow-hidden text-ellipsis whitespace-nowrap">
                    {{ props.plugin?.plugin_author }}
                  </span>
                  <a
                    v-else
                    :href="safeAuthorUrl"
                    target="_blank"
                    rel="noopener noreferrer"
                    @click.stop
                    class="overflow-hidden text-ellipsis whitespace-nowrap"
                  >
                    {{ props.plugin?.plugin_author }}
                  </a>
                </div>
                <span v-if="props.count" class="plugin-card__downloads ms-2.5 flex-shrink-0 inline-flex items-center">
                  <VIcon size="13" icon="mdi-download" class="me-0.5" />
                  <span>{{ formatDownloadCount(props.count) }}</span>
                </span>
              </div>
              <div v-if="!props.sortable" class="plugin-card__menu-wrap">
                <IconBtn class="plugin-card__menu-btn" @click.stop>
                  <VIcon icon="mdi-dots-vertical" size="16" />
                  <VMenu v-model="menuVisible" activator="parent" close-on-content-click>
                    <VList density="compact">
                      <VListItem
                        v-for="(item, i) in dropdownItems"
                        v-show="item.show"
                        :key="i"
                        :base-color="item.props.color"
                        @click="item.props.click"
                      >
                        <template #prepend>
                          <VIcon :icon="item.props.prependIcon" size="18" />
                        </template>
                        <VListItemTitle>{{ item.title }}</VListItemTitle>
                      </VListItem>
                    </VList>
                  </VMenu>
                </IconBtn>
              </div>
            </VCardText>
            <div
              v-if="props.plugin?.has_update"
              class="plugin-card__status plugin-card__status--update"
              :aria-label="t('plugin.hasUpdate')"
              :title="t('plugin.hasUpdate')"
            >
              <VIcon icon="mdi-arrow-up-circle" color="success" size="18" />
            </div>
            <div
              v-else-if="hasCardRating"
              class="plugin-card__status plugin-card__status--rating"
              :aria-label="cardRatingSummary"
              :title="cardRatingSummary"
            >
              <VIcon icon="mdi-star" color="warning" size="13" />
              <span>{{ cardRatingValue }}</span>
            </div>
          </VCard>
        </div>
      </template>
    </VHover>
  </div>
</template>

<style lang="scss" scoped>
.plugin-card-hover-area {
  inline-size: 100%;
}

.plugin-card {
  border: 1px solid var(--mp-border-card) !important;
  border-radius: 12px !important;
  background-color: rgb(var(--v-theme-surface)) !important;
  transition:
    border-color 0.16s ease,
    transform 0.18s ease;
}

.plugin-card:hover {
  border-color: var(--mp-border-hover) !important;
}

.plugin-card__banner {
  display: flex;
  flex-direction: column;
  padding: 13px 15px 11px;
  background: rgba(var(--v-theme-on-surface), 0.025) !important;
  border-block-end: 1px solid var(--mp-border-subtle);
  gap: 6px;
}

.plugin-card__header {
  min-inline-size: 0;
}

.plugin-card__title {
  padding: 0 !important;
  font-size: 15px !important;
  font-weight: 600 !important;
  line-height: 1.35 !important;
}

.plugin-card__version {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  font-weight: 500;
  margin-inline-start: 4px;
}

.plugin-card__main {
  gap: 12px;
}

.plugin-card__desc {
  font-size: 12.5px;
  line-height: 1.45;
  overflow-wrap: anywhere;
  word-break: normal;
}

.plugin-card__icon-slot {
  padding-block-end: 2px;
}

.plugin-card__icon-avatar {
  padding: 5px;
  border: 1px solid var(--mp-border-subtle);
  border-radius: 10px !important;
  background: rgba(255, 255, 255, 0.12);
}

.plugin-card__icon-avatar :deep(.v-img__img) {
  object-fit: contain !important;
}

.plugin-card__title--with-status {
  padding-inline-end: 3.5rem !important;
}

.plugin-card__footer {
  block-size: 36px;
  max-block-size: 36px;
  min-block-size: 36px;
  padding: 0 14px !important;
}

.plugin-card__author {
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  font-size: 12px;
  line-height: 1.3;
}

.plugin-card__author a {
  color: inherit;
  text-decoration: none;
}

.plugin-card__author a:hover {
  color: rgb(var(--v-theme-primary));
}

.plugin-card__downloads {
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  line-height: 1.25;
}

.plugin-card__menu-wrap {
  position: absolute;
  display: inline-flex;
  align-items: center;
  inset-block: 0;
  inset-inline-end: 8px;
}

.plugin-card__menu-btn {
  border-radius: 6px !important;
  block-size: 26px !important;
  color: rgba(var(--v-theme-on-surface), 0.6);
  inline-size: 26px !important;
  min-inline-size: 26px !important;
  padding: 0 !important;
}

.plugin-card__menu-btn:hover {
  background: rgba(var(--v-theme-on-surface), 0.06);
  color: rgb(var(--v-theme-on-surface));
}

.plugin-card__status {
  position: absolute;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  inset-block-start: 12px;
  inset-inline-end: 12px;
  line-height: 1;
}

.plugin-card__status--rating {
  border-radius: 6px;
  background: rgba(var(--v-theme-warning), 0.14);
  block-size: 20px;
  color: rgb(var(--v-theme-warning));
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  gap: 2px;
  line-height: 1;
  padding-inline: 6px;
}

@media (width <= 600px) {
  .plugin-card__banner {
    padding: 11px 13px 10px;
    gap: 5px;
  }

  .plugin-card__title {
    font-size: 14.5px !important;
  }

  .plugin-card__version {
    font-size: 11.5px;
  }

  .plugin-card__main {
    gap: 10px;
  }

  .plugin-card__footer {
    block-size: 40px;
    max-block-size: 40px;
    min-block-size: 40px;
    padding: 0 12px !important;
  }

  .plugin-card__menu-wrap {
    inset-inline-end: 6px;
  }

  .plugin-card__menu-btn {
    border-radius: 7px !important;
    block-size: 32px !important;
    inline-size: 32px !important;
    min-inline-size: 32px !important;
  }
}

.author-avatar {
  display: inline-flex;
  flex: 0 0 18px;
  flex-grow: 0;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  block-size: 18px;
  inline-size: 18px;
  margin-inline-end: 5px;
  max-block-size: 18px;
  max-inline-size: 18px;
  object-fit: cover;
}

.author-avatar:not(.author-avatar--loaded) :deep(.v-img__img) {
  opacity: 0;
}
</style>
