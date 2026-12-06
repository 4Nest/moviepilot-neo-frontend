<script lang="ts" setup>
import { useToast } from 'vue-toastification'
import { useConfirm } from '@/composables/useConfirm'
import { useI18n } from '@/composables/useChineseText'
import { useDisplay } from 'vuetify'
import { openSharedDialog } from '@/composables/useSharedDialog'

const PluginFolderRenameDialog = defineAsyncComponent(() => import('@/components/dialog/PluginFolderRenameDialog.vue'))
const PluginFolderSettingsDialog = defineAsyncComponent(
  () => import('@/components/dialog/PluginFolderSettingsDialog.vue'),
)

// 文件夹配置接口
interface FolderConfig {
  plugins?: string[]
  order?: number
  background?: string
  icon?: string
  color?: string
  gradient?: string
  showIcon?: boolean
}

// 输入参数
const props = defineProps({
  folderName: String,
  pluginCount: Number,
  folderConfig: {
    type: Object as PropType<FolderConfig>,
    default: () => ({}),
  },
  width: String,
  height: String,
  sortable: {
    type: Boolean,
    default: false,
  },
})

// 定义触发的自定义事件
const emit = defineEmits(['open', 'delete', 'rename', 'update-config'])

// 多语言
const { t } = useI18n()

// 响应式显示
const display = useDisplay()

// 提示框
const $toast = useToast()

// 确认框
const createConfirm = useConfirm()

// 菜单显示状态
const menuVisible = ref(false)
let renameDialogController: ReturnType<typeof openSharedDialog> | null = null

// 默认颜色
const defaultColor = 'primary'
// 默认图标
const defaultIcon = 'mdi-folder'

// 计算背景图片
const backgroundImage = computed(() => {
  return props.folderConfig.background
})

/** 解析单个字面量颜色的透明度与相对亮度，用于区分深色实渐变与浅色/透明柔光渐变。 */
function parseLiteralColor(token: string): { alpha: number; luminance: number } | null {
  const hexMatch = token.match(/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i)
  if (hexMatch) {
    const hex = hexMatch[1]
    if (hex.length === 3) {
      const r = Number.parseInt(hex[0] + hex[0], 16)
      const g = Number.parseInt(hex[1] + hex[1], 16)
      const b = Number.parseInt(hex[2] + hex[2], 16)
      return { alpha: 1, luminance: (0.299 * r + 0.587 * g + 0.114 * b) / 255 }
    }
    const r = Number.parseInt(hex.slice(0, 2), 16)
    const g = Number.parseInt(hex.slice(2, 4), 16)
    const b = Number.parseInt(hex.slice(4, 6), 16)
    const alpha = hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : 1
    return { alpha, luminance: (0.299 * r + 0.587 * g + 0.114 * b) / 255 }
  }

  const rgbMatch = token.match(/^rgba?\(([^)]+)\)$/i)
  if (!rgbMatch) return null

  const parts = rgbMatch[1]
    .trim()
    .split(/[\s,/]+/)
    .filter(Boolean)
  if (parts.length < 3 || parts.length > 4) return null

  const channels = parts.slice(0, 3).map(part => Number.parseInt(part, 10))
  if (channels.some(channel => !Number.isFinite(channel))) return null

  const [r, g, b] = channels.map(channel => Math.max(0, Math.min(255, channel)))
  const rawAlpha = parts[3]
  const alpha =
    rawAlpha === undefined
      ? 1
      : rawAlpha.endsWith('%')
        ? Number.parseFloat(rawAlpha) / 100
        : Number.parseFloat(rawAlpha)
  if (!Number.isFinite(alpha)) return null

  return {
    alpha: Math.max(0, Math.min(1, alpha)),
    luminance: (0.299 * r + 0.587 * g + 0.114 * b) / 255,
  }
}

