<script setup lang="ts">
import api, { getApiErrorMessage } from '@/api'
import type { ApiResponse, NotificationConf } from '@/api/types'
import { useToast } from 'vue-toastification'
import { cloneDeep } from 'lodash-es'
import { useI18n } from '@/composables/useChineseText'
import { useDisplay } from 'vuetify'

// 显示器宽度
const display = useDisplay()

const { t } = useI18n()

// 定义输入
const props = defineProps({
  modelValue: {
    type: Boolean,
    default: true,
  },
  // 单个通知
  notification: {
    type: Object as PropType<NotificationConf>,
    required: true,
  },
  // 所有通知
  notifications: {
    type: Array as PropType<NotificationConf[]>,
    required: true,
  },
  // 异步直存回调：提供时弹窗内直接持久化，成功后再关闭弹窗，失败保持打开不丢失输入
  persist: {
    type: Function as PropType<(notification: NotificationConf, oldName: string) => Promise<boolean> | boolean>,
    default: undefined,
  },
})

// 定义触发的自定义事件
const emit = defineEmits(['update:modelValue', 'close', 'change', 'done'])

// 提示框
const $toast = useToast()
const testing = ref(false)
const saving = ref(false)

/** 提取后端校验或发送失败原因。 */
function getErrorMessage(error: unknown): string {
  return getApiErrorMessage(error) || t('setting.notification.testFailed')
}

/** 使用弹窗内尚未保存的配置发送真实测试消息。 */
async function testNotification() {
  ensureWechatConfigDefaults(notificationInfo.value)
  ensureTelegramConfigDefaults(notificationInfo.value)
  testing.value = true
  try {
    const result = (await api.post('system/notification/test', notificationInfo.value)) as ApiResponse
    if (result.success) $toast.success(result.message || t('setting.notification.testSuccess'))
    else $toast.error(result.message || t('setting.notification.testFailed'))
  } catch (error) {
    $toast.error(getErrorMessage(error))
  } finally {
    testing.value = false
  }
}

// 通知详情弹窗
const notificationInfoDialog = computed({
  get: () => props.modelValue,
  set: value => {
    emit('update:modelValue', value)
    if (!value) emit('close')
  },
})

// 通知详情
const notificationInfo = ref<NotificationConf>({
  name: '',
  type: 'telegram',
  enabled: false,
  config: {},
})

const appPushManualPanel = ref<string>()
const appPushRotating = ref(false)
const appPushCanRotate = computed(() => {
  const saved = props.notifications.find(item => item.id === notificationInfo.value.id)
  return Boolean(
    saved?.enabled &&
    saved.type === 'apppush' &&
    saved.name === notificationInfo.value.name &&
    !saved.config?.PUSH_RELAY_KEY &&
    !notificationInfo.value.config?.PUSH_RELAY_KEY &&
    String(saved.config?.PUSH_SERVER_URL || '').trim() ===
      String(notificationInfo.value.config?.PUSH_SERVER_URL || '').trim(),
  )
})

/** 仅为已保存的渠道发起轮换，草稿地址和手工密钥不会进入此请求。 */
async function rotateAppPush() {
  if (!appPushCanRotate.value) return
  appPushRotating.value = true
  try {
    const result = (await api.post('notification/app/instance', {
      action: 'rotate',
      source: notificationInfo.value.name,
    })) as ApiResponse
    if (result.success) $toast.success(t('notification.apppush.rotated'))
    else $toast.error(result.message || t('notification.apppush.rotateFailed'))
  } catch (error) {
    $toast.error(getApiErrorMessage(error) || t('notification.apppush.rotateFailed'))
  } finally {
    appPushRotating.value = false
  }
}

// 消息类型下拉字典
const notificationTypes = [
  { value: '资源下载', title: t('notificationSwitch.resourceDownload') },
  { value: '整理入库', title: t('notificationSwitch.organize') },
  { value: '订阅', title: t('notificationSwitch.subscribe') },
  { value: '站点', title: t('notificationSwitch.site') },
  { value: '媒体服务器', title: t('notificationSwitch.mediaServer') },
  { value: '手动处理', title: t('notificationSwitch.manual') },
  { value: '插件', title: t('notificationSwitch.plugin') },
  { value: '其它', title: t('notificationSwitch.other') },
]

