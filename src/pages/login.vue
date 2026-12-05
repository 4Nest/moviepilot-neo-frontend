<script setup lang="ts">
import type { AxiosError } from 'axios'
import type { Component } from 'vue'
import { useTheme } from 'vuetify'
import { useAuthStore, useUserStore } from '@/stores'
import { authState, userState } from '@/stores/types'
import api from '@/api'
import router, { isAllowedSubscribeUserPath } from '@/router'
import LoginMfaStep from '@/components/auth/LoginMfaStep.vue'
import { bufferToBase64Url, base64UrlToUint8Array } from '@/@core/utils/navigator'
import type { ApiResponse } from '@/api/types'
import { loadRemoteComponentFromModule, type RemoteModule } from '@/utils/federationLoader'
import type { MfaMethod } from '@/types/auth'
import { getLoginVisualProfile } from '@/utils/loginPresentation'
import NeoLogoMark from '@/components/misc/NeoLogoMark.vue'

// 国际化
const { t, te } = useI18n()

const { global: loginTheme } = useTheme()
const loginVisualProfile = computed(() => getLoginVisualProfile(loginTheme.name.value))

// 认证 Store
const authStore = useAuthStore()
//用户 Store
const userStore = useUserStore()

// 表单
const form = ref({
  username: '',
  password: '',
  otp_password: '',
  remember: true,
})

const refForm = ref<HTMLFormElement | null>(null)

// 密码输入
const isPasswordVisible = ref(false)

// 错误信息
const errorMessage = ref('')

const mfaStepActive = ref(false)

const mfaOtpLoading = ref(false)

const mfaMethods = ref<MfaMethod[]>([])

// 登录按钮 loading
const loading = ref(false)

// PassKey 登录按钮 loading
const passkeyLoading = ref(false)

// Conditional UI 的 AbortController
let conditionalAbortController: AbortController | null = null

// 手动模式的 AbortController（用于防止重复点击）
let manualAbortController: AbortController | null = null

// 标记当前是否有手动模式的 PassKey 请求正在进行
let isManualPassKeyActive = false

interface LoginAuthProvider {
  id: string
  type: 'system' | 'plugin'
  method?: string
  name: string
  icon?: string
  enabled?: boolean
  plugin_id?: string
  component?: string
  remote?: RemoteModule
}

interface PluginAuthPayload {
  ticket?: string
}

interface ApiErrorPayload {
  message?: unknown
  message_i18n?: unknown
  detail?: unknown
  mfa_methods?: unknown
}

interface SerializedCredentialDescriptor extends Omit<PublicKeyCredentialDescriptor, 'id'> {
  id: string
}

interface SerializedPublicKeyRequestOptions extends Omit<
  PublicKeyCredentialRequestOptions,
  'allowCredentials' | 'challenge'
> {
  allowCredentials?: SerializedCredentialDescriptor[]
  challenge: string
}

function getErrorMessage(error: unknown): string | undefined {
  return error instanceof Error ? error.message : undefined
}

// Axios 请求失败由响应状态和结构化响应体共同决定登录错误语义。
function asApiError(error: unknown): AxiosError<ApiErrorPayload> {
  return error as AxiosError<ApiErrorPayload>
}

// 登录认证提供方
const authProviders = ref<LoginAuthProvider[]>([])
const selectedAuthProvider = ref<LoginAuthProvider | null>(null)
const RemoteAuthView = shallowRef<Component | null>(null)
const pluginAuthDialog = ref(false)
const pluginAuthLoading = ref(false)
const pluginAuthError = ref('')

const systemPasskeyProvider = computed(() =>
  authProviders.value.find(provider => provider.type === 'system' && provider.method === 'passkey'),
)
const pluginAuthProviders = computed(() =>
  authProviders.value.filter(provider => provider.type === 'plugin' && provider.remote && provider.enabled !== false),
)
const showPasskeyLogin = computed(() => !!systemPasskeyProvider.value?.enabled)

// 获取登录表单中的原生账号和密码输入框。
function getLoginCredentialInputs() {
  const root = refForm.value || document

  return {
    username: root.querySelector<HTMLInputElement>('input[name="username"]'),
    password: root.querySelector<HTMLInputElement>('input[name="password"]'),
  }
}

// 将密码管理器写入 DOM 的账号密码同步回响应式表单。
function syncLoginCredentialValues() {
  const { username, password } = getLoginCredentialInputs()

  if (username && username.value !== form.value.username) {
    form.value.username = username.value
  }

  if (password && password.value !== form.value.password) {
    form.value.password = password.value
  }
}

// 只接受服务端明确声明的 MFA 方法，异常响应不得在客户端虚构认证能力。
function normalizeMfaMethods(value: unknown): MfaMethod[] {
  if (!Array.isArray(value)) return []

  return [...new Set(value.filter((method): method is MfaMethod => method === 'otp'))]
}

function enterMfaStep(methodsValue: unknown) {
  conditionalAbortController?.abort()
  conditionalAbortController = null
  mfaMethods.value = normalizeMfaMethods(methodsValue)
  form.value.otp_password = ''
  if (!mfaMethods.value.length) {
    errorMessage.value = t('login.mfa.methodsUnavailable')
    mfaStepActive.value = false
    return
  }

  errorMessage.value = ''
  mfaStepActive.value = true
}