/** 仅将不透明（alpha >= 0.7）且整体偏深的实色渐变识别为深底，避免预设柔光渐变在浅色模式下触发白字。 */
function isDarkSolidGradient(gradient?: string): boolean {
  if (!gradient?.trim() || /var\s*\(/i.test(gradient)) return false

  const colorTokens = gradient.match(/#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3})\b|rgba?\([^)]+\)/gi)
  if (!colorTokens?.length) return false

  const parsedColors = colorTokens
    .map(token => parseLiteralColor(token))
    .filter((color): color is { alpha: number; luminance: number } => color !== null)

  if (parsedColors.length === 0 || parsedColors.some(color => color.alpha < 0.7)) return false

  const avgLuminance = parsedColors.reduce((sum, color) => sum + color.luminance, 0) / parsedColors.length
  return avgLuminance <= 0.62
}

// 仅当存在背景图片（含深色遮罩）或明确深色实渐变时启用浅色前景，默认透明柔光渐变沿用主题 on-surface。
const hasCustomAppearance = computed(() =>
  Boolean(backgroundImage.value || isDarkSolidGradient(props.folderConfig?.gradient)),
)

// 计算背景渐变
const backgroundGradient = computed(() => {
  const config = props.folderConfig || {}
  return config.gradient || undefined
})

// 计算图标
const folderIcon = computed(() => {
  const config = props.folderConfig || {}
  return config.icon || defaultIcon
})

// 计算图标颜色
const iconColor = computed(() => {
  const config = props.folderConfig || {}
  return config.color || defaultColor
})

// 计算是否显示图标
const shouldShowIcon = computed(() => {
  const config = props.folderConfig || {}
  return config.showIcon !== undefined ? config.showIcon : true
})

// 打开文件夹
function openFolder() {
  emit('open', props.folderName)
}

function handleCardClick() {
  if (props.sortable) {
    return
  }

  openFolder()
}

/** 打开文件夹重命名共享弹窗。 */
function showRenameDialog() {
  renameDialogController?.close()
  renameDialogController = openSharedDialog(
    PluginFolderRenameDialog,
    { folderName: props.folderName },
    { rename: confirmRename },
    { closeOn: ['close', 'update:modelValue'] },
  )
}

// 确认重命名
async function confirmRename(newFolderName: string) {
  if (!newFolderName.trim()) {
    $toast.error(t('folder.folderNameCannotBeEmpty'))
    return
  }

  if (newFolderName === props.folderName) {
    renameDialogController?.close()
    renameDialogController = null
    return
  }

  try {
    emit('rename', props.folderName, newFolderName)
    renameDialogController?.close()
    renameDialogController = null
  } catch (error) {
    console.error(error)
  }
}

// 删除文件夹
async function deleteFolder() {
  const isConfirmed = await createConfirm({
    title: t('common.confirm'),
    content: t('folder.confirmDeleteFolder', { folderName: props.folderName }),
  })

  if (!isConfirmed) return

  try {
    emit('delete', props.folderName)
  } catch (error) {
    console.error(error)
  }
}

// 显示设置对话框
function showSettingDialog() {
  openSharedDialog(
    PluginFolderSettingsDialog,
    { folderConfig: props.folderConfig },
    { save: saveSettings },
    { closeOn: ['close', 'save', 'update:modelValue'] },
  )
}

// 保存设置
function saveSettings(config: FolderConfig) {
  emit('update-config', props.folderName, config)
}

onUnmounted(() => {
  renameDialogController?.close()
})

// 弹出菜单
const dropdownItems = ref([
  {
    title: t('folder.settingAppearance'),
    value: 0,
    show: true,
    props: {
      prependIcon: 'mdi-palette',
      click: showSettingDialog,
    },
  },
  {
    title: t('folder.rename'),
    value: 1,
    show: true,
    props: {
      prependIcon: 'mdi-pencil',
      click: showRenameDialog,
    },
  },
  {
    title: t('folder.deleteFolder'),
    value: 2,
    show: true,
    props: {
      prependIcon: 'mdi-delete',
      color: 'error',
      click: deleteFolder,
    },
  },
])
</script>

<template>
  <div class="h-full">
    <!-- 文件夹卡片 -->
    <VHover>
      <template #default="hover">
        <!-- Hover 命中区域保持静止，避免卡片上浮后底边反复触发 mouseleave。 -->
        <div v-bind="hover.props" class="plugin-folder-card-hover-area h-full">
          <VCard
            :ripple="false"
            :width="props.width"
            :height="props.height"
            min-height="8.25rem"
            @click="handleCardClick"
            class="plugin-folder-card app-hover-lift-card h-full"
            :class="{
              'plugin-folder-card--mobile': display.mobile.value,
              'plugin-folder-card--hover': hover.isHovering && !props.sortable,
              'plugin-folder-card--sortable': props.sortable,
              'plugin-folder-card--custom': hasCustomAppearance,
            }"
          >
            <template v-if="backgroundImage" #image>
              <VImg :src="backgroundImage" cover position="top"> </VImg>
            </template>

            <!-- 背景遮罩（当有背景图片时） -->
            <div v-if="backgroundImage" class="plugin-folder-card__overlay" />

            <!-- 背景渐变层 / 默认哑光底 -->
            <div
              v-else
              class="plugin-folder-card__bg"
              :style="backgroundGradient ? { background: backgroundGradient } : undefined"
            />

            <!-- 卡片内容 -->
            <div class="plugin-folder-card__content">
              <!-- 主体内容 -->
              <div class="plugin-folder-card__body" :class="{ 'plugin-folder-card__body--no-icon': !shouldShowIcon }">
                <!-- 文件夹图标槽位（42x42 / 38x38 黄金比例） -->
                <div v-if="shouldShowIcon" class="plugin-folder-card__icon-container">
                  <VIcon
                    :icon="folderIcon"
                    :size="display.mobile.value ? 20 : 22"
                    :color="iconColor"
                    :class="{ 'cursor-move': props.sortable && display.mdAndUp.value }"
                  />
                </div>

                <!-- 文件夹信息 -->
                <div
                  class="plugin-folder-card__info"
                  :class="{
                    'cursor-move': props.sortable && display.mdAndUp.value,
                    'plugin-folder-card__info--no-icon': !shouldShowIcon,
                  }"
                >
                  <!-- 文件夹名称 -->
                  <h3 class="plugin-folder-card__name">
                    {{ props.folderName }}
                  </h3>
                  <!-- 插件数量 -->
                  <p class="plugin-folder-card__count">{{ t('folder.pluginCount', { count: props.pluginCount }) }}</p>
                </div>
              </div>

              <!-- 更多菜单按钮 - 右上角 26x26 -->
              <div v-if="!props.sortable" class="plugin-folder-card__menu-wrap">
                <VMenu v-model="menuVisible" location="top end" :close-on-content-click="true">
                  <template #activator="{ props: menuProps }">
                    <IconBtn v-bind="menuProps" class="plugin-folder-card__menu-btn" @click.stop>
                      <VIcon
                        size="16"
                        icon="mdi-dots-vertical"
                        :class="hasCustomAppearance ? 'text-white' : 'text-medium-emphasis'"
                      />
                    </IconBtn>
                  </template>
                  <VList density="compact">
                    <VListItem
                      v-for="(item, i) in dropdownItems"
                      v-show="item.show"
                      :key="i"
                      :base-color="item.props.color"
                      @click="item.props.click"
                    >
                      <template #prepend>
                        <VIcon :icon="item.props.prependIcon" size="16" />
                      </template>
                      <VListItemTitle class="text-body-2">{{ item.title }}</VListItemTitle>
                    </VListItem>
                  </VList>
                </VMenu>
              </div>
            </div>
          </VCard>
        </div>
      </template>
    </VHover>
  </div>
