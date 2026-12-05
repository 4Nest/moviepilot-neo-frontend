<script lang="ts" setup>
import type { AxiosError } from 'axios'
import { useToast } from 'vue-toastification'
import type { DownloaderConf, Site } from '@/api/types'
import { doneNProgress, startNProgress } from '@/api/nprogress'
import { numberValidator, requiredValidator } from '@/@validators'
import api, { getApiErrorMessage } from '@/api'
import { isSafeHttpUrl } from '@/utils/safeUrl'
import { useDisplay } from 'vuetify'
import { useI18n } from '@/composables/useChineseText'

// 国际化
const { t } = useI18n()

// 显示器宽度
const display = useDisplay()

// 输入参数
const props = defineProps({
  siteid: Number,
  oper: String,
})

// 注册事件
const emit = defineEmits(['save', 'remove', 'close'])

// 站点编辑表单数据
const siteForm = ref<Site>({
  id: props.siteid ?? 0,
  url: '',
  rss: '',
  cookie: '',
  ua: '',
  pri: 0,
  is_active: true,
  limit_interval: 0,
  limit_seconds: 0,
  name: '',
  domain: '',
  downloader: '',
})

// 提示框
const $toast = useToast()

// 维护类型
const siteType = ref('cookie')

// 是否限流
const isLimit = ref(false)
// 是否开启单站点健康预警通知
const sentinelAlert = ref(true)
// 加入 CookieCloud 同步域名黑名单状态
const addingToCookieCloudBlacklist = ref(false)
// 表单引用与加载/保存状态守卫
const siteFormRef = ref()
const saving = ref(false)
const loadingSiteInfo = ref(false)
const siteLoaded = ref(props.oper === 'add')
const loadErrorMessage = ref('')
const optionalNumberValidator = (val: unknown) =>
  val === undefined || val === null || val === '' || numberValidator(val)
const priorityRequiredValidator = (val: unknown) => val !== undefined && val !== null && val !== ''
const httpUrlValidator = (val: unknown) => isSafeHttpUrl(val) || '请输入有效的 http:// 或 https:// 站点地址'
const optionalHttpUrlValidator = (val: unknown) => {
  if (val === undefined || val === null || (typeof val === 'string' && !val.trim())) return true
  return isSafeHttpUrl(val) || '请输入有效的 http:// 或 https:// 地址'
}

// 状态下拉项
const statusItems = [
  { title: t('site.status.enabled'), value: true },
  { title: t('site.status.disabled'), value: false },
]

// 生成1到50的优先级下拉框选项
const priorityItems = ref(
  Array.from({ length: 100 }, (_, i) => i + 1).map(item => ({
    title: item,
    value: item,
  })),
)

// 下载器选项
const downloaderOptions = ref<{ title: string; value: string }[]>([])

async function loadDownloaderSetting() {
  try {
    const downloaders: DownloaderConf[] = await api.get('download/clients')
    downloaderOptions.value = [
      { title: t('common.default'), value: '' },
      ...downloaders.map((item: { name: any }) => ({
        title: item.name,
        value: item.name,
      })),
    ]
  } catch (error) {
    console.error(t('site.errors.loadDownloader'), error)
  }
}

// 解析站点扩展配置字典；普通字符串、数组或空值返回 null，避免误覆盖原有备注。
function parseSiteNoteObject(rawNote: Site['note']): Record<string, unknown> | null {
  if (rawNote && typeof rawNote === 'object' && !Array.isArray(rawNote)) {
    return { ...rawNote }
  }
  if (typeof rawNote === 'string' && rawNote.trim()) {
    try {
      const parsed = JSON.parse(rawNote)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return { ...parsed }
      }
    } catch {
      return null
    }
  }
  return null
}

// 将单站点健康预警通知开关安全写回 note 扩展配置
function syncSentinelAlertToNote() {
  const noteObj = parseSiteNoteObject(siteForm.value.note)
  if (!sentinelAlert.value) {
    siteForm.value.note = { ...(noteObj ?? {}), sentinel_alert: false }
  } else if (noteObj !== null && 'sentinel_alert' in noteObj) {
    delete noteObj.sentinel_alert
    siteForm.value.note = noteObj
  }
}

