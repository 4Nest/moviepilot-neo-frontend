import { ref, computed, getCurrentInstance, onUnmounted, watch } from 'vue'
import { getActivePinia } from 'pinia'
import { useToast } from 'vue-toastification'
import { useRouter } from 'vue-router'
import { useChineseText } from '@/composables/useChineseText'
import api, { getApiErrorMessage } from '@/api'
import { useAuthStore, useUserStore } from '@/stores'
import { copyToClipboard } from '@/@core/utils/navigator'
import type {
  DownloaderConf,
  FilterRuleGroup,
  MediaServerConf,
  NotificationChannelType,
  NotificationConf,
  NotificationScene,
  StorageConf,
  TransferDirectoryConf,
} from '@/api/types'

interface WizardApiEnvelope<T = unknown> {
  success?: boolean
  message?: string
  data?: T
}

export interface WizardData {
  basic: {
    appDomain: string
    apiToken: string
    username: string
    currentPassword: string
    password: string
    confirmPassword: string
    recognizeSource: string
    ocrHost: string
    proxyHost: string
    githubToken: string
  }
  siteAuth: {
    site: string
    params: Record<string, string | number>
  }
  storage: {
    downloadPath: string
    libraryPath: string
    transferType: string
    overwriteMode: string
  }
  downloader: {
    type: string
    name: string
    config: DownloaderConf['config']
  }
  mediaServer: {
    type: string
    name: string
    config: MediaServerConf['config']
    sync_libraries: string[]
    switchs: string[]
  }
  notification: {
    id?: string
    type: NotificationChannelType | ''
    name: string
    enabled: boolean
    config: Record<string, string | undefined>
    switchs: NotificationScene[]
  }
  preferences: {
    quality: string
    subtitle: string
    resolution: string
    personalizationOptions?: {
      excludeDolbyVision: boolean
      excludeBluray: boolean
    }
    ruleSequences?: Array<{
      name: string
      rule_string: string
      media_type: string
      category: string
    }>
  }
}

export interface ConnectivityTestState {
  isTesting: boolean
  testMessage: string
  testProgress: number
  testResult: 'success' | 'error' | null
  showResult: boolean
}

export interface ValidationErrorState {
  siteAuth: {
    site: boolean
    [key: string]: boolean
  }
  downloader: {
    name: boolean
    host: boolean
    apikey: boolean
    username: boolean
    password: boolean
  }
  mediaServer: {
    name: boolean
    host: boolean
    apikey: boolean
    token: boolean
    username: boolean
    password: boolean
  }
  notification: {
    name: boolean
    [key: string]: boolean
  }
}

function createInitialExistingSettings() {
  return {
    storages: [] as StorageConf[],
    directories: [] as TransferDirectoryConf[],
    downloaders: [] as DownloaderConf[],
    mediaServers: [] as MediaServerConf[],
    notifications: [] as NotificationConf[],
    userFilterRuleGroups: [] as FilterRuleGroup[],
  }
}

function createInitialWizardData(): WizardData {
  return {
    basic: {
      appDomain: '',
      apiToken: '',
      username: '',
      currentPassword: '',
      password: '',
      confirmPassword: '',
      recognizeSource: 'themoviedb',
      ocrHost: '',
      proxyHost: '',
      githubToken: '',
    },
    siteAuth: {
      site: '',
      params: {},
    },
    storage: {
      downloadPath: '',
      libraryPath: '',
      transferType: 'link',
      overwriteMode: 'never',
    },
    downloader: {
      type: '',
      name: '',
      config: {},
    },
    mediaServer: {
      type: '',
      name: '',
      config: {},
      sync_libraries: [],
      switchs: [],
    },
    notification: {
      type: '',
      name: '',
      enabled: false,
      config: {},
      switchs: [],
    },
    preferences: {
      quality: '4K',
      subtitle: 'chinese',
      resolution: '2160p',
    },
  }
}

function createInitialConnectivityTest(): ConnectivityTestState {
  return {
    isTesting: false,
    testMessage: '',
    testProgress: 0,
    testResult: null,
    showResult: false,
  }
}

function createInitialValidationErrors(): ValidationErrorState {
  return {
    siteAuth: {
      site: false,
    },
    downloader: {
      name: false,
      host: false,
      apikey: false,
      username: false,
      password: false,
    },
    mediaServer: {
      name: false,
      host: false,
      apikey: false,
      token: false,
      username: false,
      password: false,
    },
    notification: {
      name: false,
    },
  }
}

// 全局状态，所有组件共享
const currentStep = ref(1)
const totalSteps = 7

// 加载状态
const isLoading = ref(false)

// 当前步骤保存中状态（防双击连跳）
const isSavingStep = ref(false)

// 已在后端持久化的媒体服务器名称列表
const savedMediaServerNames = ref<string[]>([])

// 二次进入向导时的存量多实例配置快照，保存时保留索引 >= 1 的其余配置项
const existingSettings = ref(createInitialExistingSettings())

// 选中的预设规则
const selectedPreset = ref('')

// 可认证站点列表
const authSites = ref<{
  [key: string]: {
    name: string
    icon: string
    params: {
      [key: string]: {
        name: string
        type: string
        placeholder?: string
        tooltip?: string
      }
    }
  }
}>({})

// 向导数据
const wizardData = ref<WizardData>(createInitialWizardData())

// 连通性测试状态
const connectivityTest = ref<ConnectivityTestState>(createInitialConnectivityTest())

// 验证错误状态
const validationErrors = ref<ValidationErrorState>(createInitialValidationErrors())

// 活跃向导组件消费计数，最后一个挂载的向导组件卸载时自动清理敏感状态
let activeWizardConsumers = 0

// 校验失败 Toast 去重记录，防止移动端连续点击导致 Toast 堆积溢出
const VALIDATION_TOAST_DEDUPE_MS = 1500
let lastValidationToastMessage = ''
let lastValidationToastAt = 0
let lastValidationToastId: string | number | null = null

/** 清零内存中的明文密码字段，避免密码在向导流转或离开后滞留内存。 */
export function clearSetupWizardPasswords() {
  wizardData.value.basic.currentPassword = ''
  wizardData.value.basic.password = ''
  wizardData.value.basic.confirmPassword = ''
}

/** 重置向导单例状态并清零敏感凭据，供离开向导、完成向导、登出或测试清理调用。 */
export function resetSetupWizardState() {
  clearSetupWizardPasswords()
  currentStep.value = 1
  isLoading.value = false
  isSavingStep.value = false
  savedMediaServerNames.value = []
  existingSettings.value = createInitialExistingSettings()
  selectedPreset.value = ''
  authSites.value = {}
  wizardData.value = createInitialWizardData()
  connectivityTest.value = createInitialConnectivityTest()
  validationErrors.value = createInitialValidationErrors()
  lastValidationToastMessage = ''
  lastValidationToastAt = 0
  lastValidationToastId = null
}