// 用户主动返回账号密码步骤时清理未完成的二次验证。
function leaveMfaStep() {
  manualAbortController?.abort()
  manualAbortController = null
  mfaOtpLoading.value = false
  mfaMethods.value = []
  form.value.otp_password = ''
  errorMessage.value = ''
  mfaStepActive.value = false
}

// 加载未登录可用的认证提供方。
async function loadAuthProviders() {
  try {
    const result = (await api.get('auth/providers')) as LoginAuthProvider[]
    authProviders.value = Array.isArray(result) ? result : []
  } catch (error) {
    console.error('加载认证提供方失败:', error)
    authProviders.value = []
  }
}

// 打开插件认证联邦页面。
async function openPluginAuth(provider: LoginAuthProvider) {
  if (!provider.remote || loading.value || passkeyLoading.value) return
  selectedAuthProvider.value = provider
  RemoteAuthView.value = null
  pluginAuthError.value = ''
  pluginAuthLoading.value = true
  pluginAuthDialog.value = true
  try {
    RemoteAuthView.value = (await loadRemoteComponentFromModule(
      provider.remote,
      provider.component || 'AuthPage',
    )) as Component
  } catch (error: unknown) {
    console.error('加载插件认证页面失败:', error)
    pluginAuthError.value = getErrorMessage(error) || t('login.authFailure')
  } finally {
    pluginAuthLoading.value = false
  }
}

// 关闭插件认证弹窗。
function closePluginAuth() {
  pluginAuthDialog.value = false
  selectedAuthProvider.value = null
  RemoteAuthView.value = null
  pluginAuthError.value = ''
}

// 兑换插件认证票据并完成系统登录。
async function exchangePluginAuthTicket(ticket: string) {
  pluginAuthLoading.value = true
  try {
    const response = (await api.post('auth/exchange', { ticket })) as PassKeyFinishResponse
    closePluginAuth()
    await handleLoginSuccess(response)
  } catch (error: unknown) {
    console.error('插件认证票据兑换失败:', error)
    const apiError = asApiError(error)
    const message = apiError.response?.data?.message || apiError.response?.data?.detail
    pluginAuthError.value =
      (typeof message === 'string' ? message : undefined) || getErrorMessage(error) || t('login.authFailure')
  } finally {
    pluginAuthLoading.value = false
  }
}

// 处理插件认证成功事件。
async function handlePluginAuthenticated(payload: PluginAuthPayload) {
  if (!payload?.ticket) {
    pluginAuthError.value = t('login.authFailure')
    return
  }
  await exchangePluginAuthTicket(payload.ticket)
}

// 处理插件认证失败事件。
function handlePluginAuthError(error: unknown) {
  pluginAuthError.value = getErrorMessage(error) || String(error || '') || t('login.authFailure')
}

// PassKey 认证核心函数 - 处理 WebAuthn 认证流程
interface PassKeyAuthOptions {
  username?: string // 可选用户名，用于限制当前直接登录可选择的凭证
  isConditional?: boolean // 是否为 Conditional UI 模式
  signal?: AbortSignal // AbortController 信号
}

// PassKey API 响应类型
interface PassKeyStartResponse {
  options: string // JSON 字符串
  transaction_token: string
}

interface PassKeyFinishResponse {
  access_token: string
  user_id: number
  user_name: string
  super_user?: boolean
  permissions?: Record<string, unknown>
  avatar: string
  level: number
  wizard: boolean
}

// 执行 PassKey WebAuthn 认证并返回登录完成信息。
async function authenticateWithPassKey(options: PassKeyAuthOptions = {}): Promise<PassKeyFinishResponse> {
  const { username, isConditional = false, signal } = options

  // 1. 开始认证流程
  const startResponse = (await api.post(
    '/mfa/passkey/authenticate/start',
    username ? { username } : {},
  )) as ApiResponse<PassKeyStartResponse>

  if (!startResponse.success) {
    throw new Error(startResponse.message || 'PassKey start failed')
  }

  const { options: optionsStr, transaction_token: transactionToken } = startResponse.data
  const publicKeyOptions = JSON.parse(optionsStr) as SerializedPublicKeyRequestOptions

  // 2. 调用WebAuthn API
  const credentialRequestOptions: CredentialRequestOptions = {
    publicKey: {
      ...publicKeyOptions,
      challenge: base64UrlToUint8Array(publicKeyOptions.challenge),
      allowCredentials: publicKeyOptions.allowCredentials?.map(cred => ({
        ...cred,
        id: base64UrlToUint8Array(cred.id),
      })),
    },
  }

  // 无论手动模式还是 Conditional UI 模式，只要提供了 signal 都应透传给 WebAuthn 以便取消
  if (signal) {
    credentialRequestOptions.signal = signal
  }
  if (isConditional) {
    credentialRequestOptions.mediation = 'conditional'
  }

  const credential = await navigator.credentials.get(credentialRequestOptions)

  // Conditional UI 模式下，用户选择通行密钥后才显示 loading
  if (isConditional) {
    passkeyLoading.value = true
  }

  if (!credential) {
    throw new Error('No credential selected')
  }

  // 3. 转换credential为可传输格式
  const publicKeyCredential = credential as PublicKeyCredential
  const assertionResponse = publicKeyCredential.response as AuthenticatorAssertionResponse
  const credentialJSON = {
    id: publicKeyCredential.id,
    rawId: bufferToBase64Url(publicKeyCredential.rawId),
    type: publicKeyCredential.type,
    response: {
      authenticatorData: bufferToBase64Url(assertionResponse.authenticatorData),
      clientDataJSON: bufferToBase64Url(assertionResponse.clientDataJSON),
      signature: bufferToBase64Url(assertionResponse.signature),
      userHandle: assertionResponse.userHandle ? bufferToBase64Url(assertionResponse.userHandle) : null,
    },
  }

  // 4. 完成认证
  const finishResponse = (await api.post('/mfa/passkey/authenticate/finish', {
    credential: credentialJSON,
    transaction_token: transactionToken,
  })) as PassKeyFinishResponse

  if (!finishResponse || !finishResponse.access_token) {
    throw new Error('PassKey finish failed: No access token')
  }

  return finishResponse
}

