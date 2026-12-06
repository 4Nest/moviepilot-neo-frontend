<script lang="ts" setup>
import { cloneDeep } from 'lodash-es'
import { useToast } from 'vue-toastification'
import api, { getApiErrorMessage } from '@/api'
import type {
  ApiResponse,
  NotificationChannelType,
  NotificationConf,
  NotificationConfigDiagnostic,
  NotificationScene,
  NotificationScope,
  NotificationSwitchConf,
} from '@/api/types'
import NotificationChannelCard from '@/components/cards/NotificationChannelCard.vue'
import { useAutoSaveQueue } from '@/composables/useAutoSaveQueue'
import { useI18n } from '@/composables/useChineseText'
import { notificationSwitchDict } from '@/api/constants'
import { useDisplay, useTheme } from 'vuetify'
import { useSilentSettingRefresh } from '@/composables/useSilentSettingRefresh'
import { openSharedDialog } from '@/composables/useSharedDialog'
import { syncStableList } from '@/utils/stableListSync'

// 国际化
const { t } = useI18n()
const display = useDisplay()
const isMobile = computed(() => display.xs.value)

function getScopeOptionLabel(action?: string) {
  return scopeOptions.value.find(opt => opt.value === action)?.label || action || ''
}

const props = defineProps({
  active: {
    type: Boolean,
    default: true,
  },
})

// 通知渠道排序与弹窗按需加载，避免通知设置 chunk 直接包含拖拽库和编辑器。
const Draggable = defineAsyncComponent(() => import('vuedraggable').then(module => module.default))
const NotificationChannelInfoDialog = defineAsyncComponent(
  () => import('@/components/dialog/NotificationChannelInfoDialog.vue'),
)
const NotificationTemplateEditorDialog = defineAsyncComponent(
  () => import('@/components/dialog/NotificationTemplateEditorDialog.vue'),
)

// 通知模板入口的图标和强调色统一维护，避免模板中散落长判断。
const templateTypeDefaults = [
  {
    type: 'organizeSuccess',
    icon: 'mdi-folder-check',
    accentRgb: 'var(--v-theme-primary)',
  },
  {
    type: 'downloadAdded',
    icon: 'mdi-download-box',
    accentRgb: 'var(--v-theme-info)',
  },
  {
    type: 'subscribeAdded',
    icon: 'mdi-rss-box',
    accentRgb: 'var(--v-theme-warning)',
  },
  {
    type: 'subscribeComplete',
    icon: 'mdi-check-circle',
    accentRgb: 'var(--v-theme-success)',
  },
] as const

type NotificationTemplateType = (typeof templateTypeDefaults)[number]['type']

// 初始化模板配置字典
const templateConfigs = ref<Record<string, string>>(
  templateTypeDefaults.reduce<Record<string, string>>((configs, item) => {
    configs[item.type] = '{}'
    return configs
  }, {}),
)

// 模板类型配置
const templateTypes = computed(() =>
  templateTypeDefaults.map(item => ({
    ...item,
    label: t(`setting.notification.${item.type}`),
  })),
)

// Ace 直接跟随 Vuetify 当前生效主题，auto 模式下也能按实际明暗色切换。
const { global: globalTheme } = useTheme()
const editorTheme = computed(() => (globalTheme.current.value.dark ? 'github_dark' : 'github_light_default'))

// 所有消息渠道与最近一次已落库基线（用于删除/排序失败回滚）
const notifications = ref<NotificationConf[]>([])
const committedNotifications = ref<NotificationConf[]>([])
const invalidNotifications = ref<NotificationConfigDiagnostic[]>([])

// 提示框
const $toast = useToast()

const editorDialogOpen = ref(false)
const currentTemplate = ref<NotificationTemplateType | ''>('')
const editorContent = ref('')
const editorRichHtml = ref('')
const editorRichIsGenerated = ref(false)

// 各卡片独立的保存加载锁
const savingChannels = ref(false)
const savingTime = ref(false)
const savingTemplate = ref(false)

// 消息类型开关
const notificationSwitchs = ref<NotificationSwitchConf[]>([
  {
    type: '资源下载',
    action: 'all',
  },
  {
    type: '整理入库',
    action: 'all',
  },
  {
    type: '订阅',
    action: 'all',
  },
  {
    type: '站点',
    action: 'admin',
  },
  {
    type: '媒体服务器',
    action: 'admin',
  },
  {
    type: '手动处理',
    action: 'admin',
  },
  {
    type: '插件',
    action: 'admin',
  },
  {
    type: '其它',
    action: 'admin',
  },
])

