<script lang="ts" setup>
import { useToast } from 'vue-toastification'
import api, { getApiErrorMessage } from '@/api'
import type { ApiResponse, Site, SiteStatistic } from '@/api/types'
import { useI18n } from '@/composables/useChineseText'
import { useSilentSettingRefresh } from '@/composables/useSilentSettingRefresh'

// 国际化
const { t } = useI18n()

const props = defineProps({
  active: {
    type: Boolean,
    default: true,
  },
})

const emit = defineEmits<{
  'sites-changed': []
  'stats-changed': []
}>()

// 提示框
const $toast = useToast()

// 站点重置
const isConfirmResetSites = ref(false)

// 站点重置按钮文本
const resetSitesText = ref(t('setting.site.resetSites'))

// 站点重置按钮可用状态
const resetSitesDisabled = ref(false)

// 各卡片独立的保存加载锁
const savingCookieCloud = ref(false)
const savingSiteOptions = ref(false)
const savingSentinel = ref(false)
const loadingCircuitStatus = ref(false)
const resettingCircuitDomain = ref<string | null>(null)
const resettingAllCircuits = ref(false)

interface CircuitSiteItem {
  domain: string
  name: string
  circuit_open: boolean
  circuit_until: string | null
  consecutive_fails: number
  last_error: string | null
}

// 当前存在熔断或连续异常的站点列表
const abnormalCircuitSites = ref<CircuitSiteItem[]>([])

const isPasswordVisible = ref(false)
const isCookieCloudKeyVisible = ref(false)
const isCookieCloudAuthHeaderVisible = ref(false)

const optionalHttpUrlRules = [
  (v: unknown) => {
    const text = String(v ?? '').trim()
    return !text || /^https?:\/\//i.test(text) || '请输入以 http:// 或 https:// 开头的有效地址'
  },
]

const circuitThresholdRules = [
  (v: unknown) => {
    const num = Number(v)
    return (Number.isInteger(num) && num >= 1 && num <= 20) || '阈值必须为 1 到 20 之间的整数'
  },
]

const circuitCooldownRules = [
  (v: unknown) => {
    const num = Number(v)
    return (Number.isInteger(num) && num >= 1 && num <= 1440) || '冷却时间必须为 1 到 1440 分钟之间的整数'
  },
]

const savedSiteSnapshot = ref('')

function computeSiteSnapshot() {
  return JSON.stringify(siteSetting.value)
}

function markSiteClean() {
  savedSiteSnapshot.value = computeSiteSnapshot()
}

const isSiteSettingDirty = computed(
  () => Boolean(savedSiteSnapshot.value) && computeSiteSnapshot() !== savedSiteSnapshot.value,
)

interface SiteSettingState {
  CookieCloud: {
    COOKIECLOUD_HOST: string
    COOKIECLOUD_KEY: string
    COOKIECLOUD_PASSWORD: string
    COOKIECLOUD_AUTH_HEADER: string
    COOKIECLOUD_INTERVAL: number
    COOKIECLOUD_ENABLE_LOCAL: boolean
    COOKIECLOUD_BLACKLIST: string
  }
  Site: {
    SITEDATA_REFRESH_INTERVAL: number
    SITE_MESSAGE: boolean
    BROWSER_EMULATION: string
    OCR_HOST: string
    FLARESOLVERR_URL: string
  }
  Sentinel: {
    SITE_CIRCUIT_BREAKER_ENABLED: boolean
    SITE_SENTINEL_ALERT: boolean
    SITE_CIRCUIT_BREAKER_THRESHOLD: number
    SITE_CIRCUIT_BREAKER_COOLDOWN: number
  }
}

// 站点设置默认值
const siteSetting = ref<SiteSettingState>({
  CookieCloud: {
    COOKIECLOUD_HOST: '',
    COOKIECLOUD_KEY: '',
    COOKIECLOUD_PASSWORD: '',
    COOKIECLOUD_AUTH_HEADER: '',
    COOKIECLOUD_INTERVAL: 0,
    COOKIECLOUD_ENABLE_LOCAL: false,
    COOKIECLOUD_BLACKLIST: '',
  },
  Site: {
    SITEDATA_REFRESH_INTERVAL: 0,
    SITE_MESSAGE: false,
    BROWSER_EMULATION: 'cloakbrowser',
    OCR_HOST: '',
    FLARESOLVERR_URL: '',
  },
  Sentinel: {
    SITE_CIRCUIT_BREAKER_ENABLED: true,
    SITE_SENTINEL_ALERT: true,
    SITE_CIRCUIT_BREAKER_THRESHOLD: 3,
    SITE_CIRCUIT_BREAKER_COOLDOWN: 30,
  },
})