// 统一处理 PassKey 认证流程
async function handlePassKeyAuth(
  authOptions: PassKeyAuthOptions,
  setLoading: (loading: boolean) => void,
  onSuccess: (response: PassKeyFinishResponse) => Promise<void>,
) {
  const { isConditional = false } = authOptions
  // Conditional UI 后台自动初始化不得清空用户已看到的密码登录或手动操作报错
  if (!isConditional) {
    errorMessage.value = ''
  }

  // 检查浏览器环境
  if (!window.PublicKeyCredential) {
    if (!isConditional) {
      if (!window.isSecureContext) {
        errorMessage.value = t('login.passkeySecureContextRequired')
      } else {
        errorMessage.value = t('login.passkeyNotSupported')
      }
    }
    return
  }

  let currentManualController: AbortController | null = null
  // 如果是手动触发(非 Conditional UI)
  if (!isConditional) {
    // 取消之前的 Conditional UI 请求
    if (conditionalAbortController) {
      conditionalAbortController.abort()
      conditionalAbortController = null
    }

    // 取消之前的手动请求（防止重复点击）
    if (manualAbortController) {
      manualAbortController.abort()
    }

    // 创建新的 AbortController
    currentManualController = new AbortController()
    manualAbortController = currentManualController

    // 标记手动请求为活跃状态，并立即设置 loading
    isManualPassKeyActive = true
    setLoading(true)
  }

  try {
    const finishResponse = await authenticateWithPassKey({
      ...authOptions,
      signal:
        isConditional && conditionalAbortController
          ? conditionalAbortController.signal
          : !isConditional && currentManualController
            ? currentManualController.signal
            : undefined,
    })

    await onSuccess(finishResponse)
  } catch (error: unknown) {
    const errorName = error instanceof Error ? error.name : ''
    const message = getErrorMessage(error)

    // Conditional UI 模式下：
    // 1. 如果 loading 为 false，说明错误发生在用户选择密钥之前（如初始化失败、用户取消等），此时应静默
    // 2. 如果是 AbortError，始终静默
    if (isConditional && (!passkeyLoading.value || errorName === 'AbortError')) {
      console.warn('[PassKey] Conditional UI silenced error:', error)
      return
    }

    // 手动模式下的 AbortError 也应该静默（用户重复点击或主动取消导致）
    if (!isConditional && errorName === 'AbortError') {
      console.warn('[PassKey] Manual request aborted (likely due to rapid clicking):', error)
      return
    }

    // 设置错误信息
    if (errorName === 'NotAllowedError') {
      errorMessage.value = t('login.passkeyAuthCanceled')
    } else if (errorName === 'NotSupportedError') {
      errorMessage.value = t('login.passkeyNotSupported')
    } else if (message?.includes('start failed')) {
      errorMessage.value = t('login.passkeyLoginStartFailed')
    } else {
      errorMessage.value = t('login.authFailure')
    }
  } finally {
    // 清除 loading 状态（仅当前手动请求仍是最新请求时重置，避免旧请求取消误清活跃态）
    if (!isConditional) {
      if (manualAbortController === currentManualController) {
        isManualPassKeyActive = false
        setLoading(false)
        manualAbortController = null
      }
    } else {
      // Conditional UI 模式：只有在没有手动请求活跃时才清除
      if (!isManualPassKeyActive && passkeyLoading.value) {
        passkeyLoading.value = false
      }
    }
  }
}

// 使用PassKey登录 (支持 Conditional UI)
async function loginWithPassKey(isConditional = false) {
  if (!isConditional && (loading.value || pluginAuthLoading.value)) return
  await handlePassKeyAuth(
    { isConditional },
    val => (passkeyLoading.value = val),
    async response => {
      await handleLoginSuccess(response)
    },
  )
}

// 登录后处理
async function afterLogin(userPayload: userState) {
  const originalPath = authStore.originalPath
  authStore.setOriginalPath(null)

  if (!userPayload.superUser) {
    const resolvedPath = originalPath ? router.resolve(originalPath).path : ''
    if (originalPath && originalPath !== '/' && isAllowedSubscribeUserPath(resolvedPath)) {
      await router.push(originalPath)
    } else {
      await router.push('/recommend')
    }
    return
  }

  // 如果需要显示设置向导，跳转到设置向导页面
  if (userPayload.wizard) {
    await router.push('/setup-wizard')
  } else {
    // 原始目标是一次性状态，持久化的旧登录页目标不得重新进入认证流程。
    if (originalPath && originalPath !== '/' && router.resolve(originalPath).path !== '/login') {
      await router.push(originalPath)
    } else {
      await router.push('/dashboard')
    }
  }
}