// 查询站点信息（失败时阻断保存，避免以空白默认值覆盖原站点数据）
async function fetchSiteInfo() {
  loadingSiteInfo.value = true
  siteLoaded.value = false
  loadErrorMessage.value = ''
  try {
    const result = (await api.get(`site/${props.siteid}`)) as Site
    if (!result || typeof result !== 'object' || Array.isArray(result)) {
      throw new Error('站点信息响应格式无效')
    }
    siteForm.value = result
    siteForm.value.proxy = siteForm.value.proxy === 1
    siteForm.value.render = siteForm.value.render === 1
    const noteObj = parseSiteNoteObject(siteForm.value.note)
    sentinelAlert.value = noteObj?.sentinel_alert !== false
    isLimit.value = Boolean(siteForm.value.limit_interval || siteForm.value.limit_count || siteForm.value.limit_seconds)
    siteType.value = siteForm.value.apikey || siteForm.value.token ? 'api' : 'cookie'
    siteLoaded.value = true
  } catch (error) {
    console.error(error)
    loadErrorMessage.value = getApiErrorMessage(error) || '加载站点信息失败，请重试'
    $toast.error(loadErrorMessage.value)
  } finally {
    loadingSiteInfo.value = false
  }
}

// 调用API 新增站点
async function addSite() {
  if (saving.value) return
  saving.value = true
  let progressStarted = false
  try {
    const { valid } = (await siteFormRef.value?.validate()) || { valid: true }
    if (!valid || !isSafeHttpUrl(siteForm.value?.url)) return
    startNProgress()
    progressStarted = true
    syncSentinelAlertToNote()
    const result: { [key: string]: string } = await api.post('site/', siteForm.value)
    if (result.success) {
      $toast.success(t('site.messages.addSuccess'))
      emit('save')
    } else {
      $toast.error(`${t('site.messages.addFailed')}：${result.message}`)
    }
  } catch (error) {
    $toast.error(`${t('site.messages.addFailed')}！`)
    console.error(error)
  } finally {
    saving.value = false
    if (progressStarted) doneNProgress()
  }
}

// 调用API更新站点信息
async function updateSiteInfo() {
  if (saving.value || loadingSiteInfo.value) return
  if (!siteLoaded.value || loadErrorMessage.value) {
    $toast.error(loadErrorMessage.value || '站点信息未加载完成，请稍后重试')
    return
  }
  saving.value = true
  let progressStarted = false
  try {
    const { valid } = (await siteFormRef.value?.validate()) || { valid: true }
    if (!valid || !isSafeHttpUrl(siteForm.value?.url)) return
    startNProgress()
    progressStarted = true
    if (isLimit.value) {
      siteForm.value.limit_interval = siteForm.value.limit_interval || 0
      siteForm.value.limit_count = siteForm.value.limit_count || 0
      siteForm.value.limit_seconds = siteForm.value.limit_seconds || 0
    } else {
      siteForm.value.limit_interval = 0
      siteForm.value.limit_count = 0
      siteForm.value.limit_seconds = 0
    }
    syncSentinelAlertToNote()
    const result: { [key: string]: any } = await api.put('site/', siteForm.value)
    if (result.success) {
      $toast.success(`${siteForm.value?.name} ${t('site.messages.updateSuccess')}`)
      emit('save')
    } else {
      $toast.error(`${siteForm.value?.name} ${t('site.messages.updateFailed')}：${result.message}`)
    }
  } catch (error) {
    $toast.error(`${siteForm.value?.name} ${t('site.messages.updateFailed')}！`)
    console.error(error)
  } finally {
    saving.value = false
    if (progressStarted) doneNProgress()
  }
}

// 将当前已保存站点加入 CookieCloud 同步域名黑名单
async function addToCookieCloudBlacklist() {
  if (!siteForm.value.id) return

  addingToCookieCloudBlacklist.value = true
  try {
    const result: { message?: string; success: boolean } = await api.post(
      `site/${siteForm.value.id}/cookiecloud-blacklist`,
    )
    if (result.success) {
      $toast.success(result.message || t('site.messages.blacklistSuccess'))
    } else {
      $toast.error(result.message || t('site.messages.blacklistFailed'))
    }
  } catch (error) {
    console.error(error)
    const apiError = error as AxiosError<{ detail?: unknown; message?: unknown }>
    const message = apiError.response?.data?.message || apiError.response?.data?.detail
    $toast.error(typeof message === 'string' ? message : t('site.messages.blacklistFailed'))
  } finally {
    addingToCookieCloudBlacklist.value = false
  }
}

onMounted(async () => {
  if (props.oper !== 'add') {
    await fetchSiteInfo()
  }
  await loadDownloaderSetting()
})
</script>

