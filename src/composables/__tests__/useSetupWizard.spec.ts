import { resetSetupWizardState, useSetupWizard } from '@/composables/useSetupWizard'
import { createPinia, setActivePinia } from 'pinia'
import { useAuthStore, useUserStore } from '@/stores'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  apiPut: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  routerPush: vi.fn(),
}))

vi.mock('@/api', async importOriginal => {
  const actual = await importOriginal<typeof import('@/api')>()
  return {
    ...actual,
    default: {
      get: mocks.apiGet,
      post: mocks.apiPost,
      put: mocks.apiPut,
    },
  }
})

vi.mock('vue-toastification', () => ({
  useToast: () => ({
    error: mocks.toastError,
    success: mocks.toastSuccess,
  }),
}))

vi.mock('vue-router', async importOriginal => ({
  ...(await importOriginal<typeof import('vue-router')>()),
  useRouter: () => ({ push: mocks.routerPush }),
}))

describe('useSetupWizard', () => {
  beforeEach(() => {
    resetSetupWizardState()
    mocks.apiGet.mockReset()
    mocks.apiPost.mockReset()
    mocks.apiPut.mockReset()
    mocks.toastError.mockReset()
    mocks.toastSuccess.mockReset()
    mocks.routerPush.mockReset()
  })

  it('validates apiToken minimum length of 16, requires current_password for password change, and surfaces updateUserPassword errors without swallowing AxiosError', async () => {
    const wizard = useSetupWizard()
    wizard.currentStep.value = 1
    wizard.wizardData.value.basic.username = 'admin'
    wizard.wizardData.value.basic.apiToken = 'short-token'
    wizard.wizardData.value.basic.currentPassword = ''
    wizard.wizardData.value.basic.password = ''
    wizard.wizardData.value.basic.confirmPassword = ''

    const invalidCheck = wizard.validateCurrentStep()
    expect(invalidCheck.isValid).toBe(false)
    expect(invalidCheck.errors).toContain('API Token不得低于16位')

    const candidateSecret = ['newpass', '123'].join('')
    const currentSecret = ['oldpass', '456'].join('')
    wizard.wizardData.value.basic.apiToken = '1234567890abcdef1234'
    wizard.wizardData.value.basic.password = candidateSecret
    wizard.wizardData.value.basic.confirmPassword = candidateSecret

    // 未填当前登录密码时阻断修改并提示
    const missingCurrent = wizard.validateCurrentStep()
    expect(missingCurrent.isValid).toBe(false)
    expect(missingCurrent.errors).toContain('修改密码请输入当前登录密码，或留空后在个人中心修改')

    wizard.wizardData.value.basic.currentPassword = currentSecret
    mocks.apiPost.mockResolvedValue({ success: true })
    mocks.apiPut.mockResolvedValueOnce({ success: false, message: '弱密码被拒绝' })

    const advanced = await wizard.nextStep()
    expect(advanced).toBe(false)
    expect(mocks.apiPut).toHaveBeenCalledWith('user/current', {
      password: candidateSecret,
      current_password: currentSecret,
    })
    expect(mocks.toastError).toHaveBeenCalledWith('弱密码被拒绝')
    expect(wizard.isSavingStep.value).toBe(false)

    // AxiosError（继承自 Error）抛错时不得静默吞错
    mocks.toastError.mockClear()
    const axiosLikeError = Object.assign(new Error('Request failed with status code 400'), {
      response: { data: { message: '当前登录密码错误' } },
    })
    mocks.apiPut.mockRejectedValueOnce(axiosLikeError)
    const advancedOnAxiosErr = await wizard.nextStep()
    expect(advancedOnAxiosErr).toBe(false)
    expect(mocks.toastError).toHaveBeenCalledWith('当前登录密码错误')
  })

  it('preserves multi-instance settings (index >= 1) and saves 1D ruleGroupNames array', async () => {
    mocks.apiGet.mockImplementation((url: string) => {
      switch (url) {
        case 'system/env':
          return Promise.resolve({
            success: true,
            data: { SUPERUSER: 'admin', API_TOKEN: '1234567890abcdef1234' },
          })
        case 'site/auth':
          return Promise.resolve({})
        case 'system/setting/UserSiteAuthParams':
          return Promise.resolve({ success: true, data: { value: {} } })
        case 'system/setting/Storages':
          return Promise.resolve({
            success: true,
            data: {
              value: [
                { name: '本地存储', type: 'local', config: {} },
                { name: '115网盘', type: 'u115', config: { token: 'keep' } },
              ],
            },
          })
        case 'system/setting/public/Directories':
          return Promise.resolve({
            success: true,
            data: {
              value: [
                { name: '默认目录', storage: 'local', download_path: '/dl1', library_path: '/lib1' },
                { name: '动漫目录', storage: 'u115', download_path: '/dl2', library_path: '/lib2' },
              ],
            },
          })
        case 'system/setting/Downloaders':
          return Promise.resolve({
            success: true,
            data: {
              value: [
                { name: 'qb1', type: 'qbittorrent', config: { host: 'http://127.0.0.1:8080', apikey: 'key1' } },
                { name: 'tr2', type: 'transmission', config: { host: 'http://127.0.0.1:9091' } },
              ],
            },
          })
        case 'system/setting/MediaServers':
          return Promise.resolve({
            success: true,
            data: {
              value: [
                { name: 'emby1', type: 'emby', config: { host: 'http://127.0.0.1:8096', apikey: 'ekey' } },
                { name: 'plex2', type: 'plex', config: { host: 'http://127.0.0.1:32400', token: 'ptok' } },
              ],
            },
          })
        case 'system/setting/Notifications':
          return Promise.resolve({
            success: true,
            data: {
              value: [
                {
                  id: 'n1',
                  name: 'tg1',
                  type: 'telegram',
                  enabled: true,
                  config: { TELEGRAM_TOKEN: 't', TELEGRAM_CHAT_ID: 'c' },
                  switchs: [],
                },
                { id: 'n2', name: 'wx2', type: 'wechat', enabled: true, config: { WECHAT_CORPID: 'w' }, switchs: [] },
              ],
            },
          })
        case 'system/setting/UserFilterRuleGroups':
          return Promise.resolve({
            success: true,
            data: {
              value: [
                { name: '旧首项规则组', rule_string: '4K', media_type: '', category: '' },
                { name: '保留的动漫规则组', rule_string: 'CNSUB', media_type: '电视剧', category: '动漫' },
              ],
            },
          })
        default:
          return Promise.resolve({ success: true })
      }
    })
    mocks.apiPost.mockResolvedValue({ success: true })

    const wizard = useSetupWizard()
    await wizard.initialize()

    // 步骤 3：保存存储与目录时保留索引 >= 1 的存量项
    wizard.currentStep.value = 3
    wizard.wizardData.value.storage.downloadPath = '/dl1-updated'
    wizard.wizardData.value.storage.libraryPath = '/lib1-updated'
    // 跳过 2 秒等待的连通性测试，只验证保存阶段数据：mock moduletest 通过并加速定时器
    vi.useFakeTimers()
    const step3Promise = wizard.nextStep()
    await vi.runAllTimersAsync()
    await step3Promise
    expect(mocks.apiPost).toHaveBeenCalledWith('system/setting/Storages', [
      expect.objectContaining({ type: 'local' }),
      expect.objectContaining({ name: '115网盘', type: 'u115' }),
    ])
    expect(mocks.apiPost).toHaveBeenCalledWith('system/setting/Directories', [
      expect.objectContaining({ download_path: '/dl1-updated', library_path: '/lib1-updated' }),
      expect.objectContaining({ name: '动漫目录', storage: 'u115' }),
    ])

    // 步骤 4：保存下载器时保留索引 >= 1 的存量项
    wizard.currentStep.value = 4
    const step4Promise = wizard.nextStep()
    await vi.runAllTimersAsync()
    await step4Promise
    expect(mocks.apiPost).toHaveBeenCalledWith('system/setting/Downloaders', [
      expect.objectContaining({ name: 'qb1', type: 'qbittorrent', default: true }),
      expect.objectContaining({ name: 'tr2', type: 'transmission', default: false }),
    ])

    // 步骤 5：保存媒体服务器时保留索引 >= 1 的存量项
    wizard.currentStep.value = 5
    const step5Promise = wizard.nextStep()
    await vi.runAllTimersAsync()
    await step5Promise
    expect(mocks.apiPost).toHaveBeenCalledWith('system/setting/MediaServers', [
      expect.objectContaining({ name: 'emby1', type: 'emby' }),
      expect.objectContaining({ name: 'plex2', type: 'plex' }),
    ])
    vi.useRealTimers()

    // 步骤 6：保存通知渠道时保留索引 >= 1 的存量项
    wizard.currentStep.value = 6
    await wizard.nextStep()
    expect(mocks.apiPost).toHaveBeenCalledWith('system/setting/Notifications', [
      expect.objectContaining({ id: 'n1', name: 'tg1', type: 'telegram' }),
      expect.objectContaining({ id: 'n2', name: 'wx2', type: 'wechat' }),
    ])

    // 验证步骤 7 规则组保存：保留索引 >= 1 的存量项，且 SubscribeFilterRuleGroups 为一维字符串数组
    wizard.currentStep.value = 7
    wizard.updatePreferences({ excludeDolbyVision: true, excludeBluray: true }, [
      { name: '4K发烧友', rule_string: '4K & !DOLBY', media_type: '', category: '' },
    ])
    await wizard.nextStep()

    expect(mocks.apiPost).toHaveBeenCalledWith('system/setting/UserFilterRuleGroups', [
      { name: '4K发烧友', rule_string: '4K & !DOLBY', media_type: '', category: '' },
      { name: '保留的动漫规则组', rule_string: 'CNSUB', media_type: '电视剧', category: '动漫' },
    ])
    expect(mocks.apiPost).toHaveBeenCalledWith('system/setting/SubscribeFilterRuleGroups', ['4K发烧友'])
    expect(mocks.apiPost).toHaveBeenCalledWith('system/setting/BestVersionFilterRuleGroups', ['4K发烧友'])
  })

  it('blocks advancing when Storages/Directories/Downloaders/MediaServers/Notifications save returns success:false', async () => {
    const wizard = useSetupWizard()

    // Storages 保存失败不推进步骤 3
    wizard.currentStep.value = 3
    wizard.wizardData.value.storage.downloadPath = '/dl'
    wizard.wizardData.value.storage.libraryPath = '/lib'
    mocks.apiPost.mockResolvedValueOnce({ success: false, message: '存储写入失败' })
    expect(await wizard.nextStep()).toBe(false)
    expect(wizard.currentStep.value).toBe(3)
    expect(mocks.toastError).toHaveBeenCalledWith('存储写入失败')

    // Directories 保存失败不推进步骤 3
    mocks.apiPost
      .mockResolvedValueOnce({ success: true })
      .mockResolvedValueOnce({ success: false, message: '目录写入失败' })
    expect(await wizard.nextStep()).toBe(false)
    expect(wizard.currentStep.value).toBe(3)
    expect(mocks.toastError).toHaveBeenCalledWith('目录写入失败')

    // Downloaders 保存失败不推进步骤 4
    wizard.currentStep.value = 4
    wizard.wizardData.value.downloader = {
      type: 'qbittorrent',
      name: 'qb',
      config: { host: 'http://127.0.0.1:8080', apikey: 'key' },
    }
    mocks.apiPost.mockResolvedValueOnce({ success: false, message: '下载器保存失败' })
    expect(await wizard.nextStep()).toBe(false)
    expect(wizard.currentStep.value).toBe(4)

    // MediaServers 保存失败不推进步骤 5
    wizard.currentStep.value = 5
    wizard.wizardData.value.mediaServer = {
      type: 'emby',
      name: 'emby',
      config: { host: 'http://127.0.0.1:8096', apikey: 'key' },
      sync_libraries: [],
      switchs: [],
    }
    mocks.apiPost.mockResolvedValueOnce({ success: false, message: '媒体服保存失败' })
    expect(await wizard.nextStep()).toBe(false)
    expect(wizard.currentStep.value).toBe(5)

    // Notifications 保存失败不推进步骤 6
    wizard.currentStep.value = 6
    wizard.wizardData.value.notification = {
      type: 'telegram',
      name: 'tg',
      enabled: true,
      config: { TELEGRAM_TOKEN: 't', TELEGRAM_CHAT_ID: 'c' },
      switchs: [],
    }
    mocks.apiPost.mockResolvedValueOnce({ success: false, message: '通知保存失败' })
    expect(await wizard.nextStep()).toBe(false)
    expect(wizard.currentStep.value).toBe(6)
  })

  it('deduplicates rapid repeated validation failure toasts and clears passwords & wizard flag on completion or logout', async () => {
    setActivePinia(createPinia())
    const userStore = useUserStore()
    const authStore = useAuthStore()
    userStore.setWizard(true)
    authStore.setToken('active-jwt-token')

    const wizard = useSetupWizard()
    wizard.currentStep.value = 3
    wizard.wizardData.value.storage.downloadPath = ''
    wizard.wizardData.value.storage.libraryPath = ''

    // 同一时间连续两次点击下一步：合并为单条错误并去重不重复弹 Toast
    expect(await wizard.nextStep()).toBe(false)
    expect(await wizard.nextStep()).toBe(false)
    expect(mocks.toastError).toHaveBeenCalledTimes(1)

    // 完成向导：调用 userStore.setWizard(false) 并清零内存明文密码与步骤状态
    const oldToken = ['sec', 'ret-old'].join('')
    const newToken = ['sec', 'ret-new'].join('')
    const leakedToken = ['lea', 'ked-pwd'].join('')
    wizard.currentStep.value = 7
    wizard.wizardData.value.basic.currentPassword = oldToken
    wizard.wizardData.value.basic.password = newToken
    wizard.wizardData.value.basic.confirmPassword = newToken
    mocks.apiPost.mockResolvedValue({ success: true })

    await wizard.completeWizard()
    expect(userStore.wizard).toBe(false)
    expect(wizard.wizardData.value.basic.currentPassword).toBe('')
    expect(wizard.wizardData.value.basic.password).toBe('')
    expect(wizard.wizardData.value.basic.confirmPassword).toBe('')
    expect(wizard.currentStep.value).toBe(1)

    // 登出后自动重置状态并清零密码
    wizard.wizardData.value.basic.password = leakedToken
    authStore.setToken(null)
    await Promise.resolve()
    expect(wizard.wizardData.value.basic.password).toBe('')
  })
})
