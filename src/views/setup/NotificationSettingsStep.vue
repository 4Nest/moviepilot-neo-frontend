<script lang="ts" setup>
import { useI18n } from '@/composables/useChineseText'
import { useSetupWizard } from '@/composables/useSetupWizard'
import { getLogoUrl } from '@/utils/imageUtils'

const { t } = useI18n()
const { wizardData, selectNotification, validationErrors } = useSetupWizard()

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
</script>

<template>
  <div class="setup-step">
    <div class="setup-step-head">
      <h3 class="setup-step-title">{{ t('setupWizard.notification.title') }}</h3>
      <p class="setup-step-desc">{{ t('setupWizard.notification.description') }}</p>
    </div>

    <!-- 通知选择 -->
    <div class="mp-section setup-section">
      <div class="setup-section__label">{{ t('setupWizard.notification.type') }}</div>
      <div class="setup-choice-grid setup-choice-grid--2">
        <button
          v-for="ch in [
            { type: 'wechat', label: '企业微信' },
            { type: 'telegram', label: 'Telegram' },
          ] as const"
          :key="ch.type"
          type="button"
          class="mp-selectable-tile setup-choice-card"
          :class="{ 'is-selected': wizardData.notification.type === ch.type }"
          @click="selectNotification(ch.type)"
        >
          <span class="setup-choice-card__logo" aria-hidden="true">
            <VImg
              :src="getLogoUrl(ch.type)"
              height="36"
              width="36"
              :max-width="36"
              :max-height="36"
              contain
              class="mx-auto flex-grow-0 flex-shrink-0"
            />
          </span>
          <span class="setup-choice-card__title">{{ ch.label }}</span>
        </button>
      </div>
    </div>

    <!-- 通知配置 -->
    <div v-if="wizardData.notification.type" class="mp-section setup-step-panel">
      <VForm @submit.prevent="() => {}">
        <VRow>
          <VCol cols="12">
            <VAutocomplete
              v-model="wizardData.notification.switchs"
              :items="notificationTypes"
              :label="t('notification.type')"
              multiple
              clearable
              chips
              prepend-inner-icon="mdi-bell-outline"
            />
          </VCol>
        </VRow>
        <VRow v-if="wizardData.notification.type === 'wechat'">
          <VCol cols="12" md="6">
            <VTextField
              v-model="wizardData.notification.name"
              :label="t('notification.name')"
              :placeholder="t('notification.nameRequired')"
              :error="validationErrors.notification.name"
              :error-messages="validationErrors.notification.name ? [t('notification.nameRequired')] : []"
              prepend-inner-icon="mdi-label"
              required
            />
          </VCol>
          <VCol cols="12" md="6">
            <VTextField
              v-model="wizardData.notification.config.WECHAT_CORPID"
              :label="t('notification.wechat.corpId')"
              :hint="t('notification.wechat.corpIdHint')"
              :error="validationErrors.notification.WECHAT_CORPID"
              :error-messages="
                validationErrors.notification.WECHAT_CORPID ? [t('notification.wechat.corpIdRequired')] : []
              "
              prepend-inner-icon="mdi-domain"
              required
            />
          </VCol>
          <VCol cols="12" md="6">
            <VTextField
              v-model="wizardData.notification.config.WECHAT_APP_ID"
              :label="t('notification.wechat.appId')"
              :hint="t('notification.wechat.appIdHint')"
              :error="validationErrors.notification.WECHAT_APP_ID"
              :error-messages="
                validationErrors.notification.WECHAT_APP_ID ? [t('notification.wechat.appIdRequired')] : []
              "
              prepend-inner-icon="mdi-application"
              required
            />
          </VCol>
          <VCol cols="12" md="6">
            <VTextField
              v-model="wizardData.notification.config.WECHAT_APP_SECRET"
              :label="t('notification.wechat.appSecret')"
              :hint="t('notification.wechat.appSecretHint')"
              :error="validationErrors.notification.WECHAT_APP_SECRET"
              :error-messages="
                validationErrors.notification.WECHAT_APP_SECRET ? [t('notification.wechat.appSecretRequired')] : []
              "
              prepend-inner-icon="mdi-key"
              required
            />
          </VCol>
          <VCol cols="12" md="6">
            <VTextField
              v-model="wizardData.notification.config.WECHAT_PROXY"
              :label="t('notification.wechat.proxy')"
              :hint="t('notification.wechat.proxyHint')"
              prepend-inner-icon="mdi-server-network"
            />
          </VCol>
          <VCol cols="12" md="6">
            <VTextField
              v-model="wizardData.notification.config.WECHAT_TOKEN"
              :label="t('notification.wechat.token')"
              :hint="t('notification.wechat.tokenHint')"
              prepend-inner-icon="mdi-key-variant"
            />
          </VCol>
          <VCol cols="12" md="6">
            <VTextField
              v-model="wizardData.notification.config.WECHAT_ENCODING_AESKEY"
              :label="t('notification.wechat.encodingAesKey')"
              :hint="t('notification.wechat.encodingAesKeyHint')"
              prepend-inner-icon="mdi-lock"
            />
          </VCol>
          <VCol cols="12" md="6">
            <VTextField
              v-model="wizardData.notification.config.WECHAT_ADMINS"
              :label="t('notification.wechat.admins')"
              :placeholder="t('notification.wechat.adminsPlaceholder')"
              :hint="t('notification.wechat.adminsHint')"
              prepend-inner-icon="mdi-account-supervisor"
            />
          </VCol>
        </VRow>
        <VRow v-else-if="wizardData.notification.type === 'telegram'">
          <VCol cols="12" md="6">
            <VTextField
              v-model="wizardData.notification.name"
              :label="t('notification.name')"
              :placeholder="t('notification.nameRequired')"
              :error="validationErrors.notification.name"
              :error-messages="validationErrors.notification.name ? [t('notification.nameRequired')] : []"
              prepend-inner-icon="mdi-label"
              required
            />
          </VCol>
          <VCol cols="12" md="6">
            <VTextField
              v-model="wizardData.notification.config.TELEGRAM_TOKEN"
              :label="t('notification.telegram.token')"
              :hint="t('notification.telegram.tokenHint')"
              :error="validationErrors.notification.TELEGRAM_TOKEN"
              :error-messages="
                validationErrors.notification.TELEGRAM_TOKEN ? [t('notification.telegram.tokenRequired')] : []
              "
              prepend-inner-icon="mdi-key"
              required
            />
          </VCol>
          <VCol cols="12" md="6">
            <VTextField
              v-model="wizardData.notification.config.TELEGRAM_CHAT_ID"
              :label="t('notification.telegram.chatId')"
              :hint="t('notification.telegram.chatIdHint')"
              :error="validationErrors.notification.TELEGRAM_CHAT_ID"
              :error-messages="
                validationErrors.notification.TELEGRAM_CHAT_ID ? [t('notification.telegram.chatIdRequired')] : []
              "
              prepend-inner-icon="mdi-chat"
              required
            />
          </VCol>
          <VCol cols="12" md="6">
            <VTextField
              v-model="wizardData.notification.config.TELEGRAM_USERS"
              :label="t('notification.telegram.users')"
              :placeholder="t('notification.telegram.usersPlaceholder')"
              :hint="t('notification.telegram.usersHint')"
              prepend-inner-icon="mdi-account-group"
            />
          </VCol>
          <VCol cols="12" md="6">
            <VTextField
              v-model="wizardData.notification.config.TELEGRAM_ADMINS"
              :label="t('notification.telegram.admins')"
              :placeholder="t('notification.telegram.adminsPlaceholder')"
              :hint="t('notification.telegram.adminsHint')"
              prepend-inner-icon="mdi-account-supervisor"
            />
          </VCol>
          <VCol cols="12" md="6">
            <VTextField
              v-model="wizardData.notification.config.API_URL"
              :label="t('notification.telegram.apiUrl')"
              :placeholder="t('notification.telegram.apiUrlPlaceholder')"
              :hint="t('notification.telegram.apiUrlHint')"
              prepend-inner-icon="mdi-web"
            />
          </VCol>
          <VCol cols="12">
            <VSwitch
              :model-value="wizardData.notification.config.TELEGRAM_RICH_MESSAGE !== false"
              :label="t('notification.telegram.richMessage')"
              :hint="t('notification.telegram.richMessageHint')"
              persistent-hint
              color="primary"
              inset
              density="compact"
              @update:model-value="value => (wizardData.notification.config.TELEGRAM_RICH_MESSAGE = Boolean(value))"
            />
          </VCol>
        </VRow>
      </VForm>
    </div>
  </div>
</template>

<style scoped>
.setup-step-head {
  margin-block-end: 16px;
}

.setup-step-title {
  margin: 0;
  color: rgb(var(--v-theme-on-surface));
  font-size: 16px;
  font-weight: 600;
  line-height: 1.35;
}

.setup-step-desc {
  margin: 4px 0 0;
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  font-size: 12.5px;
  line-height: 1.45;
}

.setup-section__label {
  color: rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity));
  font-size: 13.5px;
  font-weight: 600;
  margin-block-end: 10px;
}

.setup-choice-grid {
  display: grid;
  gap: 13px;
}

.setup-choice-grid--2 {
  grid-template-columns: repeat(auto-fill, minmax(160px, 220px));
}

.setup-choice-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 13px;
  gap: 8px;
}

.setup-choice-card__logo {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--mp-hairline);
  border-radius: 10px;
  background: var(--mp-surface-recessed);
  block-size: 46px;
  inline-size: 46px;
}

.setup-choice-card__title {
  color: rgb(var(--v-theme-on-surface));
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.35;
}

.setup-step-panel {
  border-block-start: 1px solid var(--mp-hairline);
  padding-block-start: 16px;
}
</style>
