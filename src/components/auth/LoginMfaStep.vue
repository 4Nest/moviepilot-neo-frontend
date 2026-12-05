<script setup lang="ts">
import { useI18n } from '@/composables/useChineseText'
import type { MfaMethod } from '@/types/auth'

interface Props {
  /** 当前验证步骤的错误信息。 */
  errorMessage: string
  /** 密码验证通过后服务端声明的可用方式。 */
  methods: MfaMethod[]
  /** OTP 提交状态。 */
  otpLoading: boolean
  /** 当前输入的 OTP。 */
  otpPassword: string
}

const props = defineProps<Props>()

const emit = defineEmits<{
  (event: 'back'): void
  (event: 'otp'): void
  (event: 'update:otpPassword', value: string): void
}>()

const { t } = useI18n()
const hasOtp = computed(() => props.methods.includes('otp'))
</script>

<template>
  <section class="mfa-step" :class="{ 'mfa-step--unavailable': !hasOtp }" aria-labelledby="mfa-step-title">
    <header class="mfa-step__header">
      <VBtn
        data-testid="mfa-back"
        class="mfa-step__back"
        icon="mdi-arrow-left"
        size="small"
        variant="text"
        :aria-label="t('login.mfa.back')"
        :disabled="props.otpLoading"
        @click="emit('back')"
      />
      <h2 id="mfa-step-title" class="mfa-step__title">{{ t('login.secondaryVerification') }}</h2>
      <span class="mfa-step__header-spacer" aria-hidden="true" />
    </header>

    <form v-if="hasOtp" data-testid="mfa-otp-form" class="mfa-step__method" @submit.prevent="emit('otp')">
      <p class="mfa-step__description">{{ t('login.mfa.otpPrompt') }}</p>
      <div class="mfa-step__field-group">
        <label class="mfa-step__label" for="mfa-otp-code">{{ t('login.otpCode') }}</label>
        <div class="mfa-step__field">
          <span class="mfa-step__field-icon-shell" aria-hidden="true">
            <VIcon icon="mdi-shield-key-outline" size="18" class="mfa-step__field-icon" />
          </span>
          <input
            id="mfa-otp-code"
            :value="props.otpPassword"
            class="mfa-step__input"
            type="text"
            name="otp"
            autocomplete="one-time-code"
            inputmode="numeric"
            maxlength="6"
            :placeholder="t('login.otpCode')"
            :aria-label="t('login.otpCode')"
            autofocus
            :disabled="props.otpLoading"
            @input="emit('update:otpPassword', ($event.target as HTMLInputElement).value)"
          />
        </div>
      </div>
      <VBtn
        block
        type="submit"
        color="primary"
        class="mfa-step__submit"
        prepend-icon="mdi-login"
        :loading="props.otpLoading"
        :disabled="!props.otpPassword"
      >
        {{ t('login.loginWithOtp') }}
      </VBtn>
    </form>

    <VAlert v-if="props.errorMessage" class="mfa-step__alert" type="error" variant="tonal" role="alert">
      {{ props.errorMessage }}
    </VAlert>
  </section>
</template>

<style scoped>
.mfa-step {
  display: flex;
  flex-direction: column;
}

.mfa-step__header {
  display: grid;
  align-items: center;
  grid-template-columns: 36px 1fr 36px;
  margin-block-end: 12px;
}

.mfa-step__back {
  border-radius: 8px !important;
  block-size: 34px !important;
  color: rgba(var(--v-theme-on-surface), 0.72) !important;
  inline-size: 34px !important;
  min-inline-size: 34px !important;
}

.mfa-step__back:hover {
  background-color: var(--mp-tile-hover-bg) !important;
  color: rgb(var(--v-theme-on-surface)) !important;
}

.mfa-step__header-spacer {
  inline-size: 36px;
}

.mfa-step__title {
  margin: 0;
  color: rgba(var(--v-theme-on-surface), 0.94);
  font-size: 1.0625rem;
  font-weight: 600;
  letter-spacing: -0.01em;
  line-height: 1.35;
  text-align: center;
}

