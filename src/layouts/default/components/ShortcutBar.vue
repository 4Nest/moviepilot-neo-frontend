<script lang="ts" setup>
import { getQueryValue } from '@/@core/utils'
import { useShortcutTools } from '@/composables/useShortcutTools'
import { useI18n } from '@/composables/useChineseText'
import { useNativeGlobalAction } from '@/native/registry'
import { nativeChromeActive } from '@/native/layout'

// 国际化
const { t } = useI18n()
const { menuShortcuts, pinnedShortcuts, visibleShortcuts, openShortcutDialog: openShortcutTool } = useShortcutTools()

// App捷径
const appsMenu = ref(false)
useNativeGlobalAction({
  id: 'shortcuts',
  title: () => t('shortcut.title'),
  icon: 'mdi-card-multiple-outline',
  dataAttr: 'native-shortcuts',
  panel: () => ({
    title: t('shortcut.title'),
    layout: 'grid',
    sections: [
      {
        id: 'tools',
        items: visibleShortcuts.value.map(item => ({
          id: item.dialog,
          title: item.title,
          subtitle: item.subtitle,
          icon: item.icon,
          invoke: () => openShortcutDialog(item),
        })),
      },
    ],
  }),
  invoke: () => {
    appsMenu.value = true
  },
})

// 菜单最大宽度
const menuMaxWidth = ref(420)

/** 打开快捷工具对应的共享弹窗。 */
function openShortcutDialog(item: (typeof visibleShortcuts.value)[number]) {
  appsMenu.value = false
  openShortcutTool(item)
}

onMounted(() => {
  const shortcut = getQueryValue('shortcut')
  if (shortcut) {
    const found = visibleShortcuts.value.find(item => item.dialog === shortcut)
    if (found) {
      openShortcutDialog(found)
    }
  }
})
</script>

<template>
  <!-- 固定工具图标按钮：识别 → 词表 → 日志 -->
  <template v-if="!nativeChromeActive">
    <VTooltip v-for="item in pinnedShortcuts" :key="item.dialog" :text="item.title" location="top">
      <template #activator="{ props: tooltipProps }">
        <IconBtn v-bind="tooltipProps" @click="openShortcutTool(item)">
          <VIcon :icon="item.icon" />
        </IconBtn>
      </template>
    </VTooltip>
  </template>
  <VMenu
    v-model="appsMenu"
    :activator="nativeChromeActive ? '[data-menu-activator=native-shortcuts]' : undefined"
    :max-width="menuMaxWidth"
    width="100%"
    max-height="560"
    location="bottom end"
    offset="8"
    close-on-content-click
    close-on-back
    scrim
  >
    <!-- Menu Activator -->
    <template v-if="!nativeChromeActive" #activator="{ props }">
      <IconBtn v-bind="props">
        <VIcon icon="mdi-card-multiple-outline" />
      </IconBtn>
    </template>
    <!-- Menu Content -->
    <VCard class="overflow-hidden">
      <VCardItem class="py-3">
        <VCardTitle>{{ t('shortcut.title') }}</VCardTitle>
        <template #append>
          <IconBtn @click="appsMenu = false">
            <VIcon icon="mdi-close" />
          </IconBtn>
        </template>
      </VCardItem>
      <VDivider />
      <div class="pa-3">
        <div class="grid grid-cols-2 gap-3">
          <!-- 循环渲染快捷方式 -->
          <div v-for="(item, index) in menuShortcuts" :key="index">
            <button
              type="button"
              class="mp-selectable-tile shortcut-tile pa-2 d-flex align-center h-full w-100 text-start"
              @click="openShortcutDialog(item)"
            >
              <VAvatar variant="text" size="48" rounded="lg">
                <VIcon color="primary" :icon="item.icon" size="24" />
              </VAvatar>
              <div>
                <div class="text-body-1 text-high-emphasis font-weight-medium">{{ item.title }}</div>
                <div class="text-caption text-medium-emphasis">{{ item.subtitle }}</div>
              </div>
            </button>
          </div>
        </div>
      </div>
    </VCard>
  </VMenu>
</template>

<style scoped>
.shortcut-tile {
  inline-size: 100%;
  outline: none;
}

.shortcut-tile:focus-visible {
  box-shadow: 0 0 0 2px rgba(var(--v-theme-primary), 0.32);
}
</style>