// 通知发送时间
const notificationTime = ref({
  start: '00:00',
  end: '23:59',
})

// 已保存通知配置快照，用于在脏态时阻止静默刷新覆写未保存编辑
const savedNotificationSnapshot = ref('')

function computeNotificationSnapshot() {
  return JSON.stringify({
    notifications: notifications.value,
    notificationSwitchs: notificationSwitchs.value,
    notificationTime: notificationTime.value,
  })
}

function markNotificationClean() {
  savedNotificationSnapshot.value = computeNotificationSnapshot()
}

const isNotificationDirty = computed(
  () => Boolean(savedNotificationSnapshot.value) && computeNotificationSnapshot() !== savedNotificationSnapshot.value,
)

let editorDialogController: ReturnType<typeof openSharedDialog> | null = null
let openEditorRequestId = 0

// 关闭通知模板共享弹窗，并同步本页的弹窗占用状态。
function closeTemplateEditorDialog() {
  editorDialogOpen.value = false
  editorDialogController?.close()
  editorDialogController = null
}

// 打开通知模板共享弹窗，保持双模板内容通过事件回写到设置页。
function openTemplateEditorDialog(type: NotificationTemplateType) {
  closeTemplateEditorDialog()
  editorDialogOpen.value = true
  editorDialogController = openSharedDialog(
    NotificationTemplateEditorDialog,
    {
      content: editorContent.value,
      richHtml: editorRichHtml.value,
      richIsGenerated: editorRichIsGenerated.value,
      editorTheme: editorTheme.value,
      saving: savingTemplate.value,
      subtitle: templateTypes.value.find(item => item.type === type)?.label ?? '',
      templateType: type,
    },
    {
      close: () => {
        editorDialogOpen.value = false
        editorDialogController = null
      },
      save: saveTemplate,
      'update:content': (value: string) => {
        editorContent.value = value
      },
      'update:richHtml': (value: string) => {
        editorRichHtml.value = value
      },
      'update:modelValue': (value: boolean) => {
        if (!value) {
          editorDialogOpen.value = false
          editorDialogController = null
        }
      },
    },
    { closeOn: ['close', 'update:modelValue'] },
  )
}

// 共享弹窗的 props 是打开时写入的，主题与保存态变化时主动推送给已打开的编辑器。
watch(editorTheme, theme => {
  if (!editorDialogOpen.value) return

  editorDialogController?.updateProps({ editorTheme: theme })
})

watch(savingTemplate, saving => {
  if (!editorDialogOpen.value) return

  editorDialogController?.updateProps({ saving })
})