<template>
  <VDialog
    scrollable
    :persistent="saving"
    :close-on-back="false"
    eager
    max-width="46rem"
    :fullscreen="!display.mdAndUp.value"
  >
    <VCard class="mp-dialog-card">
      <VCardItem class="mp-dialog-header">
        <template #prepend>
          <VIcon :icon="oper == 'add' ? 'mdi-web-plus' : 'mdi-web'" size="20" class="me-2 text-primary" />
        </template>
        <VCardTitle>{{ `${props.oper === 'add' ? t('site.actions.add') : t('site.actions.edit')}` }}</VCardTitle>
        <VCardSubtitle v-if="siteForm.name">{{ siteForm.name }}</VCardSubtitle>
      </VCardItem>
      <VDialogCloseBtn :disabled="saving" @click="emit('close')" />
      <VDivider />
      <VCardText class="mp-dialog-body">
        <div
          v-if="loadErrorMessage"
          role="alert"
          class="mp-inline-note mp-inline-note--error mb-4 d-flex align-center justify-space-between ga-3"
          data-testid="site-edit-load-error"
        >
          <div class="d-flex align-center ga-2">
            <VIcon icon="mdi-alert-circle-outline" size="18" />
            <span>{{ loadErrorMessage }}</span>
          </div>
          <VBtn size="x-small" variant="tonal" color="error" :loading="loadingSiteInfo" @click="fetchSiteInfo">
            {{ t('common.retry') }}
          </VBtn>
        </div>
        <VForm ref="siteFormRef" @submit.prevent="() => {}" class="mp-form-sections">
          <!-- 基础站点连接与调度 -->
          <section class="mp-form-section">
            <VRow class="mp-form-grid">
              <VCol cols="12">
                <VTextField
                  v-model="siteForm.url"
                  :label="t('site.fields.url')"
                  :rules="[requiredValidator, httpUrlValidator]"
                  :hint="t('site.hints.url')"
                  prepend-inner-icon="mdi-web"
                />
              </VCol>
              <VCol cols="12">
                <VTextField
                  v-model="siteForm.rss"
                  :label="t('site.fields.rss')"
                  :rules="[optionalHttpUrlValidator]"
                  :hint="t('site.hints.rss')"
                  prepend-inner-icon="mdi-rss"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VAutocomplete
                  v-model="siteForm.pri"
                  :label="t('site.fields.priority')"
                  :items="priorityItems"
                  :rules="[priorityRequiredValidator]"
                  :hint="t('site.hints.priority')"
                  prepend-inner-icon="mdi-priority-high"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VSelect
                  v-model="siteForm.is_active"
                  :items="statusItems"
                  :label="t('site.fields.status')"
                  :hint="t('site.hints.status')"
                  prepend-inner-icon="mdi-toggle-switch"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VTextField
                  v-model="siteForm.timeout"
                  :label="t('site.fields.timeout')"
                  :hint="t('site.hints.timeout')"
                  prepend-inner-icon="mdi-timer"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VAutocomplete
                  v-model="siteForm.downloader"
                  :label="t('site.fields.downloader')"
                  :items="downloaderOptions"
                  :hint="t('site.hints.downloader')"
                  prepend-inner-icon="mdi-download"
                />
              </VCol>
            </VRow>
          </section>

          <!-- 鉴权模式与凭证 -->
          <section class="mp-form-section">
            <div class="mp-segmented-bar">
              <VTabs v-model="siteType" density="compact" class="mp-segmented-tabs">
                <VTab value="cookie" :ripple="false">
                  <VIcon size="16" start icon="mdi-cookie" />
                  Cookie
                </VTab>
                <VTab value="api" :ripple="false">
                  <VIcon size="16" start icon="mdi-api" />
                  API
                </VTab>
              </VTabs>
            </div>
            <VWindow v-model="siteType" class="mt-4 disable-tab-transition mp-tabbed-window--stable" :touch="false">
              <VWindowItem value="cookie" :transition="false" :reverse-transition="false">
                <VRow class="mp-form-grid">
                  <VCol cols="12">
                    <VTextarea
                      v-model="siteForm.cookie"
                      :label="t('site.fields.cookie')"
                      :hint="t('site.hints.cookie')"
                      rows="3"
                      auto-grow
                      prepend-inner-icon="mdi-cookie"
                    />
                  </VCol>
                  <VCol cols="12">
                    <VTextField
                      v-model="siteForm.ua"
                      :label="t('site.fields.userAgent')"
                      :hint="t('site.hints.userAgent')"
                      prepend-inner-icon="mdi-web-box"
                    />
                  </VCol>
                </VRow>
              </VWindowItem>
              <VWindowItem value="api" :transition="false" :reverse-transition="false">
                <VRow class="mp-form-grid">
                  <VCol cols="12" sm="6">
                    <VTextField
                      v-model="siteForm.token"
                      :label="t('site.fields.authorization')"
                      :hint="t('site.hints.authorization')"
                      prepend-inner-icon="mdi-key"
                    />
                  </VCol>
                  <VCol cols="12" sm="6">
                    <VTextField
                      v-model="siteForm.apikey"
                      :label="t('site.fields.apiKey')"
                      :hint="t('site.hints.apiKey')"
                      prepend-inner-icon="mdi-api"
                    />
                  </VCol>
                </VRow>
              </VWindowItem>
            </VWindow>
          </section>

          <!-- 访问频率流控分组面板 -->
          <section class="mp-form-section">
            <div class="mp-settings-card">
              <div class="mp-setting-row">
                <VSwitch
                  v-model="isLimit"
                  :label="t('site.fields.limitAccess')"
                  color="primary"
                  inset
                  density="compact"
                  hide-details
                />
              </div>
              <div v-if="isLimit" class="mp-setting-subpanel">
                <VRow class="mp-form-grid">
                  <VCol cols="12" sm="4">
                    <VTextField
                      v-model="siteForm.limit_interval"
                      :label="t('site.fields.limitInterval')"
                      :rules="[optionalNumberValidator]"
                      :hint="t('site.hints.limitInterval')"
                      prepend-inner-icon="mdi-clock-outline"
                    />
                  </VCol>
                  <VCol cols="12" sm="4">
                    <VTextField
                      v-model="siteForm.limit_count"
                      :label="t('site.fields.limitCount')"
                      :rules="[optionalNumberValidator]"
                      :hint="t('site.hints.limitCount')"
                      prepend-inner-icon="mdi-counter"
                    />
                  </VCol>
                  <VCol cols="12" sm="4">
                    <VTextField
                      v-model="siteForm.limit_seconds"
                      :label="t('site.fields.limitSeconds')"
                      :rules="[optionalNumberValidator]"
                      :hint="t('site.hints.limitSeconds')"
                      prepend-inner-icon="mdi-timer-sand"
                    />
                  </VCol>
                </VRow>
              </div>
            </div>
          </section>

          <!-- 网络策略与监控预警紧凑开关组 -->
          <section class="mp-form-section">
            <div class="mp-settings-card">
              <div class="mp-setting-row" :title="t('site.hints.useProxy')">
                <VSwitch
                  v-model="siteForm.proxy"
                  :label="t('site.fields.useProxy')"
                  hide-details
                  color="primary"
                  inset
                  density="compact"
                />
              </div>
              <div class="mp-setting-row" :title="t('site.hints.browserSimulation')">
                <VSwitch
                  v-model="siteForm.render"
                  :label="t('site.fields.browserSimulation')"
                  hide-details
                  color="primary"
                  inset
                  density="compact"
                />
              </div>
              <div class="mp-setting-row" :title="t('site.hints.sentinelAlert')">
                <VSwitch
                  v-model="sentinelAlert"
                  :label="t('site.fields.sentinelAlert')"
                  hide-details
                  color="primary"
                  inset
                  density="compact"
                />
              </div>
            </div>
          </section>
        </VForm>
      </VCardText>
      <VDivider />
      <VCardActions class="app-dialog-actions mp-dialog-footer">
        <VBtn
          v-if="props.oper !== 'add'"
          color="default"
          variant="outlined"
          size="small"
          prepend-icon="mdi-cloud-off-outline"
          :loading="addingToCookieCloudBlacklist"
          :disabled="
            addingToCookieCloudBlacklist || saving || loadingSiteInfo || !siteLoaded || Boolean(loadErrorMessage)
          "
          @click="addToCookieCloudBlacklist"
        >
          {{ t('site.actions.addToBlacklist') }}
        </VBtn>
        <VSpacer />
        <VBtn color="default" variant="text" size="small" :disabled="saving" @click="emit('close')">
          {{ t('common.cancel') }}
        </VBtn>
        <VBtn
          v-if="props.oper === 'add'"
          color="primary"
          variant="flat"
          size="small"
          class="px-4"
          :loading="saving"
          :disabled="saving"
          @click="addSite"
        >
          {{ t('site.actions.add') }}
        </VBtn>
        <VBtn
          v-else
          color="primary"
          variant="flat"
          size="small"
          class="px-4"
          :loading="saving"
          :disabled="saving || loadingSiteInfo || !siteLoaded || Boolean(loadErrorMessage)"
          @click="updateSiteInfo"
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

@media (max-width: 599.98px) {
  .mp-dialog-body {
    padding: 16px !important;
  }
}
</style>