// 同步间隔下拉框
const CookieCloudIntervalItems = [
  { title: t('setting.site.syncInterval.hourly'), value: 60 },
  { title: t('setting.site.syncInterval.every6Hours'), value: 360 },
  { title: t('setting.site.syncInterval.every12Hours'), value: 720 },
  { title: t('setting.site.syncInterval.daily'), value: 1440 },
  { title: t('setting.site.syncInterval.weekly'), value: 10080 },
  { title: t('setting.site.syncInterval.monthly'), value: 43200 },
  { title: t('setting.site.syncInterval.never'), value: 0 },
]

// 站点数据刷新间隔
const SiteDataRefreshIntervalItems = [
  { title: t('setting.site.syncInterval.hourly'), value: 1 },
  { title: t('setting.site.syncInterval.every6Hours'), value: 6 },
  { title: t('setting.site.syncInterval.every12Hours'), value: 12 },
  { title: t('setting.site.syncInterval.daily'), value: 24 },
  { title: t('setting.site.syncInterval.weekly'), value: 168 },
  { title: t('setting.site.syncInterval.never'), value: 0 },
]

// 站点访问仿真方式
const BrowserEmulationItems = [
  { title: 'CloakBrowser', value: 'cloakbrowser' },
  { title: 'FlareSolverr', value: 'flaresolverr' },
]

// 重置站点
async function resetSites() {
  if (resetSitesDisabled.value) return
  try {
    resetSitesDisabled.value = true
    resetSitesText.value = t('setting.site.resettingSites')

    const result: ApiResponse = await api.get('site/reset')
    if (result.success) {
      $toast.success(t('setting.site.resetSuccess'))
      emit('sites-changed')
    } else $toast.error(result.message || t('setting.site.resetFailed'))
  } catch (error) {
    console.log(error)
    $toast.error(getApiErrorMessage(error) || t('setting.site.resetFailed'))
  } finally {
    resetSitesDisabled.value = false
    resetSitesText.value = t('setting.site.resetSites')
  }
}

// 加载站点设置
async function loadSiteSettings() {
  try {
    const result: ApiResponse<Record<string, unknown>> = await api.get('system/env')
    if (result.success && result.data) {
      const envData = result.data
      // 将API返回的值赋值给SystemSettings
      for (const sectionKey of Object.keys(siteSetting.value) as Array<keyof SiteSettingState>) {
        const section = siteSetting.value[sectionKey] as Record<string, unknown>
        Object.keys(section).forEach((key: string) => {
          if (Object.prototype.hasOwnProperty.call(envData, key)) {
            section[key] = envData[key]
          }
        })
      }
      markSiteClean()
    }
  } catch (error) {
    console.log(error)
  }
}

// 加载当前熔断与异常站点状态
async function loadCircuitStatuses() {
  loadingCircuitStatus.value = true
  try {
    const [statsResult, sitesResult] = await Promise.all([
      api.get<SiteStatistic[], SiteStatistic[]>('site/statistic'),
      api.get<Site[], Site[]>('site/'),
    ])
    const statsList = Array.isArray(statsResult) ? statsResult : []
    const sitesList = Array.isArray(sitesResult) ? sitesResult : []
    const siteNameMap = new Map<string, string>()
    for (const site of sitesList) {
      if (site?.domain) {
        siteNameMap.set(String(site.domain).toLowerCase(), site.name || site.domain)
      }
    }

    const items: CircuitSiteItem[] = []
    for (const stat of statsList) {
      const domain = String(stat?.domain || '').trim()
      if (!domain) continue
      const fails = Number(stat?.consecutive_fails || 0)
      const isOpen = Boolean(stat?.circuit_open)
      if (!isOpen && fails <= 0) continue
      items.push({
        domain,
        name: siteNameMap.get(domain.toLowerCase()) || domain,
        circuit_open: isOpen,
        circuit_until: stat?.circuit_until || null,
        consecutive_fails: fails,
        last_error: stat?.last_error || null,
      })
    }
    items.sort((a, b) => {
      if (a.circuit_open !== b.circuit_open) return a.circuit_open ? -1 : 1
      return b.consecutive_fails - a.consecutive_fails
    })
    abnormalCircuitSites.value = items
  } catch (error) {
    console.log(error)
  } finally {
    loadingCircuitStatus.value = false
  }
}