/** 补齐企业微信通知的默认配置。 */
function ensureWechatConfigDefaults(notification: NotificationConf) {
  if (notification.type !== 'wechat') {
    return
  }
  if (!notification.config) {
    notification.config = {}
  }
  if (!notification.config.WECHAT_MODE) {
    notification.config.WECHAT_MODE = 'app'
  }
  if (!notification.config.WECHAT_BOT_WS_URL) {
    notification.config.WECHAT_BOT_WS_URL = 'wss://openws.work.weixin.qq.com'
  }
}

const isWechatBotMode = computed({
  get: () => notificationInfo.value.config?.WECHAT_MODE === 'bot',
  set: value => {
    if (!notificationInfo.value.config) {
      notificationInfo.value.config = {}
    }
    notificationInfo.value.config.WECHAT_MODE = value ? 'bot' : 'app'
    if (value && !notificationInfo.value.config.WECHAT_BOT_WS_URL) {
      notificationInfo.value.config.WECHAT_BOT_WS_URL = 'wss://openws.work.weixin.qq.com'
    }
  },
})

/** 补齐 Telegram 通知的默认配置（默认启用官方 Rich Message）。 */
function ensureTelegramConfigDefaults(notification: NotificationConf) {
  if (notification.type !== 'telegram') {
    return
  }
  if (!notification.config) {
    notification.config = {}
  }
  if (notification.config.TELEGRAM_RICH_MESSAGE === undefined) {
    notification.config.TELEGRAM_RICH_MESSAGE = true
  }
}

const isTelegramRichMessage = computed({
  get: () => notificationInfo.value.config?.TELEGRAM_RICH_MESSAGE !== false,
  set: value => {
    if (!notificationInfo.value.config) {
      notificationInfo.value.config = {}
    }
    notificationInfo.value.config.TELEGRAM_RICH_MESSAGE = Boolean(value)
  },
})

/** 初始化通知渠道编辑数据。 */
function openNotificationInfoDialog() {
  notificationInfo.value = cloneDeep(props.notification)
  appPushManualPanel.value = notificationInfo.value.config?.PUSH_RELAY_KEY ? 'manual' : undefined
  ensureWechatConfigDefaults(notificationInfo.value)
  ensureTelegramConfigDefaults(notificationInfo.value)
  notificationInfoDialog.value = true
}

/** 保存通知渠道编辑结果并通知父级刷新。 */
async function saveNotificationInfo() {
  if (saving.value) return
  // 为空不保存，跳出警告框
  if (!notificationInfo.value.name?.trim()) {
    $toast.error(t('notification.name') + t('common.required'))
    return
  }
  notificationInfo.value.name = notificationInfo.value.name.trim()
  // 重名判断
  if (props.notifications.some(item => item.name === notificationInfo.value.name && item !== props.notification)) {
    $toast.error(t('notification.channel') + `【${notificationInfo.value.name}】` + t('common.exists'))
    return
  }
  ensureWechatConfigDefaults(notificationInfo.value)
  ensureTelegramConfigDefaults(notificationInfo.value)
  if (props.persist) {
    saving.value = true
    try {
      const ok = await props.persist(cloneDeep(notificationInfo.value), props.notification.name)
      if (ok !== false) {
        notificationInfoDialog.value = false
        emit('done')
      }
    } finally {
      saving.value = false
    }
    return
  }
  notificationInfoDialog.value = false
  emit('change', notificationInfo.value, props.notification.name)
  emit('done')
}

onMounted(() => {
  openNotificationInfoDialog()
})
</script>