// 处理登录成功
async function handleLoginSuccess(response: PassKeyFinishResponse) {
  const userPayload: userState = {
    superUser: Boolean(response.super_user),
    userID: response.user_id,
    userName: response.user_name,
    avatar: response.avatar,
    level: response.level,
    wizard: response.wizard,
    permissions: response.permissions ?? {},
  }

  const authPayLoad: authState = {
    token: response.access_token,
    remember: form.value.remember,
  }

  authStore.login(authPayLoad)
  userStore.loginUser(userPayload)

  await afterLogin(userPayload)
}

async function requestPasswordLogin(): Promise<PassKeyFinishResponse> {
  const formData = new FormData()
  formData.append('username', form.value.username)
  formData.append('password', form.value.password)
  formData.append('otp_password', form.value.otp_password)

  return (await api.post('/login/access-token', formData, {
    headers: {
      Accept: 'application/json',
    },
  })) as PassKeyFinishResponse
}

function setLoginError(error: unknown) {
  const apiError = asApiError(error)
  if (!apiError.response) {
    errorMessage.value = t('login.networkError')
    return
  }

  const message = apiError.response.data?.message
  if (typeof message === 'string' && message) {
    errorMessage.value = message
    return
  }

  switch (apiError.response.status) {
    case 401:
      errorMessage.value = t('login.authFailure')
      break
    case 403:
      errorMessage.value = t('login.permissionDenied')
      break
    case 500:
      errorMessage.value = t('login.serverError')
      break
    default:
      errorMessage.value = `${t('login.authFailure')} (Status: ${apiError.response.status})`
  }
}

async function login() {
  errorMessage.value = ''
  syncLoginCredentialValues()

  if (!form.value.username || !form.value.password) return

  form.value.otp_password = ''
  loading.value = true
  try {
    const response = await requestPasswordLogin()
    await handleLoginSuccess(response)
  } catch (error: unknown) {
    const apiError = asApiError(error)
    if (apiError.response?.headers?.['x-mfa-required'] === 'true') {
      enterMfaStep(apiError.response.data?.mfa_methods)
      return
    }
    setLoginError(error)
  } finally {
    loading.value = false
  }
}

// 在第二步提交 OTP；失败时保持当前步骤，避免登录表单闪回。
async function loginWithOTP() {
  if (!form.value.otp_password || mfaOtpLoading.value) return

  errorMessage.value = ''
  mfaOtpLoading.value = true
  try {
    const response = await requestPasswordLogin()
    await handleLoginSuccess(response)
  } catch (error: unknown) {
    const apiError = asApiError(error)
    if (!apiError.response) {
      errorMessage.value = t('login.networkError')
    } else if (apiError.response.status === 401) {
      errorMessage.value = t('login.mfa.verificationFailed')
    } else {
      setLoginError(error)
    }
    form.value.otp_password = ''
  } finally {
    mfaOtpLoading.value = false
  }
}

// 自动登录
onMounted(async () => {
  // 获取token和remember状态
  const token = authStore.token
  const remember = authStore.remember

  // 如果token存在，且保持登录状态为true，则跳转到首页
  if (token && remember) {
    router.push('/')
    return
  }

  // 加载系统和插件声明的未登录认证入口
  await loadAuthProviders()

  // 初始化 Conditional UI 的 PassKey 自动填充
  await initConditionalPasskey()
})

// 初始化 Conditional UI 的 PassKey 自动填充
async function initConditionalPasskey() {
  // 检查浏览器是否支持 WebAuthn 和 Conditional UI
  if (!window.PublicKeyCredential || !PublicKeyCredential.isConditionalMediationAvailable) {
    return
  }

  try {
    const available = await PublicKeyCredential.isConditionalMediationAvailable()
    if (!available) {
      return
    }

    // 安全防御：如果已存在 controller，先 abort 掉旧的，防止重复调用产生幽灵请求
    if (conditionalAbortController) {
      conditionalAbortController.abort()
      conditionalAbortController = null
    }

    // 创建 AbortController 用于取消请求
    conditionalAbortController = new AbortController()

    // 启动 Conditional UI 模式的 PassKey 认证
    await loginWithPassKey(true)
  } catch (error) {
    console.error('[PassKey] Failed to initialize Conditional UI:', error)
  }
}

// 组件卸载时清理
onUnmounted(() => {
  if (conditionalAbortController) {
    conditionalAbortController.abort()
    conditionalAbortController = null
  }
  if (manualAbortController) {
    manualAbortController.abort()
    manualAbortController = null
  }
})
</script>