// 手动解除单个或全部站点熔断状态
async function resetCircuit(domain?: string) {
  if (domain) {
    if (resettingCircuitDomain.value) return
    resettingCircuitDomain.value = domain
  } else {
    if (resettingAllCircuits.value) return
    resettingAllCircuits.value = true
  }
  try {
    const result: ApiResponse = await api.post('site/circuit/reset', null, domain ? { params: { domain } } : undefined)
    if (result?.success) {
      $toast.success(result.message || t('setting.site.circuitResetSuccess'))
      await loadCircuitStatuses()
      emit('stats-changed')
    } else {
      $toast.error(result?.message || t('setting.site.circuitResetFailed'))
    }
  } catch (error) {
    console.log(error)
    $toast.error(getApiErrorMessage(error) || t('setting.site.circuitResetFailed'))
  } finally {
    if (domain) resettingCircuitDomain.value = null
    else resettingAllCircuits.value = false
  }
}

// 调用API保存设置
async function saveSiteSetting(value: Record<string, unknown>, section: 'cookieCloud' | 'site' | 'sentinel' = 'site') {
  const lockRef =
    section === 'cookieCloud' ? savingCookieCloud : section === 'sentinel' ? savingSentinel : savingSiteOptions
  if (lockRef.value) return
  lockRef.value = true
  try {
    let payload: Record<string, unknown> = value
    if (section === 'sentinel') {
      const threshold = Math.min(20, Math.max(1, Math.trunc(Number(value.SITE_CIRCUIT_BREAKER_THRESHOLD)) || 3))
      const cooldown = Math.min(1440, Math.max(1, Math.trunc(Number(value.SITE_CIRCUIT_BREAKER_COOLDOWN)) || 30))
      siteSetting.value.Sentinel.SITE_CIRCUIT_BREAKER_THRESHOLD = threshold
      siteSetting.value.Sentinel.SITE_CIRCUIT_BREAKER_COOLDOWN = cooldown
      payload = {
        ...value,
        SITE_CIRCUIT_BREAKER_THRESHOLD: threshold,
        SITE_CIRCUIT_BREAKER_COOLDOWN: cooldown,
      }
    }
    const result: ApiResponse = await api.post('system/env', payload)
    if (result?.success) {
      markSiteClean()
      $toast.success(t('setting.site.saveSuccess'))
      if (section === 'sentinel') {
        await loadCircuitStatuses()
      }
    } else {
      $toast.error(result?.message || t('setting.site.saveFailed'))
    }
  } catch (error) {
    console.log(error)
    $toast.error(t('setting.system.saveFailed', { message: getApiErrorMessage(error) || t('setting.site.saveFailed') }))
  } finally {
    lockRef.value = false
  }
}

// 加载数据
onMounted(() => {
  loadSiteSettings()
  loadCircuitStatuses()
})

useSilentSettingRefresh(
  async () => {
    if (savingCookieCloud.value || savingSiteOptions.value || savingSentinel.value || resetSitesDisabled.value) return
    await Promise.all([loadSiteSettings(), loadCircuitStatuses()])
  },
  {
    active: computed(() => props.active),
    isDirty: isSiteSettingDirty,
  },
)
</script>

