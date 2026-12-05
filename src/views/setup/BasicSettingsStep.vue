<script lang="ts" setup>
import { useI18n } from '@/composables/useChineseText'
import { useSetupWizard } from '@/composables/useSetupWizard'

const { t } = useI18n()
const { wizardData, createRandomString, copyValue, validateCurrentStep } = useSetupWizard()

// 密码可见性控制
const isCurrentPasswordVisible = ref(false)
const isPasswordVisible = ref(false)
const isConfirmPasswordVisible = ref(false)

// 验证状态
const validation = computed(() => validateCurrentStep())
const hasErrors = computed(() => !validation.value.isValid)

// 密码相关验证（兼容 Vuetify clearable 置 null）
const currentPasswordError = computed(() => {
  if (!wizardData.value.basic.password) return false
  return !wizardData.value.basic.currentPassword
})

const passwordError = computed(() => {
  const pwd = wizardData.value.basic.password ?? ''
  if (!pwd) return false
  return pwd.length < 6
})

const confirmPasswordError = computed(() => {
  const pwd = wizardData.value.basic.password ?? ''
  const confirm = wizardData.value.basic.confirmPassword ?? ''
  if (!pwd) return false
  if (!confirm) return true
  return pwd !== confirm
})

const currentPasswordErrorMessage = computed(() => {
  if (currentPasswordError.value) return '修改密码请输入当前登录密码，或留空后在个人中心修改'
  return ''
})

const passwordErrorMessage = computed(() => {
  if (passwordError.value) return t('setupWizard.basic.passwordMinLength')
  return ''
})

const confirmPasswordErrorMessage = computed(() => {
  if (!wizardData.value.basic.password) return ''
  if (!wizardData.value.basic.confirmPassword) return t('setupWizard.basic.confirmPasswordRequired')
  if (confirmPasswordError.value) return t('setupWizard.basic.passwordMismatch')
  return ''
})

// API Token验证
const apiTokenError = computed(() => {
  return !wizardData.value.basic.apiToken && hasErrors.value
})

const apiTokenErrorMessage = computed(() => {
  if (apiTokenError.value) return t('setupWizard.basic.apiTokenRequired')
  return ''
})

// 用户名验证（虽然是只读的，但为了完整性）
const usernameError = computed(() => {
  return !wizardData.value.basic.username && hasErrors.value
})

const usernameErrorMessage = computed(() => {
  if (usernameError.value) return t('setupWizard.basic.usernameRequired')
  return ''
})
</script>

<template>
  <div class="setup-step">
    <div class="setup-step-head">
      <h3 class="setup-step-title">{{ t('setupWizard.basic.title') }}</h3>
      <p class="setup-step-desc">{{ t('setupWizard.basic.description') }}</p>
    </div>
    <div class="mp-section setup-step-panel">
      <VForm @submit.prevent="() => {}">
        <VRow>
          <VCol cols="12" md="6">
            <VTextField
              v-model="wizardData.basic.appDomain"
              :label="t('setupWizard.basic.appDomain')"
              :hint="t('setupWizard.basic.appDomainHint')"
              placeholder="http://localhost:3000"
              prepend-inner-icon="mdi-web"
            />
          </VCol>
          <VCol cols="12" md="6">
            <VTextField
              v-model="wizardData.basic.username"
              :label="t('user.username')"
              :hint="t('setupWizard.basic.currentUserHint')"
              prepend-inner-icon="mdi-account"
              readonly
              :error="usernameError"
              :error-messages="usernameError ? [usernameErrorMessage] : []"
            />
          </VCol>
          <VCol cols="12" md="6">
            <VTextField
              :model-value="wizardData.basic.password"
              @update:model-value="wizardData.basic.password = $event ?? ''"
              :type="isPasswordVisible ? 'text' : 'password'"
              :label="t('user.password')"
              :placeholder="t('setupWizard.basic.passwordOptionalHint')"
              prepend-inner-icon="mdi-lock"
              :append-inner-icon="isPasswordVisible ? 'mdi-eye-off-outline' : 'mdi-eye-outline'"
              @click:append-inner="isPasswordVisible = !isPasswordVisible"
              :error="passwordError"
              :error-messages="passwordError ? [passwordErrorMessage] : []"
              clearable
            />
          </VCol>
          <VCol cols="12" md="6">
            <VTextField
              :model-value="wizardData.basic.confirmPassword"
              @update:model-value="wizardData.basic.confirmPassword = $event ?? ''"
              :type="isConfirmPasswordVisible ? 'text' : 'password'"
              :label="t('user.confirmPassword')"
              prepend-inner-icon="mdi-lock-check"
              :append-inner-icon="isConfirmPasswordVisible ? 'mdi-eye-off-outline' : 'mdi-eye-outline'"
              @click:append-inner="isConfirmPasswordVisible = !isConfirmPasswordVisible"
              :disabled="!wizardData.basic.password"
              :error="confirmPasswordError"
              :error-messages="confirmPasswordError ? [confirmPasswordErrorMessage] : []"
              clearable
            />
          </VCol>
          <VCol v-if="wizardData.basic.password" cols="12" md="6">
            <VTextField
              :model-value="wizardData.basic.currentPassword"
              @update:model-value="wizardData.basic.currentPassword = $event ?? ''"
              :type="isCurrentPasswordVisible ? 'text' : 'password'"
              label="当前登录密码"
              placeholder="修改密码需验证当前登录密码"
              hint="若不修改密码请留空新密码，或完成后在个人中心修改"
              prepend-inner-icon="mdi-shield-lock-outline"
              :append-inner-icon="isCurrentPasswordVisible ? 'mdi-eye-off-outline' : 'mdi-eye-outline'"
              @click:append-inner="isCurrentPasswordVisible = !isCurrentPasswordVisible"
              :error="currentPasswordError"
              :error-messages="currentPasswordError ? [currentPasswordErrorMessage] : []"
              clearable
            />
          </VCol>
          <VCol cols="12" md="6">
            <VTextField
              v-model="wizardData.basic.ocrHost"
              :label="t('setting.system.ocrHost')"
              :hint="t('setting.system.ocrHostHint')"
              placeholder="https://movie-pilot.org"
              prepend-inner-icon="mdi-text-recognition"
            />
          </VCol>
          <VCol cols="12" md="6">
            <VTextField
              v-model="wizardData.basic.proxyHost"
              :label="t('setting.system.proxyHost')"
              :hint="t('setting.system.proxyHostHint')"
              placeholder="http://127.0.0.1:7890"
              prepend-inner-icon="mdi-server-network"
            />
          </VCol>
          <VCol cols="12" md="6">
            <VTextField
              v-model="wizardData.basic.githubToken"
              :label="t('setting.system.githubToken')"
              :placeholder="t('setting.system.githubTokenFormat')"
              :hint="t('setting.system.githubTokenHint')"
              prepend-inner-icon="mdi-github"
            />
          </VCol>
          <VCol cols="12" md="6">
            <VTextField
              v-model="wizardData.basic.apiToken"
              :label="t('setupWizard.basic.apiToken')"
              :hint="t('setupWizard.basic.apiTokenHint')"
              prepend-inner-icon="mdi-key"
              :append-inner-icon="wizardData.basic.apiToken ? 'mdi-content-copy' : 'mdi-reload'"
              @click:append-inner="
                wizardData.basic.apiToken ? copyValue(wizardData.basic.apiToken) : createRandomString()
              "
              :error="apiTokenError"
              :error-messages="apiTokenError ? [apiTokenErrorMessage] : []"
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
</style>