<template>
  <!-- 登录工作台容器 -->
  <div class="login-root" :data-login-visual-profile="loginVisualProfile">
    <div class="login-workbench-ambient" aria-hidden="true" />
    <div class="login-workbench-grid" aria-hidden="true" />

    <!-- 登录表单 -->
    <div class="auth-wrapper d-flex align-center justify-center">
      <VCard class="auth-card login-card w-full h-full login-card--enter" max-width="25rem" flat>
        <!-- NEO 品牌标识 -->
        <div class="login-brand" aria-label="MoviePilot NEO">
          <div class="login-brand__mark-row">
            <span class="login-brand__mark-shell" aria-hidden="true">
              <NeoLogoMark class="brand-logo-mark login-brand__mark" />
            </span>
          </div>
          <div class="login-brand__name">
            <span class="login-brand__wordmark">MOVIEPILOT</span>
            <strong class="moviepilot-neo-badge moviepilot-neo-badge--solo login-brand__badge">NEO</strong>
          </div>
        </div>

        <VCardText class="login-body">
          <LoginMfaStep
            v-if="mfaStepActive"
            :methods="mfaMethods"
            :otp-password="form.otp_password"
            :otp-loading="mfaOtpLoading"
            :error-message="errorMessage"
            @update:otp-password="form.otp_password = $event"
            @back="leaveMfaStep"
            @otp="loginWithOTP"
          />
          <form
            v-else
            ref="refForm"
            class="login-form"
            method="post"
            action="/login/access-token"
            autocomplete="on"
            @submit.prevent="login"
          >
            <div class="login-form__fields">
              <!-- username -->
              <div class="login-field-group">
                <label class="login-field-label" for="username">{{ t('login.username') }}</label>
                <div class="native-login-field login-input">
                  <span class="native-login-field__icon-shell" aria-hidden="true">
                    <VIcon icon="mdi-account-outline" size="18" class="native-login-field__icon" />
                  </span>
                  <input
                    id="username"
                    v-model="form.username"
                    class="native-login-field__input"
                    type="text"
                    name="username"
                    autocomplete="username webauthn"
                    autocapitalize="none"
                    spellcheck="false"
                    enterkeyhint="next"
                    :placeholder="t('login.username')"
                    :aria-label="t('login.username')"
                    required
                  />
                </div>
              </div>

              <!-- password -->
              <div class="login-field-group">
                <label class="login-field-label" for="password">{{ t('login.password') }}</label>
                <div class="native-login-field native-login-field--password login-input">
                  <span class="native-login-field__icon-shell" aria-hidden="true">
                    <VIcon icon="mdi-lock-outline" size="18" class="native-login-field__icon" />
                  </span>
                  <input
                    id="password"
                    v-model="form.password"
                    class="native-login-field__input"
                    :type="isPasswordVisible ? 'text' : 'password'"
                    name="password"
                    autocomplete="current-password"
                    :placeholder="t('login.password')"
                    :aria-label="t('login.password')"
                    required
                  />
                  <button
                    class="native-login-field__toggle"
                    type="button"
                    :aria-label="isPasswordVisible ? t('login.hidePassword') : t('login.showPassword')"
                    @click="isPasswordVisible = !isPasswordVisible"
                  >
                    <VIcon :icon="isPasswordVisible ? 'mdi-eye-off-outline' : 'mdi-eye-outline'" size="18" />
                  </button>
                </div>
              </div>
            </div>

            <!-- remember me checkbox -->
            <div class="login-options-row">
              <label class="login-remember">
                <input v-model="form.remember" class="login-remember__input" type="checkbox" name="remember" />
                <span class="login-remember__check" aria-hidden="true">
                  <VIcon icon="mdi-check" size="13" />
                </span>
                <span class="login-remember__label">{{ t('login.stayLoggedIn') }}</span>
              </label>
            </div>

            <!-- login button -->
            <div class="login-submit-row">
              <VBtn type="submit" :loading="loading" class="login-submit">
                <span class="login-submit__label">{{ t('login.login') }}</span>
              </VBtn>
            </div>

            <!-- or divider -->
            <div v-if="showPasskeyLogin || pluginAuthProviders.length > 0" class="or-divider">
              <span class="or-divider-text">{{ t('login.orDivider') }}</span>
            </div>

            <!-- passkey & plugin auth actions -->
            <div v-if="showPasskeyLogin || pluginAuthProviders.length > 0" class="login-alt-actions">
              <VBtn
                v-if="showPasskeyLogin"
                block
                variant="tonal"
                color="success"
                class="passkey-btn"
                prepend-icon="material-symbols:passkey"
                :loading="passkeyLoading"
                :disabled="loading || pluginAuthLoading"
                @click="loginWithPassKey(false)"
              >
                {{ t('login.loginWithPasskey') }}
              </VBtn>
              <VBtn
                v-for="provider in pluginAuthProviders"
                :key="provider.id"
                block
                variant="tonal"
                color="primary"
                class="plugin-auth-btn"
                :prepend-icon="provider.icon || 'mdi-login-variant'"
                :loading="pluginAuthLoading && selectedAuthProvider?.id === provider.id"
                :disabled="loading || passkeyLoading || pluginAuthLoading"
                @click="openPluginAuth(provider)"
              >
                {{ provider.name }}
              </VBtn>
            </div>

            <VAlert v-if="errorMessage" type="error" variant="tonal" class="mt-4 login-alert">
              {{ errorMessage }}
            </VAlert>
          </form>
        </VCardText>
      </VCard>
    </div>
    <VDialog v-model="pluginAuthDialog" max-width="520" persistent>
      <VCard class="plugin-auth-card">
        <VCardItem>
          <VCardTitle>{{ selectedAuthProvider?.name }}</VCardTitle>
          <template #append>
            <VBtn icon="mdi-close" variant="text" @click="closePluginAuth" />
          </template>
        </VCardItem>
        <VCardText>
          <VSkeletonLoader v-if="pluginAuthLoading && !RemoteAuthView" type="article" />
          <VAlert v-else-if="pluginAuthError" type="error" variant="tonal">
            {{ pluginAuthError }}
          </VAlert>
          <component
            v-else-if="RemoteAuthView && selectedAuthProvider"
            :is="RemoteAuthView"
            :api="api"
            :provider="selectedAuthProvider"
            :plugin-id="selectedAuthProvider.plugin_id"
            @authenticated="handlePluginAuthenticated"
            @error="handlePluginAuthError"
            @close="closePluginAuth"
          />
        </VCardText>
      </VCard>
    </VDialog>
  </div>