<template>
  <div class="mp-setting-stack">
    <VCard id="sec-site-sync" class="mp-setting-card">
      <VCardItem>
        <template #prepend>
          <div class="mp-setting-card__icon mp-setting-card__icon--primary">
            <VIcon icon="mdi-cloud-sync-outline" size="18" />
          </div>
        </template>
        <VCardTitle>{{ t('setting.site.siteSync') }}</VCardTitle>
        <VCardSubtitle>{{ t('setting.site.siteSyncDesc') }}</VCardSubtitle>
        <template #append>
          <VBtn
            type="button"
            size="small"
            color="primary"
            variant="tonal"
            rounded="lg"
            prepend-icon="mdi-content-save-outline"
            :loading="savingCookieCloud"
            :disabled="savingCookieCloud"
            class="px-4 text-no-wrap"
            @click="saveSiteSetting(siteSetting.CookieCloud, 'cookieCloud')"
          >
            {{ t('common.save') }}
          </VBtn>
        </template>
      </VCardItem>
      <VCardText>
        <VForm @submit.prevent="saveSiteSetting(siteSetting.CookieCloud, 'cookieCloud')">
          <VRow>
            <VCol cols="12" md="6">
              <div class="mp-switch-card" :title="t('setting.site.enableLocalCookieCloudHint')">
                <VSwitch
                  v-model="siteSetting.CookieCloud.COOKIECLOUD_ENABLE_LOCAL"
                  :label="t('setting.site.enableLocalCookieCloud')"
                  :hint="t('setting.site.enableLocalCookieCloudHint')"
                  color="primary"
                  density="compact"
                  inset
                />
              </div>
            </VCol>
          </VRow>
          <VRow>
            <VCol cols="12" md="6">
              <VTextField
                v-model="siteSetting.CookieCloud.COOKIECLOUD_HOST"
                :label="t('setting.site.serviceAddress')"
                :placeholder="t('setting.site.serviceAddressPlaceholder')"
                :disabled="siteSetting.CookieCloud.COOKIECLOUD_ENABLE_LOCAL"
                :rules="optionalHttpUrlRules"
                :hint="t('setting.site.serviceAddressHint')"
                prepend-inner-icon="mdi-server"
              />
            </VCol>
            <VCol cols="12" md="6">
              <VTextField
                v-model="siteSetting.CookieCloud.COOKIECLOUD_KEY"
                :type="isCookieCloudKeyVisible ? 'text' : 'password'"
                :append-inner-icon="isCookieCloudKeyVisible ? 'mdi-eye-off-outline' : 'mdi-eye-outline'"
                @click:append-inner="isCookieCloudKeyVisible = !isCookieCloudKeyVisible"
                :label="t('setting.site.userKey')"
                :hint="t('setting.site.userKeyHint')"
                prepend-inner-icon="mdi-key"
              />
            </VCol>
            <VCol cols="12" md="6">
              <VTextField
                v-model="siteSetting.CookieCloud.COOKIECLOUD_PASSWORD"
                :type="isPasswordVisible ? 'text' : 'password'"
                :append-inner-icon="isPasswordVisible ? 'mdi-eye-off-outline' : 'mdi-eye-outline'"
                @click:append-inner="isPasswordVisible = !isPasswordVisible"
                :label="t('setting.site.e2ePassword')"
                :hint="t('setting.site.e2ePasswordHint')"
                prepend-inner-icon="mdi-lock"
              />
            </VCol>
            <VCol cols="12" md="6">
              <VTextField
                v-model="siteSetting.CookieCloud.COOKIECLOUD_AUTH_HEADER"
                :type="isCookieCloudAuthHeaderVisible ? 'text' : 'password'"
                :append-inner-icon="isCookieCloudAuthHeaderVisible ? 'mdi-eye-off-outline' : 'mdi-eye-outline'"
                @click:append-inner="isCookieCloudAuthHeaderVisible = !isCookieCloudAuthHeaderVisible"
                :label="t('setting.site.cookieCloudAuthHeader')"
                :hint="t('setting.site.cookieCloudAuthHeaderHint')"
                prepend-inner-icon="mdi-shield-key"
              />
            </VCol>
            <VCol cols="12" md="6">
              <VSelect
                v-model="siteSetting.CookieCloud.COOKIECLOUD_INTERVAL"
                :label="t('setting.site.autoSyncInterval')"
                :items="CookieCloudIntervalItems"
                :hint="t('setting.site.autoSyncIntervalHint')"
                prepend-inner-icon="mdi-timer"
              />
            </VCol>
            <VCol cols="12" md="6">
              <VTextField
                v-model="siteSetting.CookieCloud.COOKIECLOUD_BLACKLIST"
                :label="t('setting.site.syncBlacklist')"
                :placeholder="t('setting.site.syncBlacklistPlaceholder')"
                :hint="t('setting.site.syncBlacklistHint')"
                prepend-inner-icon="mdi-block-helper"
              />
            </VCol>
          </VRow>
        </VForm>
      </VCardText>
    </VCard>

    <VCard id="sec-site-options" class="mp-setting-card">
      <VCardItem>
        <template #prepend>
          <div class="mp-setting-card__icon mp-setting-card__icon--info">
            <VIcon icon="mdi-earth" size="18" />
          </div>
        </template>
        <VCardTitle>{{ t('setting.site.siteOptions') }}</VCardTitle>
        <VCardSubtitle>{{ t('setting.site.siteOptionsDesc') }}</VCardSubtitle>
        <template #append>
          <VBtn
            type="button"
            size="small"
            color="primary"
            variant="tonal"
            rounded="lg"
            prepend-icon="mdi-content-save-outline"
            :loading="savingSiteOptions"
            :disabled="savingSiteOptions"
            class="px-4 text-no-wrap"
            @click="saveSiteSetting(siteSetting.Site, 'site')"
          >
            {{ t('common.save') }}
          </VBtn>
        </template>
      </VCardItem>
      <VCardText>
        <VForm @submit.prevent="saveSiteSetting(siteSetting.Site, 'site')">
          <VRow>
            <VCol cols="12" md="6">
              <VSelect
                v-model="siteSetting.Site.SITEDATA_REFRESH_INTERVAL"
                :label="t('setting.site.siteDataRefreshInterval')"
                :items="SiteDataRefreshIntervalItems"
                :hint="t('setting.site.siteDataRefreshIntervalHint')"
                prepend-inner-icon="mdi-refresh"
              />
            </VCol>

            <VCol cols="12" md="6">
              <VSelect
                v-model="siteSetting.Site.BROWSER_EMULATION"
                :items="BrowserEmulationItems"
                :label="t('setting.site.browserEmulation')"
                :hint="t('setting.site.browserEmulationHint')"
                prepend-inner-icon="mdi-web"
              />
            </VCol>
            <VCol cols="12" md="6">
              <VTextField
                v-model="siteSetting.Site.OCR_HOST"
                :label="t('setting.site.ocrHost')"
                placeholder="https://movie-pilot.org"
                :rules="optionalHttpUrlRules"
                :hint="t('setting.site.ocrHostHint')"
                prepend-inner-icon="mdi-text-recognition"
              />
            </VCol>
            <VCol v-if="siteSetting.Site.BROWSER_EMULATION == 'flaresolverr'" cols="12" md="6">
              <VTextField
                v-model="siteSetting.Site.FLARESOLVERR_URL"
                :label="t('setting.site.flaresolverrUrl')"
                :placeholder="'http://127.0.0.1:8191'"
                :rules="optionalHttpUrlRules"
                :hint="t('setting.site.flaresolverrUrlHint')"
                prepend-inner-icon="mdi-server"
              />
            </VCol>
          </VRow>
          <VRow>
            <VCol cols="12" md="6">
              <div class="mp-switch-card" :title="t('setting.site.readSiteMessageHint')">
                <VSwitch
                  v-model="siteSetting.Site.SITE_MESSAGE"
                  :label="t('setting.site.readSiteMessage')"
                  :hint="t('setting.site.readSiteMessageHint')"
                  color="primary"
                  density="compact"
                  inset
                />
              </div>
            </VCol>
          </VRow>
        </VForm>
      </VCardText>
    </VCard>

    <VCard id="sec-site-sentinel" class="mp-setting-card">
      <VCardItem>
        <template #prepend>
          <div class="mp-setting-card__icon mp-setting-card__icon--warning">
            <VIcon icon="mdi-shield-alert-outline" size="18" />
          </div>
        </template>
        <VCardTitle>{{ t('setting.site.sentinelTitle') }}</VCardTitle>
        <VCardSubtitle>{{ t('setting.site.sentinelDesc') }}</VCardSubtitle>
        <template #append>
          <VBtn
            type="button"
            size="small"
            color="primary"
            variant="tonal"
            rounded="lg"
            prepend-icon="mdi-content-save-outline"
            :loading="savingSentinel"
            :disabled="savingSentinel"
            class="px-4 text-no-wrap"
            @click="saveSiteSetting(siteSetting.Sentinel, 'sentinel')"
          >
            {{ t('common.save') }}
          </VBtn>
        </template>
      </VCardItem>
      <VCardText>
        <VForm @submit.prevent="saveSiteSetting(siteSetting.Sentinel, 'sentinel')">
          <VRow>
            <VCol cols="12" md="6">
              <div class="mp-switch-card" :title="t('setting.site.circuitBreakerEnabledHint')">
                <VSwitch
                  v-model="siteSetting.Sentinel.SITE_CIRCUIT_BREAKER_ENABLED"
                  :label="t('setting.site.circuitBreakerEnabled')"
                  :hint="t('setting.site.circuitBreakerEnabledHint')"
                  color="primary"
                  density="compact"
                  inset
                />
              </div>
            </VCol>
            <VCol cols="12" md="6">
              <div class="mp-switch-card" :title="t('setting.site.sentinelAlertHint')">
                <VSwitch
                  v-model="siteSetting.Sentinel.SITE_SENTINEL_ALERT"
                  :label="t('setting.site.sentinelAlert')"
                  :hint="t('setting.site.sentinelAlertHint')"
                  color="primary"
                  density="compact"
                  inset
                />
              </div>
            </VCol>
          </VRow>
          <VRow>
            <VCol cols="12" md="6">
              <VTextField
                v-model.number="siteSetting.Sentinel.SITE_CIRCUIT_BREAKER_THRESHOLD"
                type="number"
                min="1"
                max="20"
                step="1"
                :rules="circuitThresholdRules"
                :disabled="!siteSetting.Sentinel.SITE_CIRCUIT_BREAKER_ENABLED"
                :label="t('setting.site.circuitBreakerThreshold')"
                :hint="t('setting.site.circuitBreakerThresholdHint')"
                prepend-inner-icon="mdi-counter"
              />
            </VCol>
            <VCol cols="12" md="6">
              <VTextField
                v-model.number="siteSetting.Sentinel.SITE_CIRCUIT_BREAKER_COOLDOWN"
                type="number"
                min="1"
                max="1440"
                step="1"
                :rules="circuitCooldownRules"
                :disabled="!siteSetting.Sentinel.SITE_CIRCUIT_BREAKER_ENABLED"
                :label="t('setting.site.circuitBreakerCooldown')"
                :hint="t('setting.site.circuitBreakerCooldownHint')"
                prepend-inner-icon="mdi-timer-sand"
              />
            </VCol>
          </VRow>
        </VForm>

        <div class="sentinel-status-panel mp-well mt-4">
          <div class="sentinel-status-panel__header">
            <div class="sentinel-status-panel__title">
              <VIcon
                :icon="abnormalCircuitSites.length > 0 ? 'mdi-alert-circle-outline' : 'mdi-check-circle-outline'"
                :color="abnormalCircuitSites.length > 0 ? 'warning' : 'success'"
                size="18"
              />
              <span>{{ t('setting.site.circuitStatusTitle') }}</span>
              <VChip v-if="abnormalCircuitSites.length > 0" size="x-small" color="warning" variant="tonal">
                {{ abnormalCircuitSites.length }}
              </VChip>
            </div>
            <div class="sentinel-status-panel__actions">
              <VBtn
                size="x-small"
                variant="text"
                prepend-icon="mdi-refresh"
                :loading="loadingCircuitStatus"
                @click="loadCircuitStatuses"
              >
                {{ t('setting.site.circuitStatusRefresh') }}
              </VBtn>
              <VBtn
                v-if="abnormalCircuitSites.length > 0"
                size="x-small"
                color="warning"
                variant="tonal"
                rounded="lg"
                prepend-icon="mdi-lock-open-variant-outline"
                :loading="resettingAllCircuits"
                :disabled="resettingAllCircuits"
                @click="resetCircuit()"
              >
                {{ t('setting.site.circuitResetAll') }}
              </VBtn>
            </div>
          </div>

          <div v-if="abnormalCircuitSites.length === 0" class="sentinel-status-panel__empty">
            {{ t('setting.site.circuitStatusHealthy') }}
          </div>
          <div v-else class="sentinel-status-list">
            <div v-for="item in abnormalCircuitSites" :key="item.domain" class="sentinel-status-item">
              <div class="sentinel-status-item__info">
                <div class="sentinel-status-item__head">
                  <span class="font-weight-medium">{{ item.name }}</span>
                  <span class="text-caption text-medium-emphasis">{{ item.domain }}</span>
                  <VChip size="x-small" :color="item.circuit_open ? 'error' : 'warning'" variant="tonal">
                    {{
                      item.circuit_open
                        ? t('site.circuitOpen')
                        : t('setting.site.circuitFailsCount', { count: item.consecutive_fails })
                    }}
                  </VChip>
                </div>
                <div
                  v-if="item.circuit_until || item.last_error"
                  class="sentinel-status-item__meta text-caption text-medium-emphasis"
                >
                  <span v-if="item.circuit_until">{{ t('site.circuitUntil', { time: item.circuit_until }) }}</span>
                  <span v-if="item.last_error">{{ t('site.circuitLastError', { reason: item.last_error }) }}</span>
                </div>
              </div>
              <VBtn
                size="x-small"
                color="primary"
                variant="tonal"
                rounded="lg"
                :loading="resettingCircuitDomain === item.domain"
                :disabled="resettingAllCircuits || resettingCircuitDomain === item.domain"
                @click="resetCircuit(item.domain)"
              >
                {{ t('setting.site.circuitResetOne') }}
              </VBtn>
            </div>
          </div>
        </div>
      </VCardText>
    </VCard>

    <VCard id="sec-site-danger" class="mp-setting-card mp-setting-card--danger">
      <VCardItem>
        <template #prepend>
          <div class="mp-setting-card__icon mp-setting-card__icon--error">
            <VIcon icon="mdi-alert-octagon-outline" size="18" />
          </div>
        </template>
        <VCardTitle>{{ t('setting.site.siteReset') }}</VCardTitle>
        <VCardSubtitle>{{ t('setting.site.siteResetDesc') }}</VCardSubtitle>
      </VCardItem>
      <VCardText>
        <div class="site-reset-box mp-well">
          <div class="site-reset-box__control">
            <VCheckbox
              v-model="isConfirmResetSites"
              :mobile-layout="false"
              :label="t('setting.site.confirmReset')"
              :hint="t('setting.site.confirmResetHint')"
              density="compact"
              persistent-hint
            />
          </div>

          <VBtn
            :loading="resetSitesDisabled"
            :disabled="!isConfirmResetSites || resetSitesDisabled"
            size="small"
            color="error"
            variant="tonal"
            rounded="lg"
            prepend-icon="mdi-restore-alert"
            class="site-reset-box__btn px-4 flex-shrink-0"
            @click="resetSites"
          >
            {{ resetSitesText }}
          </VBtn>
        </div>
      </VCardText>
    </VCard>
  </div>