<template>
  <VDialog
    v-if="notificationInfoDialog"
    v-model="notificationInfoDialog"
    scrollable
    max-width="44rem"
    :fullscreen="!display.mdAndUp.value"
  >
    <VCard class="mp-dialog-card">
      <VCardItem class="mp-dialog-header">
        <template #prepend>
          <VIcon icon="mdi-bell-cog-outline" size="20" class="me-2 text-primary" />
        </template>
        <VCardTitle>{{ t('common.config') }}</VCardTitle>
        <VCardSubtitle>{{ props.notification.name }}</VCardSubtitle>
      </VCardItem>
      <VDialogCloseBtn v-model="notificationInfoDialog" :disabled="saving" />
      <hr class="mp-hairline" />
      <VCardText class="mp-dialog-body">
        <VForm class="mp-form-sections">
          <!-- 状态与通知类型分组卡片 -->
          <section class="mp-form-section">
            <div class="mp-well mp-channel-header-well">
              <div class="mp-setting-row">
                <VSwitch
                  v-model="notificationInfo.enabled"
                  :label="t('notification.enabled')"
                  color="primary"
                  inset
                  density="compact"
                  hide-details
                />
              </div>
              <div class="mp-setting-subpanel">
                <VAutocomplete
                  v-model="notificationInfo.switchs"
                  :items="notificationTypes"
                  :label="t('notification.type')"
                  multiple
                  clearable
                  chips
                  hide-details
                  prepend-inner-icon="mdi-bell-outline"
                />
              </div>
            </div>
          </section>

          <template v-if="notificationInfo.type == 'wechat'">
            <section class="mp-form-section">
              <div class="mp-well mp-channel-toggle-well">
                <div class="mp-setting-row" :title="t('notification.wechat.useBotModeHint')">
                  <VSwitch
                    v-model="isWechatBotMode"
                    :label="t('notification.wechat.useBotMode')"
                    hide-details
                    color="primary"
                    inset
                    density="compact"
                  />
                </div>
              </div>
            </section>

            <section class="mp-form-section">
              <VRow class="mp-form-grid">
                <VCol cols="12" sm="6">
                  <VTextField
                    v-model="notificationInfo.name"
                    :label="t('notification.name')"
                    prepend-inner-icon="mdi-label"
                  />
                </VCol>
                <template v-if="isWechatBotMode">
                  <VCol cols="12" sm="6">
                    <VTextField
                      v-model="notificationInfo.config.WECHAT_BOT_ID"
                      :label="t('notification.wechat.botId')"
                      prepend-inner-icon="mdi-robot"
                    />
                  </VCol>
                  <VCol cols="12" sm="6">
                    <VTextField
                      v-model="notificationInfo.config.WECHAT_BOT_SECRET"
                      type="password"
                      :label="t('notification.wechat.botSecret')"
                      prepend-inner-icon="mdi-key"
                    />
                  </VCol>
                  <VCol cols="12" sm="6">
                    <VTextField
                      v-model="notificationInfo.config.WECHAT_BOT_CHAT_ID"
                      :label="t('notification.wechat.botChatId')"
                      :placeholder="t('notification.wechat.botChatIdPlaceholder')"
                      :hint="t('notification.wechat.botChatIdHint')"
                      prepend-inner-icon="mdi-chat-processing"
                    />
                  </VCol>
                  <VCol cols="12" sm="6">
                    <VTextField
                      v-model="notificationInfo.config.WECHAT_BOT_WS_URL"
                      :label="t('notification.wechat.botWsUrl')"
                      :hint="t('notification.wechat.botWsUrlHint')"
                      prepend-inner-icon="mdi-lan-connect"
                    />
                  </VCol>
                  <VCol cols="12" sm="6">
                    <VTextField
                      v-model="notificationInfo.config.WECHAT_ADMINS"
                      :label="t('notification.wechat.admins')"
                      :placeholder="t('notification.wechat.adminsPlaceholder')"
                      prepend-inner-icon="mdi-account-supervisor"
                    />
                  </VCol>
                </template>
                <template v-else>
                  <VCol cols="12" sm="6">
                    <VTextField
                      v-model="notificationInfo.config.WECHAT_CORPID"
                      :label="t('notification.wechat.corpId')"
                      prepend-inner-icon="mdi-domain"
                    />
                  </VCol>
                  <VCol cols="12" sm="6">
                    <VTextField
                      v-model="notificationInfo.config.WECHAT_APP_ID"
                      :label="t('notification.wechat.appId')"
                      prepend-inner-icon="mdi-application"
                    />
                  </VCol>
                  <VCol cols="12" sm="6">
                    <VTextField
                      v-model="notificationInfo.config.WECHAT_APP_SECRET"
                      type="password"
                      :label="t('notification.wechat.appSecret')"
                      prepend-inner-icon="mdi-key"
                    />
                  </VCol>
                  <VCol cols="12" sm="6">
                    <VTextField
                      v-model="notificationInfo.config.WECHAT_PROXY"
                      :label="t('notification.wechat.proxy')"
                      :hint="t('notification.wechat.proxyHint')"
                      prepend-inner-icon="mdi-server-network"
                    />
                  </VCol>
                  <VCol cols="12" sm="6">
                    <VTextField
                      v-model="notificationInfo.config.WECHAT_TOKEN"
                      type="password"
                      :label="t('notification.wechat.token')"
                      :hint="t('notification.wechat.tokenHint')"
                      prepend-inner-icon="mdi-key-variant"
                    />
                  </VCol>
                  <VCol cols="12" sm="6">
                    <VTextField
                      v-model="notificationInfo.config.WECHAT_ENCODING_AESKEY"
                      type="password"
                      :label="t('notification.wechat.encodingAesKey')"
                      :hint="t('notification.wechat.encodingAesKeyHint')"
                      prepend-inner-icon="mdi-lock"
                    />
                  </VCol>
                  <VCol cols="12" sm="6">
                    <VTextField
                      v-model="notificationInfo.config.WECHAT_ADMINS"
                      :label="t('notification.wechat.admins')"
                      :placeholder="t('notification.wechat.adminsPlaceholder')"
                      prepend-inner-icon="mdi-account-supervisor"
                    />
                  </VCol>
                </template>
              </VRow>
            </section>
          </template>

          <template v-else-if="notificationInfo.type == 'telegram'">
            <section class="mp-form-section">
              <div class="mp-well mp-channel-toggle-well">
                <div class="mp-setting-row" :title="t('notification.telegram.richMessageHint')">
                  <VSwitch
                    v-model="isTelegramRichMessage"
                    :label="t('notification.telegram.richMessage')"
                    hide-details
                    color="primary"
                    inset
                    density="compact"
                  />
                </div>
                <p class="mp-toggle-hint">{{ t('notification.telegram.richMessageHint') }}</p>
              </div>
            </section>

            <section class="mp-form-section">
              <VRow class="mp-form-grid">
                <VCol cols="12" sm="6">
                  <VTextField
                    v-model="notificationInfo.name"
                    :label="t('notification.name')"
                    prepend-inner-icon="mdi-label"
                  />
                </VCol>
                <VCol cols="12" sm="6">
                  <VTextField
                    v-model="notificationInfo.config.TELEGRAM_TOKEN"
                    type="password"
                    :label="t('notification.telegram.token')"
                    :hint="t('notification.telegram.tokenHint')"
                    prepend-inner-icon="mdi-key"
                  />
                </VCol>
                <VCol cols="12" sm="6">
                  <VTextField
                    v-model="notificationInfo.config.TELEGRAM_CHAT_ID"
                    :label="t('notification.telegram.chatId')"
                    :hint="t('notification.telegram.chatIdHint')"
                    prepend-inner-icon="mdi-chat"
                  />
                </VCol>
                <VCol cols="12" sm="6">
                  <VTextField
                    v-model="notificationInfo.config.TELEGRAM_USERS"
                    :label="t('notification.telegram.users')"
                    :placeholder="t('notification.telegram.usersPlaceholder')"
                    :hint="t('notification.telegram.usersHint')"
                    prepend-inner-icon="mdi-account-group"
                  />
                </VCol>
                <VCol cols="12" sm="6">
                  <VTextField
                    v-model="notificationInfo.config.TELEGRAM_ADMINS"
                    :label="t('notification.telegram.admins')"
                    :placeholder="t('notification.telegram.adminsPlaceholder')"
                    prepend-inner-icon="mdi-account-supervisor"
                  />
                </VCol>
                <VCol cols="12" sm="6">
                  <VTextField
                    v-model="notificationInfo.config.API_URL"
                    :label="t('notification.telegram.apiUrl')"
                    :placeholder="t('notification.telegram.apiUrlPlaceholder')"
                    prepend-inner-icon="mdi-web"
                  />
                </VCol>
              </VRow>
            </section>
          </template>

          <section v-else-if="notificationInfo.type == 'apppush'" class="mp-form-section">
            <VRow class="mp-form-grid">
              <VCol cols="12">
                <VTextField
                  v-model="notificationInfo.name"
                  :label="t('notification.name')"
                  prepend-inner-icon="mdi-label"
                />
              </VCol>
              <VCol cols="12">
                <VTextField
                  v-model="notificationInfo.config.PUSH_SERVER_URL"
                  :label="t('notification.apppush.server')"
                  placeholder="https://push.example.com"
                  :hint="t('notification.apppush.serverHint')"
                  prepend-inner-icon="mdi-server-network"
                />
              </VCol>
              <VCol cols="12">
                <VExpansionPanels v-model="appPushManualPanel" variant="accordion" flat class="mp-expansion-panel">
                  <VExpansionPanel value="manual" :title="t('notification.apppush.manual')">
                    <VExpansionPanelText>
                      <VTextField
                        v-model="notificationInfo.config.PUSH_RELAY_KEY"
                        type="password"
                        autocomplete="new-password"
                        :label="t('notification.apppush.key')"
                        :hint="t('notification.apppush.keyHint')"
                        prepend-inner-icon="mdi-key"
                      />
                    </VExpansionPanelText>
                  </VExpansionPanel>
                </VExpansionPanels>
              </VCol>
              <VCol cols="12">
                <div class="mp-inline-note mp-inline-note--info">
                  <VIcon icon="mdi-information-outline" size="18" />
                  <span>{{ t('notification.apppush.hint') }}</span>
                </div>
              </VCol>
              <VCol v-if="appPushCanRotate" cols="12">
                <VBtn
                  color="default"
                  variant="tonal"
                  size="small"
                  :loading="appPushRotating"
                  prepend-icon="mdi-key-change"
                  @click="rotateAppPush"
                >
                  {{ t('notification.apppush.rotate') }}
                </VBtn>
              </VCol>
            </VRow>
          </section>
        </VForm>
      </VCardText>
      <hr class="mp-hairline" />
      <VCardActions class="app-dialog-actions mp-dialog-footer">
        <VBtn
          color="default"
          variant="tonal"
          size="small"
          :loading="testing"
          prepend-icon="mdi-send-check-outline"
          @click="testNotification"
        >
          {{ t('setting.notification.sendTest') }}
        </VBtn>
        <VSpacer />
        <VBtn color="default" variant="text" size="small" :disabled="saving" @click="notificationInfoDialog = false">
          {{ t('common.cancel') }}
        </VBtn>
        <VBtn
          color="primary"
          variant="flat"
          size="small"
          class="px-4"
          :loading="saving"
          :disabled="saving"
          @click="saveNotificationInfo"
        >
          {{ t('common.save') }}
        </VBtn>
      </VCardActions>
    </VCard>
  </VDialog>
</template>

<style lang="scss" scoped>
.mp-dialog-header {
  padding-block: 14px;
  padding-inline: 22px 48px;
}

.mp-dialog-body {
  padding: 18px 22px !important;
}

.mp-dialog-footer {
  gap: 8px;
  padding: 10px 20px !important;
}

.mp-form-sections {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.mp-form-grid {
  row-gap: 6px;
}

.mp-channel-header-well {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
}

.mp-channel-toggle-well {
  padding: 10px 14px;
}

.mp-toggle-hint {
  margin: 4px 0 0;
  color: rgba(var(--v-theme-on-surface), 0.62);
  font-size: 0.78rem;
  line-height: 1.45;
}

.mp-expansion-panel {
  overflow: hidden;
  border-radius: 10px !important;

  :deep(.v-expansion-panel) {
    border: 0 !important;
    background: var(--mp-surface-recessed);
  }
}

@media (max-width: 599.98px) {
  .mp-dialog-body {
    padding: 16px !important;
  }
}
</style>