.mfa-step__method {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.mfa-step__description {
  margin: 0;
  color: rgba(var(--v-theme-on-surface), 0.62);
  font-size: 0.84rem;
  line-height: 1.55;
  text-align: center;
}

.mfa-step__field-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.mfa-step__label {
  color: rgba(var(--v-theme-on-surface), 0.76);
  font-size: 0.78125rem;
  font-weight: 600;
  letter-spacing: 0.01em;
  line-height: 1.3;
  padding-inline-start: 2px;
}

/* 与 login.vue .native-login-field 100% 统一：44px 高度、10px 圆角、凹槽底色与主色聚焦环 */
.mfa-step__field {
  position: relative;
  display: flex;
  overflow: hidden;
  align-items: center;
  border: 1px solid var(--mp-border-card);
  border-radius: 10px;
  background: var(--mp-field-bg);
  block-size: 44px;
  box-shadow: var(--mp-field-inset-shadow);
  transition:
    background-color 160ms var(--mp-motion-ease-standard),
    border-color 160ms var(--mp-motion-ease-standard),
    box-shadow 160ms var(--mp-motion-ease-standard);
}

.mfa-step__field:hover {
  border-color: var(--mp-border-hover);
  background: var(--mp-field-hover-bg);
}

.mfa-step__field:focus-within {
  border-color: rgb(var(--v-theme-primary));
  background: rgb(var(--v-theme-surface));
  box-shadow: 0 0 0 3px rgba(var(--v-theme-primary), 0.18);
}

.mfa-step__field-icon-shell {
  position: absolute;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  block-size: 100%;
  inline-size: 24px;
  inset-block-start: 0;
  inset-inline-start: 12px;
  pointer-events: none;
}

.mfa-step__field-icon {
  color: rgba(var(--v-theme-on-surface), 0.52);
  transition: color 160ms var(--mp-motion-ease-standard);
}

.mfa-step__field:focus-within .mfa-step__field-icon {
  color: rgb(var(--v-theme-primary));
}

.mfa-step__input {
  position: relative;
  z-index: 1;
  display: block;
  border: 0;
  appearance: none;
  background: transparent;
  block-size: 42px;
  color: rgb(var(--v-theme-on-surface));
  font: inherit;
  font-size: 1rem;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  inline-size: 100%;
  letter-spacing: 0.2em;
  line-height: 1.5;
  outline: none;
  padding-block: 0;
  padding-inline: 42px 14px;
}

.mfa-step__input::placeholder {
  color: rgba(var(--v-theme-on-surface), 0.42);
  font-size: 0.9rem;
  font-weight: 400;
  letter-spacing: normal;
  opacity: 1;
}

.mfa-step__input:disabled {
  cursor: not-allowed;
  opacity: var(--v-disabled-opacity);
}

/* 与 login.vue .login-submit 100% 统一：44px 高度、10px 圆角、主色微高光偏移投影 */
.mfa-step__submit {
  display: inline-flex !important;
  flex: none !important;
  border: 0;
  border-radius: 10px !important;
  block-size: 44px !important;
  inline-size: 100% !important;
  max-block-size: 44px !important;
  min-block-size: 44px !important;
  min-inline-size: 100% !important;
  background: rgb(var(--v-theme-primary)) !important;
  box-shadow: var(--mp-primary-btn-shadow) !important;
  color: rgb(var(--v-theme-on-primary)) !important;
  font-size: 0.9rem !important;
  font-weight: 600 !important;
  letter-spacing: 0.02em;
  transition:
    box-shadow 160ms var(--mp-motion-ease-standard),
    filter 160ms var(--mp-motion-ease-standard),
    opacity 160ms var(--mp-motion-ease-standard),
    transform 140ms var(--mp-motion-ease-standard);
}

.mfa-step__submit:not(.v-btn--disabled):not(.v-btn--loading):hover {
  box-shadow: var(--mp-primary-btn-hover-shadow) !important;
  filter: brightness(1.05);
}

.mfa-step__submit:not(.v-btn--disabled):not(.v-btn--loading):active {
  box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.24) !important;
  transform: translateY(1px);
}

.mfa-step__submit.v-btn--disabled {
  box-shadow: none !important;
  opacity: 0.56 !important;
}

.mfa-step__alert {
  margin-block-start: 16px;
  border-radius: 10px;
}

.mfa-step--unavailable {
  min-block-size: 0;
}

.mfa-step--unavailable .mfa-step__header {
  margin-block-end: 14px;
}

.mfa-step--unavailable .mfa-step__alert {
  margin-block-start: 0;
}

@media (width <= 600px) {
  .mfa-step__submit {
    block-size: 42px !important;
    max-block-size: 42px !important;
    min-block-size: 42px !important;
  }
}
</style>