</template>

<style scoped>
.site-reset-box {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 11px 14px;
  gap: 13px;
}

.site-reset-box__control {
  flex: 1 1 auto;
  min-inline-size: 0;
}

.sentinel-status-panel {
  padding: 12px 14px;
}

.sentinel-status-panel__header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.sentinel-status-panel__title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.875rem;
  font-weight: 600;
}

.sentinel-status-panel__actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.sentinel-status-panel__empty {
  margin-top: 8px;
  color: rgba(var(--v-theme-on-surface), 0.65);
  font-size: 0.8125rem;
}

.sentinel-status-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 10px;
}

.sentinel-status-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 10px;
  border: none;
  border-radius: 8px;
  background: var(--mp-tile-bg);
}

.sentinel-status-item__info {
  flex: 1 1 auto;
  min-inline-size: 0;
}

.sentinel-status-item__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.sentinel-status-item__meta {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 14px;
  margin-top: 3px;
}

@media (width <= 600px) {
  .site-reset-box {
    flex-direction: column;
    align-items: stretch;
    gap: 12px;
    padding: 12px;
  }

  .site-reset-box__control {
    inline-size: 100%;
  }

  .site-reset-box__btn {
    inline-size: 100%;
  }

  .sentinel-status-item {
    align-items: flex-start;
    gap: 10px;
    padding: 10px 12px;
  }
}
</style>