function createNotificationId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `n-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

// 通知发送范围即时串行保存器，连点多个分段胶囊自动合并且失败自动回滚
const switchsAutoSave = useAutoSaveQueue<NotificationSwitchConf[]>({
  getSnapshot: () => notificationSwitchs.value,
  applySnapshot: snapshot => {
    notificationSwitchs.value = snapshot
  },
  persist: async snapshot => {
    try {
      const result = (await api.post('system/setting/NotificationSwitchs', snapshot)) as unknown as ApiResponse
      if (result?.success) {
        return true
      }
      $toast.error(result?.message || t('setting.notification.switchSaveFailed'))
      return false
    } catch (error) {
      console.error(error)
      $toast.error(getApiErrorMessage(error) || t('setting.notification.switchSaveFailed'))
      return false
    }
  },
  onSaved: () => {
    markNotificationClean()
  },
})
const savingSwitchs = switchsAutoSave.saving

const defaultNotificationSwitchs: NotificationScene[] = [
  '资源下载',
  '整理入库',
  '订阅',
  '站点',
  '媒体服务器',
  '手动处理',
  '插件',
  '其它',
]

// 添加通知渠道：直接打开新建配置弹窗，确认即保存落库，取消不产生空壳卡片
function addNotification(notification: NotificationChannelType) {
  let name = `${t('setting.notification.channel')}${notifications.value.length + 1}`
  while (notifications.value.some(item => item.name === name)) {
    name = `${t('setting.notification.channel')}${parseInt(name.split(t('setting.notification.channel'))[1]) + 1}`
  }
  const draft: NotificationConf = {
    // 局域网 HTTP 不提供 randomUUID；渠道 ID 仅用于配置关联。
    id: createNotificationId(),
    name,
    type: notification,
    enabled: true,
    switchs: [...defaultNotificationSwitchs],
    config: notification === 'telegram' ? { TELEGRAM_RICH_MESSAGE: true } : {},
  }
  openSharedDialog(
    NotificationChannelInfoDialog,
    {
      notification: draft,
      notifications: notifications.value,
      persist: handleCreateNotification,
    },
    {},
    { closeOn: ['close', 'update:modelValue'] },
  )
}

const notificationConfigFields: Record<NotificationChannelType, Set<string>> = {
  telegram: new Set([
    'TELEGRAM_TOKEN',
    'TELEGRAM_CHAT_ID',
    'TELEGRAM_USERS',
    'TELEGRAM_ADMINS',
    'API_URL',
    'TELEGRAM_RICH_MESSAGE',
  ]),
  wechat: new Set([
    'WECHAT_MODE',
    'WECHAT_CORPID',
    'WECHAT_APP_ID',
    'WECHAT_APP_SECRET',
    'WECHAT_PROXY',
    'WECHAT_TOKEN',
    'WECHAT_ENCODING_AESKEY',
    'WECHAT_BOT_ID',
    'WECHAT_BOT_SECRET',
    'WECHAT_BOT_CHAT_ID',
    'WECHAT_BOT_WS_URL',
    'WECHAT_ADMINS',
  ]),
  apppush: new Set(['PUSH_SERVER_URL', 'PUSH_RELAY_KEY']),
}

/** 丢弃历史未知字段，保留缺失字段供用户在编辑器中补齐，并确保具备稳定唯一 id。 */
function normalizeNotification(item: NotificationConf): NotificationConf {
  const allowedFields = notificationConfigFields[item.type]
  const config = Object.fromEntries(Object.entries(item.config ?? {}).filter(([field]) => allowedFields.has(field)))

  return {
    id: item.id || createNotificationId(),
    name: item.name,
    type: item.type,
    config,
    switchs: item.switchs ?? [],
    enabled: item.enabled,
  }
}
// 持久化通知渠道列表（新增/编辑/删除/拖拽排序均直接落库，不再要求点击外层二次保存）
async function persistNotifications(nextList: NotificationConf[]): Promise<boolean> {
  if (savingChannels.value) return false
  savingChannels.value = true
  try {
    const result = (await api.post('system/setting/Notifications', nextList)) as unknown as ApiResponse
    if (result?.success) {
      syncStableList(notifications, nextList)
      committedNotifications.value = cloneDeep(notifications.value)
      invalidNotifications.value = []
      markNotificationClean()
      $toast.success(t('setting.notification.saveSuccess'))
      return true
    }
    $toast.error(result?.message || t('setting.notification.saveFailed'))
    return false
  } catch (error) {
    console.error(error)
    $toast.error(getApiErrorMessage(error) || t('setting.notification.saveFailed'))
    return false
  } finally {
    savingChannels.value = false
  }
}

// 新建通知渠道直存
async function handleCreateNotification(created: NotificationConf): Promise<boolean> {
  const nextList: NotificationConf[] = [
    ...notifications.value,
    {
      ...created,
      id: created.id || createNotificationId(),
    },
  ]
  return persistNotifications(nextList)
}

// 编辑通知渠道直存：优先按唯一 id 定位更新，避免同名渠道覆写首条记录
async function handleUpdateNotification(notification: NotificationConf, name: string): Promise<boolean> {
  const nextList = [...notifications.value]
  let index = notification.id ? nextList.findIndex(item => item.id === notification.id) : -1
  if (index === -1) {
    index = nextList.findIndex(item => item.name === name)
  }
  if (index === -1) return false
  nextList[index] = {
    ...notification,
    id: notification.id || nextList[index].id || createNotificationId(),
  }
  return persistNotifications(nextList)
}

// 移除通知渠道并立即保存，失败自动回滚
async function removeNotification(notification: NotificationConf) {
  if (savingChannels.value) return
  const index = notifications.value.indexOf(notification)
  if (index === -1) return
  const snapshot = cloneDeep(notifications.value)
  const nextList = notifications.value.filter((_, idx) => idx !== index)
  notifications.value = nextList
  const ok = await persistNotifications(nextList)
  if (!ok) {
    syncStableList(notifications, snapshot)
  }
}

// 拖拽排序结束直接保存，顺序未变则跳过，失败自动回滚
async function handleNotificationReorder(evt?: { oldIndex?: number; newIndex?: number }) {
  if (evt && typeof evt.oldIndex === 'number' && typeof evt.newIndex === 'number' && evt.oldIndex === evt.newIndex) {
    return
  }
  const currentOrder = notifications.value.map(item => item.id ?? item.name).join('\0')
  const committedOrder = committedNotifications.value.map(item => item.id ?? item.name).join('\0')
  if (currentOrder === committedOrder) return
  const ok = await persistNotifications([...notifications.value])
  if (!ok) {
    syncStableList(notifications, cloneDeep(committedNotifications.value))
  }
}

// 调用API查询通知渠道设置
async function loadNotificationSetting() {
  try {
    const result = (await api.get('system/setting/Notifications')) as unknown as ApiResponse<{
      value?: NotificationConf[]
      invalid?: NotificationConfigDiagnostic[]
    }>
    const nextNotifications = (result?.data?.value ?? [])
      .filter((item: NotificationConf) => ['wechat', 'telegram', 'apppush'].includes(item.type))
      .map(normalizeNotification)
    syncStableList(notifications, nextNotifications)
    committedNotifications.value = cloneDeep(notifications.value)
    syncStableList(invalidNotifications, result?.data?.invalid ?? [])
  } catch (error) {
    console.error(error)
  }
}

async function openEditor(type: NotificationTemplateType) {
  const requestId = ++openEditorRequestId
  try {
    const result = (await api.get(`system/notification/template/${type}`)) as unknown as ApiResponse<{
      plain_template?: string
      rich_html?: string
      rich_is_generated?: boolean
      raw_template?: string
    }>
    if (requestId !== openEditorRequestId) return

    if (result?.data && typeof result.data.plain_template === 'string') {
      currentTemplate.value = type
      editorContent.value = result.data.plain_template || '{}'
      editorRichHtml.value = result.data.rich_html || ''
      editorRichIsGenerated.value = Boolean(result.data.rich_is_generated)
      if (typeof result.data.raw_template === 'string') {
        templateConfigs.value[type] = result.data.raw_template
      }
    } else {
      const legacy = (await api.get('system/setting/NotificationTemplates')) as unknown as ApiResponse<{
        value?: Record<string, string>
      }>
      if (requestId !== openEditorRequestId) return

      currentTemplate.value = type
      templateConfigs.value = legacy?.data?.value || {}
      editorContent.value = templateConfigs.value[type] || '{}'
      editorRichHtml.value = ''
      editorRichIsGenerated.value = false
    }
    openTemplateEditorDialog(type)
  } catch (error) {
    if (requestId !== openEditorRequestId) return
    console.error(error)
    $toast.error(t('setting.notification.templateLoadFailed'))
  }
}

async function saveTemplate(
  payload: string | { plainTemplate: string; richHtml: string } = {
    plainTemplate: editorContent.value,
    richHtml: editorRichHtml.value,
  },
) {
  if (savingTemplate.value || !currentTemplate.value) return
  savingTemplate.value = true
  try {
    const plainTemplate = typeof payload === 'string' ? payload : payload.plainTemplate
    const richHtml = typeof payload === 'string' ? editorRichHtml.value : payload.richHtml
    const result = (await api.post(`system/notification/template/${currentTemplate.value}`, {
      plain_template: plainTemplate,
      rich_html: richHtml,
    })) as unknown as ApiResponse<{ raw_template?: string }>
    if (!result?.success) {
      $toast.error(result?.message || t('setting.notification.templateSaveFailed'))
      return
    }
    if (typeof result.data?.raw_template === 'string') {
      templateConfigs.value = {
        ...templateConfigs.value,
        [currentTemplate.value]: result.data.raw_template,
      }
    }
    $toast.success(t('setting.notification.templateSaveSuccess'))
    closeTemplateEditorDialog()
  } catch (error) {
    console.error(error)
    $toast.error(getApiErrorMessage(error) || t('setting.notification.templateSaveFailed'))
  } finally {
    savingTemplate.value = false
  }
}

async function loadTemplateConfigs() {
  try {
    const result = (await api.get('system/setting/NotificationTemplates')) as unknown as ApiResponse<{
      value?: Record<string, string>
    }>
    templateConfigs.value = result?.data?.value || {}
  } catch (error) {
    console.error(error)
    $toast.error(t('setting.notification.templateLoadFailed'))
  }
}

// 调用API查询通知发送时间设置
async function loadNotificationTime() {
  try {
    const result = (await api.get('system/setting/NotificationSendTime')) as unknown as ApiResponse<{
      value?: { start: string; end: string }
    }>
    notificationTime.value = result?.data?.value ?? { start: '00:00', end: '23:59' }
  } catch (error) {
    console.log(error)
  }
}

// 调用API保存通知发送时间设置
async function saveNotificationTime() {
  if (savingTime.value) return
  savingTime.value = true
  try {
    const result = (await api.post(
      'system/setting/NotificationSendTime',
      notificationTime.value,
    )) as unknown as ApiResponse
    if (result?.success) {
      markNotificationClean()
      $toast.success(t('setting.notification.timeSaveSuccess'))
    } else $toast.error(result?.message || t('setting.notification.timeSaveFailed'))
  } catch (error) {
    console.error(error)
    $toast.error(getApiErrorMessage(error) || t('setting.notification.timeSaveFailed'))
  } finally {
    savingTime.value = false
  }
}

// 加载消息类型开关
async function loadNotificationSwitchs() {
  try {
    const result = (await api.get('system/setting/NotificationSwitchs')) as unknown as ApiResponse<{
      value?: NotificationSwitchConf[]
    }>
    if (result?.data?.value && result.data.value.length > 0) {
      const savedSwitchs: NotificationSwitchConf[] = result.data.value
      // 合并默认值中存在但后端数据中缺失的类型（如新增的类型）
      const defaults = notificationSwitchs.value
      for (const def of defaults) {
        if (!savedSwitchs.find(item => item.type === def.type)) {
          savedSwitchs.push(def)
        }
      }
      notificationSwitchs.value = savedSwitchs
    }
    switchsAutoSave.syncCommitted(notificationSwitchs.value)
  } catch (error) {
    console.log(error)
  }
}

// 点击分段胶囊立即切换并自动落库
function selectNotificationSwitchAction(item: NotificationSwitchConf, action: NotificationScope) {
  if (item.action === action) return
  item.action = action
  void switchsAutoSave.enqueue()
}

// 获取通知开关文本
function getNotificationSwitchText(type: string | undefined) {
  if (!type) return ''
  return notificationSwitchDict[type]
}

const notificationSwitchIcons: Record<string, string> = {
  资源下载: 'mdi-download-outline',
  resourceDownload: 'mdi-download-outline',
  整理入库: 'mdi-folder-move-outline',
  organize: 'mdi-folder-move-outline',
  订阅: 'mdi-rss',
  subscribe: 'mdi-rss',
  站点: 'mdi-web',
  site: 'mdi-web',
  媒体服务器: 'mdi-server-outline',
  mediaServer: 'mdi-server-outline',
  手动处理: 'mdi-hand-pointing-right',
  manual: 'mdi-hand-pointing-right',
  插件: 'mdi-puzzle-outline',
  plugin: 'mdi-puzzle-outline',
  其它: 'mdi-bell-outline',
  other: 'mdi-bell-outline',
}

function getNotificationSwitchIcon(type: string | undefined) {
  if (!type) return 'mdi-bell-outline'
  return notificationSwitchIcons[type] ?? 'mdi-bell-outline'
}

const scopeOptions = computed(
  () =>
    [
      { value: 'user', label: t('setting.notification.operationUserOnly') },
      { value: 'admin', label: t('setting.notification.adminOnly') },
      { value: 'user,admin', label: t('setting.notification.userAndAdmin') },
      { value: 'all', label: t('setting.notification.allUsers') },
    ] as const,
)

async function loadPageData() {
  await Promise.all([
    loadNotificationSetting(),
    loadNotificationSwitchs(),
    loadNotificationTime(),
    loadTemplateConfigs(),
  ])
  markNotificationClean()
}

// 加载数据
onMounted(() => {
  loadPageData()
})

onBeforeUnmount(() => {
  openEditorRequestId += 1
})

useSilentSettingRefresh(
  async () => {
    if (savingChannels.value || savingSwitchs.value || savingTime.value || savingTemplate.value) return
    await loadPageData()
  },
  {
    active: computed(() => props.active && !editorDialogOpen.value),
    isDirty: isNotificationDirty,
  },
)
</script>

<template>
  <div class="mp-setting-stack">
    <VCard id="sec-notify-channels" class="mp-setting-card">
      <VCardItem>
        <template #prepend>
          <div class="mp-setting-card__icon mp-setting-card__icon--primary">
            <VIcon icon="mdi-send-circle-outline" size="18" />
          </div>
        </template>
        <VCardTitle class="d-flex align-center gap-2">
          <span>{{ t('setting.notification.channels') }}</span>
          <span v-if="notifications.length > 0" class="mp-count-pill">{{ notifications.length }}</span>
        </VCardTitle>
        <VCardSubtitle>{{ t('setting.notification.channelsDesc') }}</VCardSubtitle>
        <template #append>
          <VBtn size="small" color="secondary" variant="tonal" rounded="lg" prepend-icon="mdi-plus">
            添加通知渠道
            <VMenu :activator="'parent'" :close-on-content-click="true">
              <VList>
                <VListItem @click="addNotification('wechat')">
                  <VListItemTitle>{{ t('setting.notification.wechat') }}</VListItemTitle>
                </VListItem>
                <VListItem @click="addNotification('telegram')">
                  <VListItemTitle>{{ t('setting.notification.telegram') }}</VListItemTitle>
                </VListItem>
                <VListItem @click="addNotification('apppush')">
                  <VListItemTitle>{{ t('setting.notification.apppush') }}</VListItemTitle>
                </VListItem>
              </VList>
            </VMenu>
          </VBtn>
        </template>
      </VCardItem>
      <VCardText v-if="invalidNotifications.length" class="pb-0">
        <VAlert type="warning" variant="tonal" density="compact" icon="mdi-alert-circle-outline">
          <div class="font-weight-medium">{{ t('setting.notification.invalidConfigTitle') }}</div>
          <ul class="mt-2 ps-5">
            <li v-for="item in invalidNotifications" :key="item.id">
              <strong>{{ item.name }}</strong>
              <span>：{{ item.errors.join('；') }}</span>
            </li>
          </ul>
          <div class="mt-2 text-body-2">{{ t('setting.notification.invalidConfigHint') }}</div>
        </VAlert>
      </VCardText>
      <VCardText>
        <Draggable
          v-if="notifications.length"
          v-model="notifications"
          handle=".cursor-move"
          item-key="id"
          tag="div"
          :component-data="{ 'class': 'grid gap-3 grid-app-card' }"
          @end="handleNotificationReorder"
        >
          <template #item="{ element }">
            <NotificationChannelCard
              :notification="element"
              :notifications="notifications"
              :persist="handleUpdateNotification"
              @close="removeNotification(element)"
            />
          </template>
        </Draggable>
        <div v-else class="mp-empty-hint">
          <VIcon icon="mdi-bell-outline" size="16" class="mp-empty-hint__icon" />
          <span>暂未添加通知渠道，可点击右上角「添加通知渠道」新增配置</span>
        </div>
      </VCardText>
    </VCard>

    <VCard id="sec-notify-templates" class="mp-setting-card">
      <VCardItem>
        <template #prepend>
          <div class="mp-setting-card__icon mp-setting-card__icon--info">
            <VIcon icon="mdi-code-braces-box" size="18" />
          </div>
        </template>
        <VCardTitle>{{ t('setting.notification.templateConfigTitle') }}</VCardTitle>
        <VCardSubtitle>{{ t('setting.notification.templateConfigDesc') }}</VCardSubtitle>
      </VCardItem>
      <VCardText>
        <div class="notification-template-grid">
          <button
            v-for="item in templateTypes"
            :key="item.type"
            type="button"
            class="notification-template-card mp-selectable-tile"
            @click="openEditor(item.type)"
          >
            <span class="template-card-icon">
              <VIcon :icon="item.icon" size="18" />
            </span>
            <span class="template-card-copy">
              <span class="template-card-title">{{ item.label }}</span>
            </span>
            <VIcon class="template-card-arrow" icon="mdi-chevron-right" size="18" />
          </button>
        </div>
      </VCardText>
    </VCard>

    <VCard id="sec-notify-scope" class="mp-setting-card">
      <VCardItem>
        <template #prepend>
          <div class="mp-setting-card__icon mp-setting-card__icon--success">
            <VIcon icon="mdi-account-group-outline" size="18" />
          </div>
        </template>
        <VCardTitle>{{ t('setting.notification.scope') }}</VCardTitle>
        <VCardSubtitle>{{ t('setting.notification.scopeDesc') }}</VCardSubtitle>
        <template v-if="savingSwitchs" #append>
          <span class="text-caption text-medium-emphasis">{{ t('common.saving') }}...</span>
        </template>
      </VCardItem>
      <VCardText>
        <div class="mp-settings-group">
          <div
            v-for="(item, index) in notificationSwitchs"
            :key="item.type || index"
            class="mp-settings-row notification-scope-row"
          >
            <div class="mp-settings-row__meta notification-scope-meta">
              <span class="notification-scope-icon" aria-hidden="true">
                <VIcon :icon="getNotificationSwitchIcon(item.type)" size="15" />
              </span>
              <span class="mp-settings-row__title">{{ getNotificationSwitchText(item.type) || item.type }}</span>
            </div>
            <div class="mp-settings-row__control notification-scope-control">
              <!-- 移动端使用单行紧凑下拉选框，将 8 项发送范围从近两屏收敛至半屏以内 -->
              <VMenu v-if="isMobile" location="bottom end" offset="4">
                <template #activator="{ props: menuProps }">
                  <button
                    v-bind="menuProps"
                    type="button"
                    class="notification-scope-picker"
                    :aria-label="`${getNotificationSwitchText(item.type) || item.type}发送范围`"
                  >
                    <span class="notification-scope-picker__label">{{ getScopeOptionLabel(item.action) }}</span>
                    <VIcon icon="mdi-chevron-down" size="15" class="notification-scope-picker__arrow" />
                  </button>
                </template>
                <VList density="compact" min-width="156">
                  <VListItem
                    v-for="opt in scopeOptions"
                    :key="opt.value"
                    :active="item.action === opt.value"
                    @click="selectNotificationSwitchAction(item, opt.value)"
                  >
                    <VListItemTitle>{{ opt.label }}</VListItemTitle>
                    <template v-if="item.action === opt.value" #append>
                      <VIcon icon="mdi-check" size="15" color="primary" />
                    </template>
                  </VListItem>
                </VList>
              </VMenu>
              <div
                v-else
                class="mp-segmented notification-scope-segmented"
                role="radiogroup"
                :aria-label="getNotificationSwitchText(item.type) || item.type"
              >
                <button
                  v-for="opt in scopeOptions"
                  :key="opt.value"
                  type="button"
                  role="radio"
                  :aria-checked="item.action === opt.value"
                  class="mp-segmented__btn"
                  :class="{ 'is-active': item.action === opt.value }"
                  @click="selectNotificationSwitchAction(item, opt.value)"
                >
                  {{ opt.label }}
                </button>
              </div>
            </div>
          </div>
        </div>
      </VCardText>
    </VCard>

    <VCard id="sec-notify-time" class="mp-setting-card">
      <VCardItem>
        <template #prepend>
          <div class="mp-setting-card__icon mp-setting-card__icon--warning">
            <VIcon icon="mdi-clock-check-outline" size="18" />
          </div>
        </template>
        <VCardTitle>{{ t('setting.notification.sendTime') }}</VCardTitle>
        <VCardSubtitle>{{ t('setting.notification.sendTimeDesc') }}</VCardSubtitle>
        <template #append>
          <VBtn
            type="button"
            size="small"
            color="primary"
            variant="tonal"
            rounded="lg"
            prepend-icon="mdi-content-save-outline"
            :loading="savingTime"
            :disabled="savingTime"
            class="px-4 text-no-wrap"
            @click="saveNotificationTime"
          >
            {{ t('common.save') }}
          </VBtn>
        </template>
      </VCardItem>
      <VCardText>
        <VForm @submit.prevent="saveNotificationTime">
          <VRow class="mp-mobile-inline-row">
            <VCol cols="6">
              <VTextField
                v-model="notificationTime.start"
                :label="t('setting.notification.startTime')"
                type="time"
                prepend-inner-icon="mdi-clock-start"
              />
            </VCol>
            <VCol cols="6">
              <VTextField
                v-model="notificationTime.end"
                :label="t('setting.notification.endTime')"
                type="time"
                prepend-inner-icon="mdi-clock-end"
              />
            </VCol>
          </VRow>
        </VForm>
      </VCardText>
    </VCard>
  </div>
</template>
<style scoped>
/* 模板入口保持黄金比例紧凑密度（64px），卡片壳层统一干净哑光样式。 */
.notification-template-grid {
  display: grid;
  gap: 13px;
  grid-template-columns: repeat(auto-fit, minmax(13.5rem, 1fr));
}

.notification-template-card {
  position: relative;
  display: flex;
  align-items: center;
  padding: 11px 14px;
  gap: 11px;
  inline-size: 100%;
  min-block-size: 56px;
  text-align: start;
}

.template-card-icon {
  display: inline-flex;
  flex: 0 0 34px;
  align-items: center;
  justify-content: center;
  border-radius: 8px;
  background: var(--mp-surface-recessed);
  block-size: 34px;
  color: rgba(var(--v-theme-on-surface), 0.78);
  inline-size: 34px;
}

.template-card-copy {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-inline-size: 0;
}

.template-card-title {
  overflow: hidden;
  color: rgb(var(--v-theme-on-surface));
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.template-card-arrow {
  flex: 0 0 auto;
  color: rgba(var(--v-theme-on-surface), 0.42);
  transition:
    color 0.18s ease,
    transform 0.18s ease;
}

.notification-template-card:hover .template-card-arrow {
  color: rgb(var(--v-theme-on-surface));
  transform: translateX(2px);
}

/* 通知发送范围：桌面端左 38.2% 类型元信息 + 右 61.8% 分段胶囊，移动端流式排布 */
.notification-scope-row {
  gap: 13px;
}

.notification-scope-meta {
  display: flex;
  flex: 1 1 38.2%;
  flex-direction: row !important;
  align-items: center;
  gap: 10px;
  min-inline-size: 0;
}

.notification-scope-icon {
  display: inline-flex;
  flex: 0 0 28px;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  background: var(--mp-tile-bg);
  block-size: 28px;
  color: rgba(var(--v-theme-on-surface), 0.72);
  inline-size: 28px;
}

.notification-scope-control {
  display: flex;
  flex: 0 1 61.8%;
  justify-content: flex-end;
}

.notification-scope-picker {
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 10px 0 11px;
  border: 1px solid var(--mp-border-subtle);
  border-radius: 8px;
  background: var(--mp-surface-recessed);
  block-size: 32px;
  color: rgb(var(--v-theme-on-surface));
  cursor: pointer;
  font-size: 12.5px;
  font-weight: 500;
  gap: 6px;
  max-inline-size: 100%;
  transition:
    background-color 0.14s var(--mp-motion-ease-standard),
    border-color 0.14s var(--mp-motion-ease-standard);
}

.notification-scope-picker:active {
  background: var(--mp-tile-hover-bg);
  border-color: rgba(var(--v-theme-primary), 0.45);
}

.notification-scope-picker__label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.notification-scope-picker__arrow {
  flex: 0 0 auto;
  color: rgba(var(--v-theme-on-surface), 0.56);
}

@media (width <= 760px) and (width > 600px) {
  .notification-scope-row {
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
  }

  .notification-scope-control {
    flex: 1 1 auto;
    justify-content: flex-start;
  }

  .notification-scope-segmented {
    display: grid;
    block-size: auto;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    inline-size: 100%;
  }
}

@media (width <= 600px) {
  .notification-scope-row {
    flex-direction: row;
    align-items: center;
    gap: 10px;
    padding-block: 8px;
  }

  .notification-scope-meta {
    flex: 1 1 auto;
    gap: 8px;
  }

  .notification-scope-control {
    flex: 0 1 auto;
    justify-content: flex-end;
    max-inline-size: 54%;
  }

  .notification-template-grid {
    gap: 8px;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .notification-template-card {
    min-block-size: 48px;
    padding: 9px 10px;
    gap: 8px;
  }

  .template-card-icon {
    flex-basis: 28px;
    block-size: 28px;
    inline-size: 28px;
  }

  .template-card-title {
    font-size: 13px;
  }

  .template-card-arrow {
    display: none;
  }
}
</style>