let authLogoutWatcherInitialized = false

export function useSetupWizard() {
  const { t } = useChineseText()
  const router = useRouter()
  const $toast = useToast()

  // 组件实例生命周期绑定：当所有向导相关组件均卸载离开时重置单例状态并清零密码
  if (getCurrentInstance()) {
    activeWizardConsumers += 1
    onUnmounted(() => {
      activeWizardConsumers = Math.max(0, activeWizardConsumers - 1)
      if (activeWizardConsumers === 0) {
        resetSetupWizardState()
      }
    })
  }

  // 在 Pinia 激活环境下监听登出事件，清空向导内存状态与明文密码
  if (!authLogoutWatcherInitialized && getActivePinia()) {
    authLogoutWatcherInitialized = true
    const authStore = useAuthStore()
    watch(
      () => authStore.token,
      (token, prevToken) => {
        if (prevToken && !token) {
          resetSetupWizardState()
        }
      },
    )
  }

  // 类型到模块ID的映射关系
  const typeToModuleMapping = {
    // 下载器映射
    downloader: {
      'qbittorrent': 'QbittorrentModule',
      'transmission': 'TransmissionModule',
      'rtorrent': 'RtorrentModule',
    },
    // 媒体服务器映射
    mediaServer: {
      'emby': 'EmbyModule',
      'zspace': 'ZSpaceModule',
      'jellyfin': 'JellyfinModule',
      'plex': 'PlexModule',
      'trimemedia': 'TrimeMediaModule',
      'ugreen': 'UgreenModule',
    },
    // 通知使用未保存配置直接调用真实发送接口，不依赖已加载模块。
  }

  // 步骤标题
  const stepTitles = computed(() => [
    t('setupWizard.basic.title'),
    t('setupWizard.siteAuth.title'),
    t('setupWizard.storage.title'),
    t('setupWizard.downloader.title'),
    t('setupWizard.mediaServer.title'),
    t('setupWizard.notification.title'),

    t('setupWizard.preferences.title'),
  ])

  // 步骤描述
  const stepDescriptions = computed(() => [
    t('setupWizard.basic.description'),
    t('setupWizard.siteAuth.description'),
    t('setupWizard.storage.description'),
    t('setupWizard.downloader.description'),
    t('setupWizard.mediaServer.description'),
    t('setupWizard.notification.description'),

    t('setupWizard.preferences.description'),
  ])

  // 创建随机API Token
  function createRandomString() {
    const charset = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ-_'
    const array = new Uint8Array(32)
    window.crypto.getRandomValues(array)
    wizardData.value.basic.apiToken = Array.from(array, byte => charset[byte % charset.length]).join('')
  }

  // 复制到剪贴板
  async function copyValue(value: string) {
    try {
      const success = copyToClipboard(value)
      if (await success) {
        $toast.success(t('setting.system.copySuccess'))
      } else {
        $toast.error(t('setting.system.copyFailed'))
      }
    } catch (error) {
      $toast.error(t('setting.system.copyError'))
      console.error(error)
    }
  }

  // 选择下载器
  function selectDownloader(type: string) {
    if (wizardData.value.downloader.type === type) {
      // 重复点击已选中的类型，取消选择
      wizardData.value.downloader.type = ''
    } else {
      wizardData.value.downloader.type = type
      // 如果名称为空或为默认名称，则设置默认名称
      if (!wizardData.value.downloader.name || wizardData.value.downloader.name.includes('下载器')) {
        wizardData.value.downloader.name = `${type} 下载器`
      }
      // 不清空config，保留用户已输入的值
    }
  }

  // 选择媒体服务器
  function selectMediaServer(type: string) {
    if (wizardData.value.mediaServer.type === type) {
      // 重复点击已选中的类型，取消选择
      wizardData.value.mediaServer.type = ''
    } else {
      wizardData.value.mediaServer.type = type
      // 如果名称为空或为默认名称，则设置默认名称
      if (!wizardData.value.mediaServer.name || wizardData.value.mediaServer.name.includes('服务器')) {
        wizardData.value.mediaServer.name = `${type} 服务器`
      }
      // 不清空config和sync_libraries，保留用户已输入的值
    }
  }

  // 选择通知
  function selectNotification(type: NotificationChannelType) {
    if (wizardData.value.notification.type === type) {
      // 重复点击已选中的类型，取消选择
      wizardData.value.notification.type = ''
    } else {
      wizardData.value.notification.type = type
      // 如果名称为空或为默认名称，则设置默认名称
      if (!wizardData.value.notification.name || wizardData.value.notification.name.includes('通知')) {
        const displayNameMap: Record<string, string> = {
          wechat: '企业微信',
          telegram: 'Telegram',
        }
        wizardData.value.notification.name = `${displayNameMap[type] || type} 通知`
      }
      wizardData.value.notification.enabled = true
      // 不清空config和switchs，保留用户已输入的值
    }
  }

  // 选择预设规则
  function selectPreset(preset: string) {
    selectedPreset.value = preset

    switch (preset) {
      case '4k':
        wizardData.value.preferences.quality = '4K'
        wizardData.value.preferences.subtitle = 'bilingual'
        wizardData.value.preferences.resolution = '2160p'
        break
      case 'balanced':
        wizardData.value.preferences.quality = '1080P'
        wizardData.value.preferences.subtitle = 'chinese'
        wizardData.value.preferences.resolution = '1080p'
        break
      case 'chinese':
        wizardData.value.preferences.quality = '1080P'
        wizardData.value.preferences.subtitle = 'chinese'
        wizardData.value.preferences.resolution = '1080p'
        break
    }
  }

  // 更新偏好设置
  function updatePreferences(
    personalizationOptions: { excludeDolbyVision: boolean; excludeBluray: boolean },
    ruleSequences: Array<{ name: string; rule_string: string; media_type: string; category: string }>,
  ) {
    wizardData.value.preferences.personalizationOptions = personalizationOptions
    wizardData.value.preferences.ruleSequences = ruleSequences
  }

  // 清除验证错误状态
  function clearValidationErrors() {
    validationErrors.value.siteAuth = {
      site: false,
    }
    validationErrors.value.downloader = {
      name: false,
      host: false,
      apikey: false,
      username: false,
      password: false,
    }
    validationErrors.value.mediaServer = {
      name: false,
      host: false,
      apikey: false,
      token: false,
      username: false,
      password: false,
    }
    validationErrors.value.notification = {
      name: false,
    }
  }

  // 验证用户站点认证字段
  function validateSiteAuthFields(): { isValid: boolean; errors: string[] } {
    const errors: string[] = []
    clearValidationErrors()

    if (!wizardData.value.siteAuth.site) {
      return {
        isValid: true,
        errors,
      }
    }

    const selectedSite = authSites.value[wizardData.value.siteAuth.site]
    if (!selectedSite) {
      errors.push(t('setupWizard.siteAuth.siteConfigNotExist'))
      validationErrors.value.siteAuth.site = true
      return {
        isValid: false,
        errors,
      }
    }

    const fields = Object.keys(selectedSite.params || {}).filter(key => {
      return selectedSite.params[key]?.name && selectedSite.params[key]?.type
    })

    fields.forEach(key => {
      const fieldKey = `${wizardData.value.siteAuth.site.toUpperCase()}_${key.toUpperCase()}`
      const value = wizardData.value.siteAuth.params[fieldKey]
      if (value === undefined || value === null || value === '') {
        errors.push(t('setupWizard.siteAuth.fieldRequired', { name: selectedSite.params[key].name }))
        validationErrors.value.siteAuth[fieldKey] = true
      }
    })

    return {
      isValid: errors.length === 0,
      errors,
    }
  }

  // 验证下载器字段
  function validateDownloaderFields(): { isValid: boolean; errors: string[] } {
    const errors: string[] = []
    clearValidationErrors()

    // 名称必输
    if (!wizardData.value.downloader.name?.trim()) {
      errors.push(t('downloader.nameRequired'))
      validationErrors.value.downloader.name = true
    }

    // 主机地址必输
    if (!wizardData.value.downloader.config?.host?.trim()) {
      errors.push(t('downloader.hostRequired'))
      validationErrors.value.downloader.host = true
    }

    // 根据下载器类型验证其他必输项
    if (wizardData.value.downloader.type === 'qbittorrent') {
      const hasApiKey = !!wizardData.value.downloader.config?.apikey?.trim()
      if (!hasApiKey && !wizardData.value.downloader.config?.username?.trim()) {
        errors.push(t('downloader.usernameRequired'))
        validationErrors.value.downloader.username = true
      }
      if (!hasApiKey && !wizardData.value.downloader.config?.password?.trim()) {
        errors.push(t('downloader.passwordRequired'))
        validationErrors.value.downloader.password = true
      }
    } else if (wizardData.value.downloader.type === 'transmission' || wizardData.value.downloader.type === 'rtorrent') {
      if (!wizardData.value.downloader.config?.username?.trim()) {
        errors.push(t('downloader.usernameRequired'))
        validationErrors.value.downloader.username = true
      }
      if (!wizardData.value.downloader.config?.password?.trim()) {
        errors.push(t('downloader.passwordRequired'))
        validationErrors.value.downloader.password = true
      }
    }

    return {
      isValid: errors.length === 0,
      errors,
    }
  }

  // 验证媒体服务器字段
  function validateMediaServerFields(): { isValid: boolean; errors: string[] } {
    const errors: string[] = []
    clearValidationErrors()

    // 名称必输
    if (!wizardData.value.mediaServer.name?.trim()) {
      errors.push(t('mediaserver.nameRequired'))
      validationErrors.value.mediaServer.name = true
    }

    // 主机地址必输
    if (!wizardData.value.mediaServer.config?.host?.trim()) {
      errors.push(t('mediaserver.hostRequired'))
      validationErrors.value.mediaServer.host = true
    }

    // 根据媒体服务器类型验证API密钥或Token
    if (wizardData.value.mediaServer.type === 'emby' || wizardData.value.mediaServer.type === 'jellyfin') {
      if (!wizardData.value.mediaServer.config?.apikey?.trim()) {
        errors.push(t('mediaserver.apiKeyRequired'))
        validationErrors.value.mediaServer.apikey = true
      }
    } else if (wizardData.value.mediaServer.type === 'zspace') {
      if (!wizardData.value.mediaServer.config?.username?.trim()) {
        errors.push(t('mediaserver.usernameRequired'))
        validationErrors.value.mediaServer.username = true
      }
      if (!wizardData.value.mediaServer.config?.password?.trim()) {
        errors.push(t('mediaserver.passwordRequired'))
        validationErrors.value.mediaServer.password = true
      }
    } else if (wizardData.value.mediaServer.type === 'plex') {
      if (!wizardData.value.mediaServer.config?.token?.trim()) {
        errors.push(t('mediaserver.tokenRequired'))
        validationErrors.value.mediaServer.token = true
      }
    } else if (wizardData.value.mediaServer.type === 'trimemedia' || wizardData.value.mediaServer.type === 'ugreen') {
      if (!wizardData.value.mediaServer.config?.username?.trim()) {
        errors.push(t('mediaserver.usernameRequired'))
        validationErrors.value.mediaServer.username = true
      }
      if (!wizardData.value.mediaServer.config?.password?.trim()) {
        errors.push(t('mediaserver.passwordRequired'))
        validationErrors.value.mediaServer.password = true
      }
    }

    return {
      isValid: errors.length === 0,
      errors,
    }
  }

  // 验证通知字段
  function validateNotificationFields(): { isValid: boolean; errors: string[] } {
    const errors: string[] = []
    clearValidationErrors()

    // 名称必输
    if (!wizardData.value.notification.name?.trim()) {
      errors.push(t('notification.nameRequired'))
      validationErrors.value.notification.name = true
    }

    // 根据通知类型验证必输项
    const config = wizardData.value.notification.config || {}
    switch (wizardData.value.notification.type) {
      case 'wechat':
        if (!config.WECHAT_CORPID?.trim()) {
          errors.push(t('notification.wechat.corpIdRequired'))
          validationErrors.value.notification.WECHAT_CORPID = true
        }
        if (!config.WECHAT_APP_ID?.trim()) {
          errors.push(t('notification.wechat.appIdRequired'))
          validationErrors.value.notification.WECHAT_APP_ID = true
        }
        if (!config.WECHAT_APP_SECRET?.trim()) {
          errors.push(t('notification.wechat.appSecretRequired'))
          validationErrors.value.notification.WECHAT_APP_SECRET = true
        }
        break
      case 'telegram':
        if (!config.TELEGRAM_TOKEN?.trim()) {
          errors.push(t('notification.telegram.tokenRequired'))
          validationErrors.value.notification.TELEGRAM_TOKEN = true
        }
        if (!config.TELEGRAM_CHAT_ID?.trim()) {
          errors.push(t('notification.telegram.chatIdRequired'))
          validationErrors.value.notification.TELEGRAM_CHAT_ID = true
        }
        break
    }

    return {
      isValid: errors.length === 0,
      errors,
    }
  }

  // 验证基础参数字段
  function validateBasic(): { isValid: boolean; errors: string[] } {
    const errors: string[] = []
    if (!wizardData.value.basic.username) {
      errors.push(t('setupWizard.basic.usernameRequired'))
    }
    // 密码是可选的，但如果输入了新密码则需要校验当前密码、长度及一致性
    const nextPassword = wizardData.value.basic.password ?? ''
    const confirmPassword = wizardData.value.basic.confirmPassword ?? ''
    const currentPassword = wizardData.value.basic.currentPassword ?? ''
    if (nextPassword) {
      if (!currentPassword) {
        errors.push('修改密码请输入当前登录密码，或留空后在个人中心修改')
      }
      if (nextPassword.length < 6) {
        errors.push(t('setupWizard.basic.passwordMinLength'))
      }
      if (!confirmPassword) {
        errors.push(t('setupWizard.basic.confirmPasswordRequired'))
      } else if (nextPassword !== confirmPassword) {
        errors.push(t('setupWizard.basic.passwordMismatch'))
      }
    }
    if (!wizardData.value.basic.apiToken) {
      errors.push(t('setupWizard.basic.apiTokenRequired'))
    } else if (wizardData.value.basic.apiToken.length < 16) {
      errors.push(t('setting.system.apiTokenLength'))
    }
    return {
      isValid: errors.length === 0,
      errors,
    }
  }

  // 验证当前步骤的必输项
  function validateCurrentStep(): { isValid: boolean; errors: string[] } {
    const errors: string[] = []

    switch (currentStep.value) {
      case 1: // 基础设置
        errors.push(...validateBasic().errors)
        break

      case 2: // 存储设置
        if (wizardData.value.siteAuth.site) {
          const validation = validateSiteAuthFields()
          errors.push(...validation.errors)
        }
        break

      case 3: // 存储设置
        if (!wizardData.value.storage.downloadPath) {
          errors.push(t('setupWizard.storage.downloadPathRequired'))
        }
        if (!wizardData.value.storage.libraryPath) {
          errors.push(t('setupWizard.storage.libraryPathRequired'))
        }
        break

      case 4: // 下载器设置
        if (wizardData.value.downloader.type) {
          // 如果选择了下载器，则验证必输项
          const validation = validateDownloaderFields()
          errors.push(...validation.errors)
        }
        break

      case 5: // 媒体服务器设置
        if (wizardData.value.mediaServer.type) {
          // 如果选择了媒体服务器，则验证必输项
          const validation = validateMediaServerFields()
          errors.push(...validation.errors)
        }
        break

      case 6: // 通知设置
        if (wizardData.value.notification.type) {
          // 如果选择了通知，则验证必输项
          const validation = validateNotificationFields()
          errors.push(...validation.errors)
        }
        break

      case 7: // 偏好设置
        // 偏好设置有默认值，不需要验证
        break
    }

    return {
      isValid: errors.length === 0,
      errors,
    }
  }

  // 检查是否需要进行测试
  function shouldPerformTest(step: number): boolean {
    switch (step) {
      case 2: // 存储目录测试 - 总是需要测试
        return false
      case 3: // 存储目录测试 - 总是需要测试
        return true
      case 4: // 下载器测试 - 只有选择了下载器才测试
        return !!wizardData.value.downloader.type
      case 5: // 媒体服务器测试 - 只有选择了媒体服务器才测试
        return !!wizardData.value.mediaServer.type
      case 6: // 消息通知测试 - 只有选择了通知才测试
        return !!wizardData.value.notification.type
      default:
        return false
    }
  }

  // 连通性测试函数
  async function testConnectivity(step: number) {
    connectivityTest.value.isTesting = true
    connectivityTest.value.testMessage = ''
    connectivityTest.value.testProgress = 0
    connectivityTest.value.testResult = null
    connectivityTest.value.showResult = false

    try {
      let testResult: { success: boolean; message: string | null } = { success: false, message: null }

      switch (step) {
        case 2: // 存储目录测试
          break
        case 3: // 存储目录测试
          testResult = await testStorageConnectivity()
          break
        case 4: // 下载器测试
          testResult = await testDownloaderConnectivity()
          break
        case 5: // 媒体服务器测试
          testResult = await testMediaServerConnectivity()
          break
        case 6: // 消息通知测试
          testResult = await testNotificationConnectivity()
          break
      }

      // 设置测试结果
      connectivityTest.value.isTesting = false
      connectivityTest.value.testResult = testResult.success ? 'success' : 'error'
      connectivityTest.value.showResult = true

      // 根据结果显示不同的消息
      if (testResult.success) {
        connectivityTest.value.testMessage = t('setupWizard.connectivityTestSuccess')
      } else {
        // 显示API返回的具体错误原因
        connectivityTest.value.testMessage = testResult.message || t('setupWizard.connectivityTestFailed')
      }

      // 成功时2秒后隐藏结果，失败时保持显示直到用户操作
      if (testResult.success) {
        connectivityTest.value.showResult = false
        connectivityTest.value.testResult = null
      }

      return testResult.success
    } catch (error) {
      console.error('Connectivity test failed:', error)
      connectivityTest.value.isTesting = false
      connectivityTest.value.testResult = 'error'
      connectivityTest.value.showResult = true
      connectivityTest.value.testMessage = (error as Error).message || t('setupWizard.connectivityTestFailed')
      return false
    }
  }

  // 存储目录连通性测试
  async function testStorageConnectivity() {
    try {
      connectivityTest.value.testProgress = 30
      connectivityTest.value.testMessage = t('setupWizard.testingStorage')

      // 等待设置生效
      await new Promise(resolve => setTimeout(resolve, 2000))

      connectivityTest.value.testProgress = 60
      connectivityTest.value.testMessage = t('setupWizard.checkingStorage')

      // 调用存储测试API - 使用FileManagerModule
      const result: WizardApiEnvelope = await api.get('system/moduletest/FileManagerModule')
      connectivityTest.value.testProgress = 100

      if (result.success) {
        return { success: true, message: null }
      } else {
        return { success: false, message: result.message || t('setupWizard.storageTestFailed') }
      }
    } catch (error) {
      console.error('Storage test failed:', error)
      return { success: false, message: (error as Error).message || t('setupWizard.storageTestFailed') }
    }
  }

  // 下载器连通性测试
  async function testDownloaderConnectivity() {
    try {
      connectivityTest.value.testProgress = 30
      connectivityTest.value.testMessage = t('setupWizard.testingDownloader')

      // 等待设置生效
      await new Promise(resolve => setTimeout(resolve, 2000))

      connectivityTest.value.testProgress = 60
      connectivityTest.value.testMessage = t('setupWizard.checkingDownloader')

      // 获取正确的模块ID
      const downloaderType = wizardData.value.downloader.type
      if (!downloaderType) {
        return { success: false, message: t('setupWizard.downloaderNotSelected') }
      }

      const moduleid = typeToModuleMapping.downloader[downloaderType as keyof typeof typeToModuleMapping.downloader]
      if (!moduleid) {
        return { success: false, message: t('setupWizard.unsupportedDownloaderType', { type: downloaderType }) }
      }

      const result: WizardApiEnvelope = await api.get(`system/moduletest/${moduleid}`)
      connectivityTest.value.testProgress = 100

      if (result.success) {
        return { success: true, message: null }
      } else {
        return { success: false, message: result.message || t('setupWizard.downloaderTestFailed') }
      }
    } catch (error) {
      console.error('Downloader test failed:', error)
      return { success: false, message: (error as Error).message || t('setupWizard.downloaderTestFailed') }
    }
  }

  // 媒体服务器连通性测试
  async function testMediaServerConnectivity() {
    try {
      connectivityTest.value.testProgress = 30
      connectivityTest.value.testMessage = t('setupWizard.testingMediaServer')

      // 等待设置生效
      await new Promise(resolve => setTimeout(resolve, 2000))

      connectivityTest.value.testProgress = 60
      connectivityTest.value.testMessage = t('setupWizard.checkingMediaServer')

      // 获取正确的模块ID
      const mediaServerType = wizardData.value.mediaServer.type
      if (!mediaServerType) {
        return { success: false, message: t('setupWizard.mediaServerNotSelected') }
      }

      const moduleid = typeToModuleMapping.mediaServer[mediaServerType as keyof typeof typeToModuleMapping.mediaServer]
      if (!moduleid) {
        return { success: false, message: t('setupWizard.unsupportedMediaServerType', { type: mediaServerType }) }
      }

      const result: WizardApiEnvelope = await api.get(`system/moduletest/${moduleid}`)
      connectivityTest.value.testProgress = 100

      if (result.success) {
        return { success: true, message: null }
      } else {
        return { success: false, message: result.message || t('setupWizard.mediaServerTestFailed') }
      }
    } catch (error) {
      console.error('Media server test failed:', error)
      return { success: false, message: (error as Error).message || t('setupWizard.mediaServerTestFailed') }
    }
  }

  // 使用未保存配置发送真实测试通知
  async function testNotificationConnectivity() {
    try {
      connectivityTest.value.testProgress = 30
      connectivityTest.value.testMessage = t('setupWizard.testingNotification')

      const notificationType = wizardData.value.notification.type
      if (!notificationType) {
        return { success: false, message: t('setupWizard.notificationNotSelected') }
      }

      connectivityTest.value.testProgress = 60
      connectivityTest.value.testMessage = t('setupWizard.checkingNotification')
      const notification: NotificationConf = {
        name: wizardData.value.notification.name,
        type: notificationType,
        enabled: wizardData.value.notification.enabled,
        config: { ...wizardData.value.notification.config },
        switchs: [...wizardData.value.notification.switchs],
      }
      const result: { success: boolean; message?: string } = await api.post('system/notification/test', notification)
      connectivityTest.value.testProgress = 100
      return result.success
        ? { success: true, message: null }
        : { success: false, message: result.message || t('setupWizard.notificationTestFailed') }
    } catch (error) {
      console.error('Notification test failed:', error)
      return {
        success: false,
        message: getApiErrorMessage(error) || t('setupWizard.notificationTestFailed'),
      }
    }
  }

  // 弹出单条去重后的校验错误 Toast，避免移动端连续点击触发多条 Toast 堆积溢出
  function showValidationErrorToast(errors: string[]) {
    const uniqueErrors = Array.from(new Set(errors.map(err => err.trim()).filter(Boolean)))
    if (!uniqueErrors.length) return

    const message = uniqueErrors.join('；')
    const now = Date.now()
    if (message === lastValidationToastMessage && now - lastValidationToastAt < VALIDATION_TOAST_DEDUPE_MS) {
      return
    }

    const toastWithDismiss = $toast as typeof $toast & { dismiss?: (id: string | number) => void }
    if (lastValidationToastId !== null && typeof toastWithDismiss.dismiss === 'function') {
      toastWithDismiss.dismiss(lastValidationToastId)
    }

    lastValidationToastMessage = message
    lastValidationToastAt = now
    const toastId = $toast.error(message)
    lastValidationToastId = typeof toastId === 'string' || typeof toastId === 'number' ? toastId : null
  }

  // 下一步
  async function nextStep() {
    // 验证当前步骤的必输项
    const validation = validateCurrentStep()
    if (!validation.isValid) {
      showValidationErrorToast(validation.errors)
      return false
    }

    lastValidationToastMessage = ''
    lastValidationToastAt = 0

    // 保存当前步骤的设置
    const saved = await saveCurrentStepSettings()
    if (!saved) {
      return false
    }

    // 检查是否需要进行测试
    const needsTest = shouldPerformTest(currentStep.value)
    if (needsTest) {
      const testResult = await testConnectivity(currentStep.value)
      if (!testResult) {
        return false
      }
    }

    // 如果不是最后一步，则前进到下一步
    if (currentStep.value < totalSteps) {
      currentStep.value++
      connectivityTest.value.showResult = false
    }

    return true
  }

  // 上一步
  function prevStep() {
    if (currentStep.value > 1) {
      currentStep.value--
    }
    connectivityTest.value.showResult = false
    lastValidationToastMessage = ''
    lastValidationToastAt = 0
  }

  // 保存当前步骤的设置
  async function saveCurrentStepSettings() {
    if (isSavingStep.value) return false
    isSavingStep.value = true
    try {
      switch (currentStep.value) {
        case 1:
          return await saveBasicSettings()
        case 2:
          return await saveSiteAuthSettings()
        case 3:
          return await saveStorageSettings()
        case 4:
          return await saveDownloaderSettings()
        case 5:
          return await saveMediaServerSettings()
        case 6:
          return await saveNotificationSettings()
        case 7:
          return await savePreferenceSettings()
      }
    } catch (error) {
      console.error('Save current step settings failed:', error)
      $toast.error(t('setupWizard.saveStepFailed'))
      return false
    } finally {
      isSavingStep.value = false
    }
    return true
  }

  // 完成向导
  async function completeWizard() {
    try {
      // 先处理下一步（保存当前步骤设置）
      const saved = await nextStep()
      if (!saved) {
        return
      }
      // 保存设置向导完成状态
      await saveSetupWizardState()

      // 同步关闭当前用户会话中的首次向导标记
      if (getActivePinia()) {
        const userStore = useUserStore()
        userStore.setWizard(false)
      }

      // 完成向导后清空内存中的明文密码与向导单例状态
      resetSetupWizardState()

      $toast.success(t('setupWizard.completed'))
      router.push('/')
    } catch (error) {
      console.error('Setup wizard failed:', error)
      $toast.error(t('setupWizard.failed'))
    }
  }

  // 更新用户密码（统一由调用方弹出错误提示，避免 AxiosError instanceof Error 吞错；对齐后端强制 current_password 校验）
  async function updateUserPassword() {
    const nextPassword = wizardData.value.basic.password ?? ''
    const currentPassword = wizardData.value.basic.currentPassword ?? ''
    if (wizardData.value.basic.username && nextPassword) {
      if (!currentPassword) {
        throw new Error('修改密码请输入当前登录密码，或留空后在个人中心修改')
      }
      try {
        // 唯一 admin 账号，携带当前登录密码更新当前用户密码
        const result: { success?: boolean; message?: string } = await api.put('user/current', {
          password: nextPassword,
          current_password: currentPassword,
        })
        if (!result?.success) {
          throw new Error(result?.message || t('setupWizard.passwordUpdateFailed'))
        }
      } catch (error) {
        console.error('Update user password failed:', error)
        throw error
      }
    }
  }

  // 保存基础设置
  async function saveBasicSettings() {
    try {
      const basicSettings = {
        APP_DOMAIN: wizardData.value.basic.appDomain,
        API_TOKEN: wizardData.value.basic.apiToken,
        RECOGNIZE_SOURCE: 'themoviedb',
        OCR_HOST: wizardData.value.basic.ocrHost,
        PROXY_HOST: wizardData.value.basic.proxyHost,
        GITHUB_TOKEN: wizardData.value.basic.githubToken,
      }

      // 保存基础设置
      const response: WizardApiEnvelope = await api.post('system/env', basicSettings)
      if (!response?.success) {
        $toast.error(response?.message || t('setupWizard.saveBasicSettingsFailed'))
        return false
      }

      // 如果输入了密码，验证密码一致性
      if (wizardData.value.basic.password) {
        if (wizardData.value.basic.password !== wizardData.value.basic.confirmPassword) {
          $toast.error(t('setupWizard.basic.passwordMismatch'))
          return false
        }
        // 更新用户密码，不论业务失败或网络/AxiosError 异常均显式弹错不吞错
        try {
          await updateUserPassword()
          clearSetupWizardPasswords()
        } catch (passwordError) {
          $toast.error(getApiErrorMessage(passwordError) || t('setupWizard.passwordUpdateFailed'))
          return false
        }
      }
      return true
    } catch (error) {
      console.error('Save basic settings failed:', error)
      $toast.error(getApiErrorMessage(error) || t('setupWizard.saveBasicSettingsFailed'))
      return false
    }
  }

  // 保存存储配置
  async function saveStorageSettings() {
    try {
      // 创建本地存储，并保留其余非本地存量存储（如网盘）
      const existingLocal = existingSettings.value.storages.find(item => item?.type === 'local')
      const storage = {
        name: existingLocal?.name || '本地存储',
        type: 'local',
        config: existingLocal?.config ? { ...existingLocal.config } : {},
      }
      const restStorages = existingSettings.value.storages.filter(
        item => item && item.type !== 'local' && item.name !== storage.name,
      )
      const mergedStorages = [storage, ...restStorages]
      const storageResponse: WizardApiEnvelope = await api.post('system/setting/Storages', mergedStorages)
      if (!storageResponse?.success) {
        $toast.error(storageResponse?.message || t('setupWizard.saveStorageSettingsFailed'))
        return false
      }
      existingSettings.value.storages = mergedStorages

      // 更新首项目录配置并保留索引 >= 1 的其余目录配置
      const existingFirstDir = existingSettings.value.directories[0]
      const directory = {
        name: existingFirstDir?.name || '默认目录',
        storage: existingFirstDir?.storage || 'local',
        library_storage: existingFirstDir?.library_storage || 'local',
        download_path: wizardData.value.storage.downloadPath,
        library_path: wizardData.value.storage.libraryPath,
        priority: 0,
        monitor_type: existingFirstDir?.monitor_type ?? 'downloader',
        media_type: existingFirstDir?.media_type ?? '',
        media_category: existingFirstDir?.media_category ?? '',
        download_type_folder: existingFirstDir?.download_type_folder ?? true,
        download_category_folder: existingFirstDir?.download_category_folder ?? true,
        transfer_type: wizardData.value.storage.transferType,
        overwrite_mode: wizardData.value.storage.overwriteMode,
        renaming: existingFirstDir?.renaming ?? true,
        scraping: existingFirstDir?.scraping ?? true,
        notify: existingFirstDir?.notify ?? true,
        library_type_folder: existingFirstDir?.library_type_folder ?? true,
        library_category_folder: existingFirstDir?.library_category_folder ?? true,
      }
      const restDirectories = existingSettings.value.directories
        .slice(1)
        .filter(item => item && item.name !== directory.name)
      const mergedDirectories = [directory, ...restDirectories]

      const directoryResponse: WizardApiEnvelope = await api.post('system/setting/Directories', mergedDirectories)
      if (!directoryResponse?.success) {
        $toast.error(directoryResponse?.message || t('setupWizard.saveStorageSettingsFailed'))
        return false
      }
      existingSettings.value.directories = mergedDirectories
      return true
    } catch (error) {
      console.error('Save storage settings failed:', error)
      $toast.error(getApiErrorMessage(error) || t('setupWizard.saveStorageSettingsFailed'))
      return false
    }
  }

  // 保存用户站点认证设置
  async function saveSiteAuthSettings() {
    try {
      if (!wizardData.value.siteAuth.site) {
        return true
      }

      const response: WizardApiEnvelope = await api.post('site/auth', {
        site: wizardData.value.siteAuth.site,
        params: wizardData.value.siteAuth.params,
      })

      if (!response.success) {
        $toast.error(t('setupWizard.saveSiteAuthSettingsFailed', { message: response.message }))
        return false
      }

      return true
    } catch (error) {
      console.error('Save site auth settings failed:', error)
      $toast.error(t('setupWizard.saveSiteAuthSettingsFailed', { message: (error as Error).message || '' }))
      return false
    }
  }

  // 保存下载器配置
  async function saveDownloaderSettings() {
    if (wizardData.value.downloader.type) {
      try {
        // 保存当前选中类型的配置并保留索引 >= 1 的其余下载器
        const config = { ...wizardData.value.downloader.config }

        const downloader = {
          ...(existingSettings.value.downloaders[0] || {}),
          name: wizardData.value.downloader.name,
          type: wizardData.value.downloader.type,
          default: true,
          enabled: true,
          config: config,
        }
        const restDownloaders = existingSettings.value.downloaders
          .slice(1)
          .filter(item => item && item.name !== downloader.name)
          .map(item => ({ ...item, default: false }))
        const mergedDownloaders = [downloader, ...restDownloaders]

        const response: WizardApiEnvelope = await api.post('system/setting/Downloaders', mergedDownloaders)
        if (!response?.success) {
          $toast.error(response?.message || t('setupWizard.saveDownloaderSettingsFailed'))
          return false
        }
        existingSettings.value.downloaders = mergedDownloaders
        return true
      } catch (error) {
        console.error('Save downloader settings failed:', error)
        $toast.error(getApiErrorMessage(error) || t('setupWizard.saveDownloaderSettingsFailed'))
        return false
      }
    } else {
      console.log('No downloader selected, skipping save')
      return true
    }
  }

  // 保存媒体服务器配置
  async function saveMediaServerSettings() {
    if (wizardData.value.mediaServer.type) {
      try {
        // 保存当前选中类型的配置并保留索引 >= 1 的其余媒体服务器
        const config = { ...wizardData.value.mediaServer.config }
        const sync_libraries = [...(wizardData.value.mediaServer.sync_libraries || [])]

        const mediaServer = {
          ...(existingSettings.value.mediaServers[0] || {}),
          name: wizardData.value.mediaServer.name,
          type: wizardData.value.mediaServer.type,
          enabled: true,
          config: config,
          sync_libraries: sync_libraries,
        }
        const restMediaServers = existingSettings.value.mediaServers
          .slice(1)
          .filter(item => item && item.name !== mediaServer.name)
        const mergedMediaServers = [mediaServer, ...restMediaServers]

        const response: WizardApiEnvelope = await api.post('system/setting/MediaServers', mergedMediaServers)
        if (!response?.success) {
          $toast.error(response?.message || t('setupWizard.saveMediaServerSettingsFailed'))
          return false
        }
        existingSettings.value.mediaServers = mergedMediaServers
        if (mediaServer.name && !savedMediaServerNames.value.includes(mediaServer.name)) {
          savedMediaServerNames.value = [...savedMediaServerNames.value, mediaServer.name]
        }
        return true
      } catch (error) {
        console.error('Save media server settings failed:', error)
        $toast.error(getApiErrorMessage(error) || t('setupWizard.saveMediaServerSettingsFailed'))
        return false
      }
    } else {
      console.log('No media server selected, skipping save')
      return true
    }
  }

  // 保存通知配置
  async function saveNotificationSettings() {
    if (wizardData.value.notification.type) {
      try {
        // 保存当前选中类型的配置并保留索引 >= 1 的其余通知渠道
        const config = { ...wizardData.value.notification.config }
        const switchs = [...(wizardData.value.notification.switchs || [])]
        const channelId =
          wizardData.value.notification.id ||
          existingSettings.value.notifications[0]?.id ||
          globalThis.crypto?.randomUUID?.() ||
          `n-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

        const notification = {
          id: channelId,
          name: wizardData.value.notification.name,
          type: wizardData.value.notification.type,
          enabled: wizardData.value.notification.enabled,
          config: config,
          switchs: switchs,
        }
        const restNotifications = existingSettings.value.notifications
          .slice(1)
          .filter(item => item && item.name !== notification.name && (!channelId || item.id !== channelId))
        const mergedNotifications = [notification, ...restNotifications]

        const response: WizardApiEnvelope = await api.post('system/setting/Notifications', mergedNotifications)
        if (!response?.success) {
          $toast.error(response?.message || t('setupWizard.saveNotificationSettingsFailed'))
          return false
        }
        wizardData.value.notification.id = channelId
        existingSettings.value.notifications = mergedNotifications
        return true
      } catch (error) {
        console.error('Save notification settings failed:', error)
        $toast.error(getApiErrorMessage(error) || t('setupWizard.saveNotificationSettingsFailed'))
        return false
      }
    } else {
      console.log('No notification selected, skipping save')
      return true
    }
  }

  // 保存资源偏好设置
  async function savePreferenceSettings() {
    try {
      // 如果有自定义规则序列，保存到用户过滤规则组
      if (wizardData.value.preferences.ruleSequences && wizardData.value.preferences.ruleSequences.length > 0) {
        const newRuleSequences = wizardData.value.preferences.ruleSequences
        const newNames = new Set(newRuleSequences.map(rule => rule.name))
        const hasMatchingExisting = existingSettings.value.userFilterRuleGroups.some(group => newNames.has(group?.name))
        const restRuleGroups = (
          hasMatchingExisting
            ? existingSettings.value.userFilterRuleGroups
            : existingSettings.value.userFilterRuleGroups.slice(1)
        ).filter(group => group && !newNames.has(group.name))
        const mergedRuleGroups = [...newRuleSequences, ...restRuleGroups]

        // 保存当前选中的规则组并保留其余存量规则组到 UserFilterRuleGroups
        const filterResponse: WizardApiEnvelope = await api.post(
          'system/setting/UserFilterRuleGroups',
          mergedRuleGroups,
        )
        if (!filterResponse?.success) {
          $toast.error(filterResponse?.message || t('setupWizard.savePreferenceSettingsFailed'))
          return false
        }
        existingSettings.value.userFilterRuleGroups = mergedRuleGroups
        // 保存规则组名称（一维字符串数组）到其他设置
        const ruleGroupNames = newRuleSequences.map(rule => rule.name)

        // 保存到 SubscribeFilterRuleGroups
        const subscribeRuleRes: WizardApiEnvelope = await api.post(
          'system/setting/SubscribeFilterRuleGroups',
          ruleGroupNames,
        )
        if (!subscribeRuleRes?.success) {
          $toast.error(subscribeRuleRes?.message || t('setupWizard.savePreferenceSettingsFailed'))
          return false
        }

        // 保存到 BestVersionFilterRuleGroups
        const bestVersionRuleRes: WizardApiEnvelope = await api.post(
          'system/setting/BestVersionFilterRuleGroups',
          ruleGroupNames,
        )
        if (!bestVersionRuleRes?.success) {
          $toast.error(bestVersionRuleRes?.message || t('setupWizard.savePreferenceSettingsFailed'))
          return false
        }
      }
      return true
    } catch (error) {
      console.error('Save preference settings failed:', error)
      $toast.error(getApiErrorMessage(error) || t('setupWizard.savePreferenceSettingsFailed'))
      return false
    }
  }

  // 保存设置向导完成状态
  async function saveSetupWizardState() {
    try {
      const response: WizardApiEnvelope = await api.post('system/setting/SetupWizardState', '1')
      if (response.success) {
        console.log('Setup wizard state saved successfully')
      }
    } catch (error) {
      console.error('Save setup wizard state failed:', error)
      // 这里不显示错误提示，因为向导状态保存失败不应该阻止用户完成向导
    }
  }

  // 加载系统设置
  async function loadSystemSettings() {
    try {
      const result: WizardApiEnvelope<Record<string, string | undefined>> = await api.get('system/env')
      if (result.success && result.data) {
        // 加载基础设置
        if (result.data.APP_DOMAIN) {
          wizardData.value.basic.appDomain = result.data.APP_DOMAIN
        }
        if (result.data.API_TOKEN) {
          wizardData.value.basic.apiToken = result.data.API_TOKEN
        }
        if (result.data.PROXY_HOST) {
          wizardData.value.basic.proxyHost = result.data.PROXY_HOST
        }
        if (result.data.OCR_HOST) {
          wizardData.value.basic.ocrHost = result.data.OCR_HOST
        }
        if (result.data.GITHUB_TOKEN) {
          wizardData.value.basic.githubToken = result.data.GITHUB_TOKEN
        }
        if (result.data.SUPERUSER) {
          wizardData.value.basic.username = result.data.SUPERUSER
        }

        // 如果没有API Token，则创建一个随机的
        if (!wizardData.value.basic.apiToken) {
          createRandomString()
        }
      }
    } catch (error) {
      console.log('Load system settings failed:', error)
    }
  }

  // 加载用户站点认证列表
  async function loadAuthSites() {
    try {
      authSites.value = (await api.get('site/auth')) || {}
    } catch (error) {
      console.log('Load auth sites failed:', error)
    }
  }

  // 加载用户站点认证设置
  async function loadSiteAuthSettings() {
    try {
      const result: WizardApiEnvelope<{ value?: { site?: string; params?: Record<string, string | number> } }> =
        await api.get('system/setting/UserSiteAuthParams')
      if (result.success && result.data?.value) {
        wizardData.value.siteAuth.site = result.data.value.site || ''
        wizardData.value.siteAuth.params = result.data.value.params || {}
      }
    } catch (error) {
      console.log('Load site auth settings failed:', error)
    }
  }

  // 加载存储与目录设置（管理员向导使用完整存储接口以保留 config 凭据，防止被脱敏写空）
  async function loadStorageSettings() {
    try {
      const storageResult: WizardApiEnvelope<{ value?: StorageConf[] }> = await api.get('system/setting/Storages')
      const storageList = Array.isArray(storageResult?.data?.value) ? storageResult.data.value : []
      existingSettings.value.storages = storageList
    } catch (error) {
      console.log('Load storages failed:', error)
      existingSettings.value.storages = []
    }

    try {
      const result: WizardApiEnvelope<{ value?: TransferDirectoryConf[] }> = await api.get(
        'system/setting/public/Directories',
      )
      const directories = Array.isArray(result?.data?.value) ? result.data.value : []
      existingSettings.value.directories = directories
      if (result.success && directories.length > 0) {
        const directory = directories[0]
        wizardData.value.storage.downloadPath = directory.download_path || ''
        wizardData.value.storage.libraryPath = directory.library_path || ''
        wizardData.value.storage.transferType = directory.transfer_type || 'link'
        wizardData.value.storage.overwriteMode = directory.overwrite_mode || 'never'
      }
    } catch (error) {
      console.log('Load storage settings failed:', error)
      existingSettings.value.directories = []
    }
  }

  // 加载下载器设置
  async function loadDownloaderSettings() {
    try {
      const result: WizardApiEnvelope<{ value?: DownloaderConf[] }> = await api.get('system/setting/Downloaders')
      const downloaders = Array.isArray(result?.data?.value) ? result.data.value : []
      existingSettings.value.downloaders = downloaders
      if (result.success && downloaders.length > 0) {
        const downloader = downloaders[0]
        wizardData.value.downloader.type = downloader.type
        wizardData.value.downloader.name = downloader.name
        wizardData.value.downloader.config = downloader.config || {}
      }
    } catch (error) {
      console.log('Load downloader settings failed:', error)
      existingSettings.value.downloaders = []
    }
  }

  // 加载媒体服务器设置
  async function loadMediaServerSettings() {
    try {
      const result: WizardApiEnvelope<{ value?: MediaServerConf[] }> = await api.get('system/setting/MediaServers')
      const mediaServers = Array.isArray(result?.data?.value) ? result.data.value : []
      existingSettings.value.mediaServers = mediaServers
      savedMediaServerNames.value = mediaServers.map((item: MediaServerConf) => item?.name).filter(Boolean)
      if (result.success && mediaServers.length > 0) {
        const mediaServer = mediaServers[0]
        wizardData.value.mediaServer.type = mediaServer.type
        wizardData.value.mediaServer.name = mediaServer.name
        wizardData.value.mediaServer.config = mediaServer.config || {}
        wizardData.value.mediaServer.sync_libraries = mediaServer.sync_libraries || []
      }
    } catch (error) {
      console.log('Load media server settings failed:', error)
      existingSettings.value.mediaServers = []
      savedMediaServerNames.value = []
    }
  }

  // 加载通知设置
  async function loadNotificationSettings() {
    try {
      const result: WizardApiEnvelope<{ value?: NotificationConf[] }> = await api.get('system/setting/Notifications')
      const notifications = Array.isArray(result?.data?.value) ? result.data.value : []
      existingSettings.value.notifications = notifications
      if (result.success && notifications.length > 0) {
        const notification = notifications[0]
        wizardData.value.notification.id = notification.id
        wizardData.value.notification.type = notification.type
        wizardData.value.notification.name = notification.name
        wizardData.value.notification.enabled = notification.enabled
        wizardData.value.notification.config = notification.config || {}
        wizardData.value.notification.switchs = notification.switchs || []
      }
    } catch (error) {
      console.log('Load notification settings failed:', error)
      existingSettings.value.notifications = []
    }
  }

  // 加载存量用户过滤规则组
  async function loadUserFilterRuleGroupsSettings() {
    try {
      const result: WizardApiEnvelope<{ value?: FilterRuleGroup[] }> = await api.get(
        'system/setting/UserFilterRuleGroups',
      )
      existingSettings.value.userFilterRuleGroups = Array.isArray(result?.data?.value) ? result.data.value : []
    } catch (error) {
      console.log('Load user filter rule groups failed:', error)
      existingSettings.value.userFilterRuleGroups = []
    }
  }

  // 加载全部存量设置
  async function loadExistingSettings() {
    await loadSystemSettings()
    await loadAuthSites()
    await loadSiteAuthSettings()
    await loadStorageSettings()
    await loadDownloaderSettings()
    await loadMediaServerSettings()
    await loadNotificationSettings()
    await loadUserFilterRuleGroupsSettings()
  }

  // 初始化
  async function initialize() {
    isLoading.value = true
    try {
      await loadExistingSettings()
    } finally {
      isLoading.value = false
    }
  }

  return {
    // 状态
    currentStep,
    totalSteps,
    stepTitles,
    stepDescriptions,
    wizardData,
    authSites,
    selectedPreset,
    connectivityTest,
    validationErrors,
    isLoading,
    isSavingStep,
    savedMediaServerNames,
    existingSettings,

    // 方法
    createRandomString,
    copyValue,
    selectDownloader,
    selectMediaServer,
    selectNotification,
    selectPreset,
    updatePreferences,
    validateBasic,
    validateCurrentStep,
    validateSiteAuthFields,
    validateDownloaderFields,
    validateMediaServerFields,
    validateNotificationFields,
    clearValidationErrors,
    testConnectivity,
    updateUserPassword,
    nextStep,
    prevStep,
    completeWizard,
    loadExistingSettings,
    initialize,
    clearSetupWizardPasswords,
    resetSetupWizardState,
  }
}