</template>

<style lang="scss" scoped>
/* stylelint-disable selector-pseudo-class-no-unknown */

@use '@core/scss/pages/page-auth';

/* ===================== 聚焦建筑感登录工作台 ===================== */
.login-root {
  position: relative;
  display: flex;
  box-sizing: border-box;
  overflow: hidden;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  background-color: var(--mp-shell-bg);
  isolation: isolate;
  min-block-size: 100vh;
  min-block-size: 100dvh;
  padding-block: calc(env(safe-area-inset-top, 0px) + 28px) calc(env(safe-area-inset-bottom, 0px) + 28px);
}

/* 顶部克制环境天光层：暗色柔和漫射顶光 + 亮色温润纸感氛围 */
.login-workbench-ambient {
  position: absolute;
  z-index: 0;
  inset: 0;
  pointer-events: none;
}

.login-root[data-login-visual-profile='dark'] .login-workbench-ambient {
  background:
    radial-gradient(ellipse 72% 48% at 50% -6%, rgba(var(--v-theme-primary), 0.16) 0%, transparent 72%),
    radial-gradient(ellipse 56% 42% at 50% 108%, rgba(0, 0, 0, 0.36) 0%, transparent 70%);
}

.login-root[data-login-visual-profile='light'] .login-workbench-ambient {
  background:
    radial-gradient(ellipse 76% 52% at 50% -8%, rgba(255, 255, 255, 0.92) 0%, transparent 68%),
    radial-gradient(ellipse 58% 42% at 50% 0%, rgba(var(--v-theme-primary), 0.09) 0%, transparent 66%);
}

/* 建筑感细密坐标格：中心舞台渐现，四周自然融入底景 */
.login-workbench-grid {
  position: absolute;
  z-index: 1;
  background-position: center;
  background-size: 36px 36px;
  inset: 0;
  mask-image: radial-gradient(ellipse 68% 62% at 50% 46%, #000 22%, rgba(0, 0, 0, 0.5) 58%, transparent 94%);
  pointer-events: none;
}

.login-root[data-login-visual-profile='dark'] .login-workbench-grid {
  background-image:
    linear-gradient(to right, rgba(255, 255, 255, 0.06) 1px, transparent 1px),
    linear-gradient(to bottom, rgba(255, 255, 255, 0.06) 1px, transparent 1px);
}

.login-root[data-login-visual-profile='light'] .login-workbench-grid {
  background-image:
    linear-gradient(to right, rgba(15, 23, 42, 0.068) 1px, transparent 1px),
    linear-gradient(to bottom, rgba(15, 23, 42, 0.068) 1px, transparent 1px);
}

/* ===================== 表单容器 ===================== */
.auth-wrapper {
  position: relative;
  z-index: 2;
  overflow: visible;
  block-size: auto;
  inline-size: 100%;
  min-block-size: 0;
  padding-inline: 16px;
}

/* ===================== 立体聚焦登录卡片 ===================== */
.login-card {
  position: relative;
  z-index: 1;
  overflow: hidden;
  border-radius: 16px !important;
  padding: 34px 30px 28px !important;
}

.login-root[data-login-visual-profile='dark'] .login-card {
  border: 1px solid rgba(255, 255, 255, 0.11) !important;
  background: linear-gradient(180deg, #242836 0%, #1d202b 100%) !important;
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.09),
    0 1px 2px rgba(0, 0, 0, 0.48),
    0 14px 32px -8px rgba(0, 0, 0, 0.54),
    0 36px 72px -18px rgba(0, 0, 0, 0.44) !important;
}

.login-root[data-login-visual-profile='light'] .login-card {
  border: 1px solid rgba(15, 23, 42, 0.095) !important;
  background: #ffffff !important;
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.9),
    0 1px 2px rgba(15, 23, 42, 0.05),
    0 14px 32px -8px rgba(15, 23, 42, 0.1),
    0 32px 64px -16px rgba(15, 23, 42, 0.08) !important;
}

.login-brand {
  display: flex;
  align-items: center;
  flex-direction: column;
  gap: 0.85rem;
  inline-size: 100%;
  margin-block-end: 1.75rem;
  text-align: center;
}

.login-brand__mark-row {
  display: flex;
  justify-content: center;
}

.login-brand__mark-shell {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid rgba(var(--v-theme-primary), 0.24);
  border-radius: 14px;
  background: rgba(var(--v-theme-primary), 0.11);
  block-size: 54px;
  inline-size: 54px;
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.16),
    0 4px 12px -4px rgba(var(--v-theme-primary), 0.28);
}

.login-root[data-login-visual-profile='light'] .login-brand__mark-shell {
  border-color: rgba(var(--v-theme-primary), 0.2);
  background: rgba(var(--v-theme-primary), 0.08);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.8),
    0 4px 12px -4px rgba(var(--v-theme-primary), 0.22);
}