</template>

<style lang="scss" scoped>
.plugin-folder-card-hover-area {
  inline-size: 100%;
}

.plugin-folder-card {
  position: relative;
  overflow: hidden;
  border: 1px solid var(--mp-border-card);
  border-radius: 12px !important;
  background-color: rgb(var(--v-theme-surface)) !important;
  cursor: pointer;

  &:hover {
    border-color: var(--mp-border-hover);
  }

  &--sortable {
    cursor: move;
  }

  &--hover {
    transform: translate3d(0, -0.25rem, 0);
  }

  &__bg {
    position: absolute;
    z-index: 0;
    background: rgba(var(--v-theme-on-surface), 0.025);
    inset: 0;
    outline: none;
  }

  &__overlay {
    position: absolute;
    z-index: 1;
    background: rgba(0, 0, 0, 58%);
    inset: 0;
  }

  &__content {
    position: relative;
    z-index: 2;
    display: flex;
    flex-direction: column;
    block-size: 100%;
    padding-block: 14px;
    padding-inline: 16px;

    .plugin-folder-card--mobile & {
      padding-block: 12px;
      padding-inline: 14px;
    }
  }

  &__body {
    display: flex;
    flex: 1;
    flex-direction: row;
    align-items: center;
    justify-content: flex-start;
    padding: 0;
    gap: 13px;

    .plugin-folder-card--mobile & {
      gap: 11px;
    }

    &--no-icon {
      flex-direction: column;
      align-items: flex-start;
      justify-content: center;
      gap: 0;
      padding-block: 4px;
      padding-inline: 2px;
    }
  }

  &__icon-container {
    display: inline-flex;
    flex: 0 0 42px;
    align-items: center;
    justify-content: center;
    border: 1px solid var(--mp-border-subtle);
    border-radius: 10px;
    background: rgba(var(--v-theme-on-surface), 0.05);
    block-size: 42px;
    inline-size: 42px;

    .plugin-folder-card--custom & {
      border-color: rgba(255, 255, 255, 18%);
      background: rgba(255, 255, 255, 14%);
    }

    .plugin-folder-card--mobile & {
      flex-basis: 38px;
      border-radius: 9px;
      block-size: 38px;
      inline-size: 38px;
    }
  }

  &__info {
    flex: 1;
    min-block-size: 0;
    min-inline-size: 0;
    padding-inline-end: 20px;
    text-align: start;

    &--no-icon {
      flex: none;
      inline-size: 100%;
      text-align: start;
    }
  }

  &__name {
    display: -webkit-box;
    overflow: hidden;
    margin: 0;
    -webkit-box-orient: vertical;
    color: rgb(var(--v-theme-on-surface));
    font-size: 15px;
    font-weight: 600;
    -webkit-line-clamp: 1;
    line-clamp: 1;
    line-height: 1.35;
    max-inline-size: none;
    overflow-wrap: anywhere;
    text-overflow: ellipsis;
    word-break: normal;

    .plugin-folder-card--custom & {
      color: white;
      text-shadow: 0 1px 3px rgba(0, 0, 0, 50%);
    }

    .plugin-folder-card--mobile & {
      font-size: 14px;
    }

    .plugin-folder-card__info--no-icon & {
      font-size: 16px;
      font-weight: 600;
      -webkit-line-clamp: 2;
      line-clamp: 2;
      margin-block-end: 4px;

      .plugin-folder-card--mobile & {
        font-size: 15px;
      }
    }
  }

  &__count {
    color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    line-height: 1.35;
    margin-block: 3px 0;
    margin-inline: 0;

    .plugin-folder-card--custom & {
      color: white;
      opacity: 0.88;
      text-shadow: 0 1px 2px rgba(0, 0, 0, 50%);
    }
  }

  &__menu-wrap {
    position: absolute;
    inset-block-start: 8px;
    inset-inline-end: 8px;
  }

  &__menu-btn {
    padding: 0 !important;
    border-radius: 6px !important;
    block-size: 26px !important;
    inline-size: 26px !important;
    min-inline-size: 26px !important;
  }
}

@media (width <= 600px) {
  .plugin-folder-card {
    min-block-size: 6.25rem !important;

    &__content {
      padding-block: 12px;
      padding-inline: 13px;
    }

    &__info {
      padding-inline-end: 28px;
    }

    &__menu-wrap {
      inset-block-start: 6px;
      inset-inline-end: 6px;
    }

    &__menu-btn {
      border-radius: 7px !important;
      block-size: 32px !important;
      inline-size: 32px !important;
      min-inline-size: 32px !important;
    }
  }
}

// 设置对话框样式
.icon-grid {
  display: grid;
  gap: 8px;
  grid-template-columns: repeat(auto-fill, minmax(60px, 1fr));
  max-block-size: 200px;
  overflow-y: auto;
}

.color-grid {
  display: grid;
  gap: 8px;
  grid-template-columns: repeat(auto-fill, minmax(60px, 1fr));
}

.gradient-grid {
  display: grid;
  gap: 8px;
  grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
  max-block-size: 200px;
  overflow-y: auto;
}

.color-btn {
  border-radius: 8px !important;
  block-size: 60px !important;
  min-inline-size: 60px !important;
}

.gradient-btn {
  border-radius: 8px !important;
  block-size: 60px !important;
  min-inline-size: 120px !important;
}
</style>