.login-brand__mark {
  block-size: 1.95rem;
  inline-size: 1.95rem;
}

.login-brand__name {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  line-height: 1;
}

.login-brand__wordmark {
  color: rgba(var(--v-theme-on-surface), 0.94);
  font-size: 0.96rem;
  font-weight: 800;
  letter-spacing: 0.14em;
}

.login-brand__badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid rgba(var(--v-theme-primary), 0.3);
  border-radius: 6px;
  background: rgba(var(--v-theme-primary), 0.14);
  color: rgb(var(--v-theme-primary)) !important;
  font-size: 0.72rem !important;
  font-weight: 700 !important;
  letter-spacing: 0.12em !important;
  padding-block: 3px;
  padding-inline: 7px;
}

.login-root[data-login-visual-profile='dark'] .login-brand__badge {
  color: color-mix(in srgb, rgb(var(--v-theme-primary)) 72%, #ffffff 28%) !important;
}

/* ===================== 卡片主体与表单节奏 ===================== */
.login-body {
  padding: 0 !important;
}

.login-form {
  display: flex;
  flex-direction: column;
}

.login-form__fields {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.login-field-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.login-field-label {
  color: rgba(var(--v-theme-on-surface), 0.76);
  font-size: 0.78125rem;
  font-weight: 600;
  letter-spacing: 0.01em;
  line-height: 1.3;
  padding-inline-start: 2px;
}

.native-login-field__icon-shell {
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

/* 原生登录输入框：保留标准 input DOM，清晰凹槽触感与聚焦高亮。 */
.native-login-field {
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

.native-login-field:hover {
  border-color: var(--mp-border-hover);
  background: var(--mp-field-hover-bg);
}

.native-login-field:focus-within {
  border-color: rgb(var(--v-theme-primary));
  background: rgb(var(--v-theme-surface));
  box-shadow: 0 0 0 3px rgba(var(--v-theme-primary), 0.18);
}

.native-login-field__icon {
  color: rgba(var(--v-theme-on-surface), 0.52);
  transition: color 160ms var(--mp-motion-ease-standard);
}

.native-login-field:focus-within .native-login-field__icon {
  color: rgb(var(--v-theme-primary));
}

.native-login-field__input {
  position: relative;
  z-index: 1;
  display: block;
  border: 0;
  appearance: none;
  background: transparent;
  block-size: 42px;
  color: rgb(var(--v-theme-on-surface));
  font: inherit;
  font-size: 0.9rem;
  inline-size: 100%;
  line-height: 1.5;
  outline: none;
  padding-block: 0;
  padding-inline: 42px 14px;
}

.native-login-field__input::placeholder {
  color: rgba(var(--v-theme-on-surface), 0.42);
  opacity: 1;
}

.native-login-field--password .native-login-field__input {
  padding-inline-end: 44px;
}

.native-login-field__input:-webkit-autofill,
.native-login-field__input:-webkit-autofill:hover,
.native-login-field__input:-webkit-autofill:focus {
  -webkit-text-fill-color: rgb(var(--v-theme-on-surface));
  caret-color: rgb(var(--v-theme-primary));
  transition: background-color 9999s ease-in-out 0s;
}

.native-login-field__toggle {
  position: absolute;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 7px;
  background: transparent;
  block-size: 32px;
  color: rgba(var(--v-theme-on-surface), 0.56);
  cursor: pointer;
  inline-size: 32px;
  inset-block-start: 5px;
  inset-inline-end: 5px;
  padding: 0;
  transition:
    background-color 150ms ease,
    color 150ms ease;
}

.native-login-field__toggle:hover,
.native-login-field__toggle:focus-visible {
  background: rgba(var(--v-theme-on-surface), 0.08);
  color: rgba(var(--v-theme-on-surface), 0.92);
  outline: none;
}

.login-options-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-block: 10px 14px;
}

.login-remember {
  position: relative;
  display: inline-flex;
  align-items: center;
  color: rgba(var(--v-theme-on-surface), 0.74);
  cursor: pointer;
  gap: 0.5rem;
  min-block-size: 34px;
  padding-block: 4px;
  transition: color 160ms ease;
  user-select: none;
}

.login-remember:hover {
  color: rgba(var(--v-theme-on-surface), 0.94);
}

.login-remember__label {
  font-size: 0.825rem;
  font-weight: 500;
}

.login-remember__input {
  position: absolute;
  block-size: 1px;
  inline-size: 1px;
  opacity: 0;
}

.login-remember__check {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 17px;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.24);
  border-radius: 5px;
  background: var(--mp-field-bg);
  block-size: 17px;
  color: transparent;
  inline-size: 17px;
  transition:
    background-color 160ms ease,
    border-color 160ms ease,
    box-shadow 160ms ease,
    color 160ms ease;
}

.login-remember__input:checked + .login-remember__check {
  border-color: rgb(var(--v-theme-primary));
  background: rgb(var(--v-theme-primary));
  box-shadow: 0 2px 6px -1px rgba(var(--v-theme-primary), 0.36);
  color: rgb(var(--v-theme-on-primary));
}

.login-remember__input:focus-visible + .login-remember__check {
  outline: 2px solid rgba(var(--v-theme-primary), 0.58);
  outline-offset: 2px;
}

.login-submit-row {
  display: flex;
  justify-content: center;
  inline-size: 100%;
}

.login-submit {
  border: 0;
  border-radius: 10px !important;
  background: rgb(var(--v-theme-primary)) !important;
  block-size: 44px !important;
  min-block-size: 44px !important;
  inline-size: 100% !important;
  box-shadow: var(--mp-primary-btn-shadow) !important;
  color: rgb(var(--v-theme-on-primary)) !important;
  font-size: 0.9rem !important;
  font-weight: 600 !important;
  letter-spacing: 0.03em;
  transition:
    box-shadow 160ms var(--mp-motion-ease-standard),
    filter 160ms var(--mp-motion-ease-standard),
    transform 140ms var(--mp-motion-ease-standard);
}

.login-submit:not(.v-btn--disabled):not(.v-btn--loading):hover {
  box-shadow: var(--mp-primary-btn-hover-shadow) !important;
  filter: brightness(1.05);
}

.login-submit:not(.v-btn--disabled):not(.v-btn--loading):active {
  box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.24) !important;
  transform: translateY(1px);
}

.login-submit :deep(.v-btn__content) {
  justify-content: center;
  inline-size: 100%;
  padding-inline: 0;
}

.login-submit__label {
  line-height: 1;
}

/* or 分隔线 */
.or-divider {
  position: relative;
  display: flex;
  align-items: center;
  margin-block: 18px 16px;
  text-align: center;

  &::before,
  &::after {
    flex: 1;
    border-block-end: 1px solid var(--mp-hairline);
    content: '';
  }

  .or-divider-text {
    color: rgba(var(--v-theme-on-surface), 0.5);
    font-size: 0.72rem;
    font-weight: 600;
    letter-spacing: 0.1em;
    padding-inline: 14px;
    text-transform: uppercase;
    white-space: nowrap;
  }
}

.login-alt-actions {
  display: flex;
  flex-direction: column;
  gap: 10px;
  inline-size: 100%;
}

/* Passkey 与插件认证次操作按钮：强制全宽对齐主按钮并具备清晰细描边触感 */
.passkey-btn,
.plugin-auth-btn {
  display: inline-flex !important;
  flex: none !important;
  border: 1px solid var(--mp-border-card) !important;
  border-radius: 10px !important;
  block-size: 42px !important;
  inline-size: 100% !important;
  min-block-size: 42px !important;
  min-inline-size: 100% !important;
  font-size: 0.875rem !important;
  font-weight: 600 !important;
  transition:
    background-color 160ms var(--mp-motion-ease-standard),
    border-color 160ms var(--mp-motion-ease-standard),
    transform 140ms var(--mp-motion-ease-standard);
}

.passkey-btn {
  border-color: rgba(var(--v-theme-success), 0.24) !important;
}

.passkey-btn:not(.v-btn--disabled):hover {
  border-color: rgba(var(--v-theme-success), 0.42) !important;
}

.plugin-auth-btn {
  border-color: rgba(var(--v-theme-primary), 0.24) !important;
}

.plugin-auth-btn:not(.v-btn--disabled):hover {
  border-color: rgba(var(--v-theme-primary), 0.42) !important;
}

/* 错误提示 */
.login-alert {
  border-radius: 10px;
}

/* 浅色主题下 passkey 按钮保持绿色高对比辨识度 */
.login-root[data-login-visual-profile='light'] .passkey-btn.v-btn--variant-tonal {
  color: #15803d !important;
}

/* ===================== 入场动画 ===================== */
.login-card--enter {
  animation: login-enter 280ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
}

@keyframes login-enter {
  0% {
    opacity: 0;
    transform: translateY(10px) scale(0.992);
  }

  100% {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

/* ===================== 无障碍：尊重减少动态偏好 ===================== */
@media (prefers-reduced-motion: reduce) {
  .login-card--enter {
    animation: none !important;
  }

  .login-submit,
  .passkey-btn,
  .plugin-auth-btn {
    transition: none !important;
  }
}

@media (prefers-contrast: more) {
  .native-login-field {
    border-color: rgba(var(--v-theme-on-surface), 0.68);
  }
}

/* ===================== 小屏适配 ===================== */
@media (width <= 600px) {
  .login-root {
    padding-block: calc(env(safe-area-inset-top, 0px) + 18px) calc(env(safe-area-inset-bottom, 0px) + 22px);
  }

  .auth-wrapper {
    padding-inline: 14px;
  }

  .login-card {
    border-radius: 14px !important;
    padding: 24px 20px 22px !important;
  }

  .login-brand {
    gap: 0.65rem;
    margin-block-end: 1.35rem;
  }

  .login-brand__mark-shell {
    border-radius: 12px;
    block-size: 48px;
    inline-size: 48px;
  }

  .login-brand__mark {
    block-size: 1.7rem;
    inline-size: 1.7rem;
  }

  .native-login-field {
    block-size: 44px;
  }

  .native-login-field__input {
    block-size: 42px;
    font-size: 0.9rem;
  }

  .login-submit {
    block-size: 42px !important;
    min-block-size: 42px !important;
  }

  .passkey-btn,
  .plugin-auth-btn {
    block-size: 40px !important;
    min-block-size: 40px !important;
  }
}

@media (width <= 480px) and (height <= 600px) {
  .login-card {
    padding-block: 16px !important;
  }
}
</style>
