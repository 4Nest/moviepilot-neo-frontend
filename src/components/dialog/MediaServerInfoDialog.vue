<script setup lang="ts">
import api from '@/api'
import type { MediaServerConf, MediaServerLibrary } from '@/api/types'
import { cloneDeep } from 'lodash-es'
import { useToast } from 'vue-toastification'
import { useI18n } from '@/composables/useChineseText'
import { useDisplay } from 'vuetify'

// 显示器宽度
const display = useDisplay()

// 获取i18n实例
const { t } = useI18n()

// 定义输入
const props = defineProps({
  modelValue: {
    type: Boolean,
    default: true,
  },
  mediaserver: {
    type: Object as PropType<MediaServerConf>,
    required: true,
  },
  mediaservers: {
    type: Array as PropType<MediaServerConf[]>,
    required: true,
  },
  defaultSyncInterval: {
    type: Number,
    default: null,
  },
  // 是否新建草稿，新建时不自动拉取远端媒体库列表
  isNew: {
    type: Boolean,
    default: false,
  },
  // 异步直存回调：提供时弹窗内直接持久化，成功后再关闭弹窗，失败保持打开不丢失输入
  persist: {
    type: Function as PropType<(mediaserver: MediaServerConf, oldName: string) => Promise<boolean> | boolean>,
    default: undefined,
  },
})

// 定义触发的自定义事件
const emit = defineEmits(['update:modelValue', 'close', 'done', 'change'])

// 提示框
const $toast = useToast()
const saving = ref(false)

// 媒体服务器详情弹窗
const mediaServerInfoDialog = computed({
  get: () => props.modelValue,
  set: value => {
    emit('update:modelValue', value)
    if (!value) emit('close')
  },
})

// 媒体服务器详情
const mediaServerInfo = ref<MediaServerConf>({
  name: '',
  type: '',
  enabled: false,
  config: {},
})

// 同步媒体库选项
const librariesOptions = ref<{ title: string; value: string | undefined }[]>([
  {
    title: t('common.all'),
    value: 'all',
  },
])

const ugreenScanModeOptions = computed(() => [
  { title: t('mediaserver.scanModeOptions.newAndModified'), value: 'new_and_modified' },
  { title: t('mediaserver.scanModeOptions.supplementMissing'), value: 'supplement_missing' },
  { title: t('mediaserver.scanModeOptions.fullOverride'), value: 'full_override' },
])

// 敏感密钥（API Key / Token）可见性开关，默认密文隐藏
const isSecretVisible = ref(false)
// 媒体库列表查询代次令牌，防止切换媒体服务器时旧响应覆盖当前选项
let libraryRequestSeed = 0

const syncIntervalRules = [
  (v: unknown) => {
    if (v === '' || v === null || v === undefined) return true
    const num = Number(v)
    return (Number.isInteger(num) && num >= 0) || '同步间隔必须为大于等于 0 的整数'
  },
]

/** 初始化媒体服务器编辑表单数据。 */
function initializeMediaServerInfo() {
  isSecretVisible.value = false
  if (!props.isNew && props.mediaserver.name) {
    loadLibrary(props.mediaserver.name)
  }
  mediaServerInfo.value = cloneDeep(props.mediaserver)
  if (mediaServerInfo.value.type === 'ugreen') {
    mediaServerInfo.value.config = mediaServerInfo.value.config || {}
    if (!mediaServerInfo.value.config.scan_mode) {
      mediaServerInfo.value.config.scan_mode = 'supplement_missing'
    }
    if (mediaServerInfo.value.config.verify_ssl === undefined) {
      mediaServerInfo.value.config.verify_ssl = true
    }
  }
  if (!props.mediaserver.sync_libraries) {
    mediaServerInfo.value.sync_libraries = ['all']
  }
}

/** 保存媒体服务器编辑结果并通知父级刷新。 */
async function saveMediaServerInfo() {
  if (saving.value) return
  const trimmedName = (mediaServerInfo.value.name ?? '').trim()
  if (!trimmedName) {
    $toast.error(t('common.nameRequired'))
    return
  }
  mediaServerInfo.value.name = trimmedName
  if (props.mediaservers.some(item => item.name === trimmedName && item !== props.mediaserver)) {
    $toast.error(t('common.nameExists', { name: trimmedName }))
    return
  }
  const rawInterval = mediaServerInfo.value.sync_interval as unknown
  if (rawInterval === '' || rawInterval === null || rawInterval === undefined) {
    mediaServerInfo.value.sync_interval = undefined
  } else {
    const parsedInterval = Number(rawInterval)
    if (!Number.isInteger(parsedInterval) || parsedInterval < 0) {
      $toast.error('同步间隔必须为大于等于 0 的整数')
      return
    }
    mediaServerInfo.value.sync_interval = parsedInterval
  }
  if (!Array.isArray(mediaServerInfo.value.sync_libraries)) {
    mediaServerInfo.value.sync_libraries = []
  }
  if (props.persist) {
    saving.value = true
    try {
      const ok = await props.persist(cloneDeep(mediaServerInfo.value), props.mediaserver.name)
      if (ok !== false) {
        mediaServerInfoDialog.value = false
        emit('done')
      }
    } finally {
      saving.value = false
    }
    return
  }
  mediaServerInfoDialog.value = false
  emit('change', mediaServerInfo.value, props.mediaserver.name)
  emit('done')
}

/** 调用 API 查询指定媒体服务器的媒体库列表。 */
async function loadLibrary(server: string) {
  const requestSeed = ++libraryRequestSeed
  try {
    const result: MediaServerLibrary[] = await api.get('mediaserver/library', { params: { server } })
    if (requestSeed !== libraryRequestSeed) return
    if (result && result.length > 0) {
      librariesOptions.value = result.map(item => ({
        title: item.name,
        value: item.id?.toString(),
      }))
    } else {
      librariesOptions.value = []
    }
    librariesOptions.value.unshift({
      title: t('common.all'),
      value: 'all',
    })
  } catch (e) {
    if (requestSeed !== libraryRequestSeed) return
    console.log(e)
  }
}

watch(
  () => [props.modelValue, props.mediaserver] as const,
  ([open]) => {
    if (open) initializeMediaServerInfo()
  },
)

onMounted(() => {
  initializeMediaServerInfo()
})
</script>

<template>
  <VDialog
    v-if="mediaServerInfoDialog"
    v-model="mediaServerInfoDialog"
    scrollable
    max-width="44rem"
    :fullscreen="!display.mdAndUp.value"
  >
    <VCard class="mp-dialog-card">
      <VCardItem class="mp-dialog-header">
        <template #prepend>
          <VIcon icon="mdi-television-play" size="20" class="me-2 text-primary" />
        </template>
        <VCardTitle>{{ t('common.config') }}</VCardTitle>
        <VCardSubtitle>{{ props.mediaserver.name }}</VCardSubtitle>
      </VCardItem>
      <VDialogCloseBtn v-model="mediaServerInfoDialog" :disabled="saving" />
      <VDivider />
      <VCardText class="mp-dialog-body">
        <VForm class="mp-form-sections">
          <!-- 状态分组卡片 -->
          <section class="mp-form-section">
            <div class="mp-settings-card">
              <div class="mp-setting-row">
                <VSwitch
                  v-model="mediaServerInfo.enabled"
                  :label="t('mediaserver.enableMediaServer')"
                  color="primary"
                  inset
                  density="compact"
                  hide-details
                />
              </div>
            </div>
          </section>

          <section v-if="mediaServerInfo.type == 'emby'" class="mp-form-section">
            <VRow class="mp-form-grid">
              <VCol cols="12" sm="6">
                <VTextField
                  v-model="mediaServerInfo.name"
                  :label="t('common.name')"
                  :placeholder="t('mediaserver.nameRequired')"
                  :hint="t('mediaserver.serverAlias')"
                  active
                  prepend-inner-icon="mdi-label"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VTextField
                  v-model="mediaServerInfo.config.host"
                  :label="t('mediaserver.host')"
                  :placeholder="t('mediaserver.hostPlaceholder')"
                  :hint="t('mediaserver.hostHint')"
                  active
                  prepend-inner-icon="mdi-server"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VTextField
                  v-model="mediaServerInfo.config.play_host"
                  :label="t('mediaserver.playHost')"
                  :placeholder="t('mediaserver.playHostPlaceholder')"
                  :hint="t('mediaserver.playHostHint')"
                  active
                  prepend-inner-icon="mdi-play-network"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VTextField
                  v-model="mediaServerInfo.config.username"
                  :label="t('mediaserver.username')"
                  :hint="t('mediaserver.usernameHint')"
                  active
                  prepend-inner-icon="mdi-account"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VTextField
                  v-model="mediaServerInfo.config.apikey"
                  :type="isSecretVisible ? 'text' : 'password'"
                  :append-inner-icon="isSecretVisible ? 'mdi-eye-off-outline' : 'mdi-eye-outline'"
                  @click:append-inner="isSecretVisible = !isSecretVisible"
                  :label="t('mediaserver.apiKey')"
                  :hint="t('mediaserver.embyApiKeyHint')"
                  active
                  prepend-inner-icon="mdi-key"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VTextField
                  v-model.number="mediaServerInfo.sync_interval"
                  type="number"
                  min="0"
                  step="1"
                  :rules="syncIntervalRules"
                  clearable
                  :label="t('mediaserver.syncInterval')"
                  :hint="t('mediaserver.syncIntervalHint', { interval: props.defaultSyncInterval ?? 6 })"
                  suffix="h"
                  prepend-inner-icon="mdi-sync"
                />
              </VCol>
              <VCol cols="12">
                <VAutocomplete
                  v-model="mediaServerInfo.sync_libraries"
                  :label="t('mediaserver.syncLibraries')"
                  :items="librariesOptions"
                  chips
                  multiple
                  clearable
                  :hint="t('mediaserver.syncLibrariesHint')"
                  active
                  append-inner-icon="mdi-refresh"
                  prepend-inner-icon="mdi-library"
                  @click:append-inner="loadLibrary(mediaServerInfo.name)"
                />
              </VCol>
            </VRow>
          </section>

          <section v-else-if="mediaServerInfo.type == 'zspace'" class="mp-form-section">
            <VRow class="mp-form-grid">
              <VCol cols="12" sm="6">
                <VTextField
                  v-model="mediaServerInfo.name"
                  :label="t('common.name')"
                  :placeholder="t('mediaserver.nameRequired')"
                  :hint="t('mediaserver.serverAlias')"
                  active
                  prepend-inner-icon="mdi-label"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VTextField
                  v-model="mediaServerInfo.config.host"
                  :label="t('mediaserver.host')"
                  :placeholder="t('mediaserver.hostPlaceholder')"
                  :hint="t('mediaserver.hostHint')"
                  active
                  prepend-inner-icon="mdi-server"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VTextField
                  v-model="mediaServerInfo.config.play_host"
                  :label="t('mediaserver.playHost')"
                  :placeholder="t('mediaserver.playHostPlaceholder')"
                  :hint="t('mediaserver.playHostHint')"
                  active
                  prepend-inner-icon="mdi-play-network"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VTextField
                  v-model="mediaServerInfo.config.username"
                  :label="t('mediaserver.username')"
                  :hint="t('mediaserver.usernameHint')"
                  active
                  prepend-inner-icon="mdi-account"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VTextField
                  type="password"
                  v-model="mediaServerInfo.config.password"
                  :label="t('mediaserver.password')"
                  :hint="t('mediaserver.passwordHint')"
                  active
                  prepend-inner-icon="mdi-lock"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VTextField
                  v-model.number="mediaServerInfo.sync_interval"
                  type="number"
                  min="0"
                  step="1"
                  clearable
                  :label="t('mediaserver.syncInterval')"
                  :hint="t('mediaserver.syncIntervalHint', { interval: props.defaultSyncInterval ?? 6 })"
                  suffix="h"
                  prepend-inner-icon="mdi-sync"
                />
              </VCol>
              <VCol cols="12">
                <VAutocomplete
                  v-model="mediaServerInfo.sync_libraries"
                  :label="t('mediaserver.syncLibraries')"
                  :items="librariesOptions"
                  chips
                  multiple
                  clearable
                  :hint="t('mediaserver.syncLibrariesHint')"
                  active
                  append-inner-icon="mdi-refresh"
                  prepend-inner-icon="mdi-library"
                  @click:append-inner="loadLibrary(mediaServerInfo.name)"
                />
              </VCol>
            </VRow>
          </section>

          <section v-else-if="mediaServerInfo.type == 'jellyfin'" class="mp-form-section">
            <VRow class="mp-form-grid">
              <VCol cols="12" sm="6">
                <VTextField
                  v-model="mediaServerInfo.name"
                  :label="t('common.name')"
                  :placeholder="t('mediaserver.nameRequired')"
                  :hint="t('mediaserver.serverAlias')"
                  active
                  prepend-inner-icon="mdi-label"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VTextField
                  v-model="mediaServerInfo.config.host"
                  :label="t('mediaserver.host')"
                  :placeholder="t('mediaserver.hostPlaceholder')"
                  :hint="t('mediaserver.hostHint')"
                  active
                  prepend-inner-icon="mdi-server"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VTextField
                  v-model="mediaServerInfo.config.play_host"
                  :label="t('mediaserver.playHost')"
                  :placeholder="t('mediaserver.playHostPlaceholder')"
                  :hint="t('mediaserver.playHostHint')"
                  active
                  prepend-inner-icon="mdi-play-network"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VTextField
                  v-model="mediaServerInfo.config.apikey"
                  :type="isSecretVisible ? 'text' : 'password'"
                  :append-inner-icon="isSecretVisible ? 'mdi-eye-off-outline' : 'mdi-eye-outline'"
                  @click:append-inner="isSecretVisible = !isSecretVisible"
                  :label="t('mediaserver.apiKey')"
                  :hint="t('mediaserver.jellyfinApiKeyHint')"
                  active
                  prepend-inner-icon="mdi-key"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VTextField
                  v-model.number="mediaServerInfo.sync_interval"
                  type="number"
                  min="0"
                  step="1"
                  :rules="syncIntervalRules"
                  clearable
                  :label="t('mediaserver.syncInterval')"
                  :hint="t('mediaserver.syncIntervalHint', { interval: props.defaultSyncInterval ?? 6 })"
                  suffix="h"
                  prepend-inner-icon="mdi-sync"
                />
              </VCol>
              <VCol cols="12">
                <VAutocomplete
                  v-model="mediaServerInfo.sync_libraries"
                  :label="t('mediaserver.syncLibraries')"
                  :items="librariesOptions"
                  chips
                  multiple
                  clearable
                  :hint="t('mediaserver.syncLibrariesHint')"
                  active
                  append-inner-icon="mdi-refresh"
                  prepend-inner-icon="mdi-library"
                  @click:append-inner="loadLibrary(mediaServerInfo.name)"
                />
              </VCol>
            </VRow>
          </section>

          <section v-else-if="mediaServerInfo.type == 'trimemedia'" class="mp-form-section">
            <VRow class="mp-form-grid">
              <VCol cols="12" sm="6">
                <VTextField
                  v-model="mediaServerInfo.name"
                  :label="t('common.name')"
                  :placeholder="t('mediaserver.nameRequired')"
                  :hint="t('mediaserver.serverAlias')"
                  active
                  prepend-inner-icon="mdi-label"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VTextField
                  v-model="mediaServerInfo.config.host"
                  :label="t('mediaserver.host')"
                  :placeholder="t('mediaserver.hostPlaceholder')"
                  :hint="t('mediaserver.hostHint')"
                  active
                  prepend-inner-icon="mdi-server"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VTextField
                  v-model="mediaServerInfo.config.play_host"
                  :label="t('mediaserver.playHost')"
                  :placeholder="t('mediaserver.playHostPlaceholder')"
                  :hint="t('mediaserver.playHostHint')"
                  active
                  prepend-inner-icon="mdi-play-network"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VTextField
                  v-model="mediaServerInfo.config.username"
                  :label="t('mediaserver.username')"
                  :hint="t('mediaserver.usernameHint')"
                  active
                  prepend-inner-icon="mdi-account"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VTextField
                  type="password"
                  v-model="mediaServerInfo.config.password"
                  :label="t('mediaserver.password')"
                  :hint="t('mediaserver.passwordHint')"
                  active
                  prepend-inner-icon="mdi-lock"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VTextField
                  type="password"
                  v-model="mediaServerInfo.config.access_code"
                  :label="t('mediaserver.accessCode')"
                  :hint="t('mediaserver.accessCodeHint')"
                  active
                  prepend-inner-icon="mdi-shield-key"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VTextField
                  v-model.number="mediaServerInfo.sync_interval"
                  type="number"
                  min="0"
                  step="1"
                  clearable
                  :label="t('mediaserver.syncInterval')"
                  :hint="t('mediaserver.syncIntervalHint', { interval: props.defaultSyncInterval ?? 6 })"
                  suffix="h"
                  prepend-inner-icon="mdi-sync"
                />
              </VCol>
              <VCol cols="12">
                <VAutocomplete
                  v-model="mediaServerInfo.sync_libraries"
                  :label="t('mediaserver.syncLibraries')"
                  :items="librariesOptions"
                  chips
                  multiple
                  clearable
                  :hint="t('mediaserver.syncLibrariesHint')"
                  active
                  append-inner-icon="mdi-refresh"
                  prepend-inner-icon="mdi-library"
                  @click:append-inner="loadLibrary(mediaServerInfo.name)"
                />
              </VCol>
            </VRow>
          </section>

          <template v-else-if="mediaServerInfo.type == 'ugreen'">
            <section class="mp-form-section">
              <VRow class="mp-form-grid">
                <VCol cols="12" sm="6">
                  <VTextField
                    v-model="mediaServerInfo.name"
                    :label="t('common.name')"
                    :placeholder="t('mediaserver.nameRequired')"
                    :hint="t('mediaserver.serverAlias')"
                    active
                    prepend-inner-icon="mdi-label"
                  />
                </VCol>
                <VCol cols="12" sm="6">
                  <VTextField
                    v-model="mediaServerInfo.config.host"
                    :label="t('mediaserver.host')"
                    :placeholder="t('mediaserver.hostPlaceholder')"
                    :hint="t('mediaserver.hostHint')"
                    active
                    prepend-inner-icon="mdi-server"
                  />
                </VCol>
                <VCol cols="12" sm="6">
                  <VTextField
                    v-model="mediaServerInfo.config.play_host"
                    :label="t('mediaserver.playHost')"
                    :placeholder="t('mediaserver.playHostPlaceholder')"
                    :hint="t('mediaserver.playHostHint')"
                    active
                    prepend-inner-icon="mdi-play-network"
                  />
                </VCol>
                <VCol cols="12" sm="6">
                  <VTextField
                    v-model="mediaServerInfo.config.username"
                    :label="t('mediaserver.username')"
                    :hint="t('mediaserver.usernameHint')"
                    active
                    prepend-inner-icon="mdi-account"
                  />
                </VCol>
                <VCol cols="12" sm="6">
                  <VTextField
                    type="password"
                    v-model="mediaServerInfo.config.password"
                    :label="t('mediaserver.password')"
                    :hint="t('mediaserver.passwordHint')"
                    active
                    prepend-inner-icon="mdi-lock"
                  />
                </VCol>
                <VCol cols="12" sm="6">
                  <VTextField
                    v-model.number="mediaServerInfo.sync_interval"
                    type="number"
                    min="0"
                    step="1"
                    clearable
                    :label="t('mediaserver.syncInterval')"
                    :hint="t('mediaserver.syncIntervalHint', { interval: props.defaultSyncInterval ?? 6 })"
                    suffix="h"
                    prepend-inner-icon="mdi-sync"
                  />
                </VCol>
                <VCol cols="12">
                  <VSelect
                    v-model="mediaServerInfo.config.scan_mode"
                    :label="t('mediaserver.scanMode')"
                    :items="ugreenScanModeOptions"
                    :hint="t('mediaserver.scanModeHint')"
                    active
                    prepend-inner-icon="mdi-radar"
                  />
                </VCol>
                <VCol cols="12">
                  <VAutocomplete
                    v-model="mediaServerInfo.sync_libraries"
                    :label="t('mediaserver.syncLibraries')"
                    :items="librariesOptions"
                    chips
                    multiple
                    clearable
                    :hint="t('mediaserver.syncLibrariesHint')"
                    active
                    append-inner-icon="mdi-refresh"
                    prepend-inner-icon="mdi-library"
                    @click:append-inner="loadLibrary(mediaServerInfo.name)"
                  />
                </VCol>
              </VRow>
            </section>
            <section class="mp-form-section">
              <div class="mp-settings-card">
                <div class="mp-setting-row" :title="t('mediaserver.verifySslHint')">
                  <VSwitch
                    v-model="mediaServerInfo.config.verify_ssl"
                    :label="t('mediaserver.verifySsl')"
                    hide-details
                    color="primary"
                    inset
                    density="compact"
                  />
                </div>
              </div>
            </section>
          </template>

          <section v-else-if="mediaServerInfo.type == 'plex'" class="mp-form-section">
            <VRow class="mp-form-grid">
              <VCol cols="12" sm="6">
                <VTextField
                  v-model="mediaServerInfo.name"
                  :label="t('common.name')"
                  :placeholder="t('mediaserver.nameRequired')"
                  :hint="t('mediaserver.serverAlias')"
                  active
                  prepend-inner-icon="mdi-label"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VTextField
                  v-model="mediaServerInfo.config.host"
                  :label="t('mediaserver.host')"
                  :placeholder="t('mediaserver.hostPlaceholder')"
                  :hint="t('mediaserver.hostHint')"
                  active
                  prepend-inner-icon="mdi-server"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VTextField
                  v-model="mediaServerInfo.config.play_host"
                  :label="t('mediaserver.playHost')"
                  :placeholder="t('mediaserver.playHostPlaceholder')"
                  :hint="t('mediaserver.playHostHint')"
                  active
                  prepend-inner-icon="mdi-play-network"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VTextField
                  v-model="mediaServerInfo.config.token"
                  :type="isSecretVisible ? 'text' : 'password'"
                  :append-inner-icon="isSecretVisible ? 'mdi-eye-off-outline' : 'mdi-eye-outline'"
                  @click:append-inner="isSecretVisible = !isSecretVisible"
                  :label="t('mediaserver.plexToken')"
                  :hint="t('mediaserver.plexTokenHint')"
                  active
                  prepend-inner-icon="mdi-key"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VTextField
                  v-model.number="mediaServerInfo.sync_interval"
                  type="number"
                  min="0"
                  step="1"
                  :rules="syncIntervalRules"
                  clearable
                  :label="t('mediaserver.syncInterval')"
                  :hint="t('mediaserver.syncIntervalHint', { interval: props.defaultSyncInterval ?? 6 })"
                  suffix="h"
                  prepend-inner-icon="mdi-sync"
                />
              </VCol>
              <VCol cols="12">
                <VAutocomplete
                  v-model="mediaServerInfo.sync_libraries"
                  :label="t('mediaserver.syncLibraries')"
                  :items="librariesOptions"
                  chips
                  multiple
                  clearable
                  :hint="t('mediaserver.syncLibrariesHint')"
                  active
                  append-inner-icon="mdi-refresh"
                  prepend-inner-icon="mdi-library"
                  @click:append-inner="loadLibrary(mediaServerInfo.name)"
                />
              </VCol>
            </VRow>
          </section>

          <section v-else-if="mediaServerInfo.type == 'mediavault'" class="mp-form-section">
            <VRow class="mp-form-grid">
              <VCol cols="12" sm="6">
                <VTextField
                  v-model="mediaServerInfo.name"
                  :label="t('common.name')"
                  :placeholder="t('mediaserver.nameRequired')"
                  :hint="t('mediaserver.serverAlias')"
                  active
                  prepend-inner-icon="mdi-label"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VTextField
                  v-model="mediaServerInfo.config.host"
                  :label="t('mediaserver.host')"
                  :placeholder="t('mediaserver.hostPlaceholder')"
                  :hint="t('mediaserver.vyoHostHint')"
                  active
                  prepend-inner-icon="mdi-server"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VTextField
                  v-model="mediaServerInfo.config.play_host"
                  :label="t('mediaserver.playHost')"
                  :placeholder="t('mediaserver.playHostPlaceholder')"
                  :hint="t('mediaserver.playHostHint')"
                  active
                  prepend-inner-icon="mdi-play-network"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VTextField
                  v-model="mediaServerInfo.config.apikey"
                  :type="isSecretVisible ? 'text' : 'password'"
                  :append-inner-icon="isSecretVisible ? 'mdi-eye-off-outline' : 'mdi-eye-outline'"
                  @click:append-inner="isSecretVisible = !isSecretVisible"
                  :label="t('mediaserver.apiKey')"
                  :hint="t('mediaserver.vyoApiKeyHint')"
                  active
                  prepend-inner-icon="mdi-key"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VTextField
                  v-model.number="mediaServerInfo.sync_interval"
                  type="number"
                  min="0"
                  step="1"
                  :rules="syncIntervalRules"
                  clearable
                  :label="t('mediaserver.syncInterval')"
                  :hint="t('mediaserver.syncIntervalHint', { interval: props.defaultSyncInterval ?? 6 })"
                  suffix="h"
                  prepend-inner-icon="mdi-sync"
                />
              </VCol>
              <VCol cols="12">
                <VAutocomplete
                  v-model="mediaServerInfo.sync_libraries"
                  :label="t('mediaserver.syncLibraries')"
                  :items="librariesOptions"
                  chips
                  multiple
                  clearable
                  :hint="t('mediaserver.syncLibrariesHint')"
                  active
                  append-inner-icon="mdi-refresh"
                  prepend-inner-icon="mdi-library"
                  @click:append-inner="loadLibrary(mediaServerInfo.name)"
                />
              </VCol>
            </VRow>
          </section>

          <section v-else class="mp-form-section">
            <VRow class="mp-form-grid">
              <VCol cols="12" sm="6">
                <VTextField
                  v-model="mediaServerInfo.type"
                  :label="t('mediaserver.type')"
                  :hint="t('mediaserver.customTypeHint')"
                  prepend-inner-icon="mdi-cog"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VTextField
                  v-model="mediaServerInfo.name"
                  :label="t('common.name')"
                  :hint="t('mediaserver.nameRequired')"
                  prepend-inner-icon="mdi-label"
                />
              </VCol>
            </VRow>
          </section>
        </VForm>
      </VCardText>
      <VDivider />
      <VCardActions class="app-dialog-actions mp-dialog-footer">
        <VSpacer />
        <VBtn color="default" variant="text" size="small" :disabled="saving" @click="mediaServerInfoDialog = false">
          {{ t('common.cancel') }}
        </VBtn>
        <VBtn
          color="primary"
          variant="flat"
          size="small"
          class="px-4"
          :loading="saving"
          :disabled="saving"
          @click="saveMediaServerInfo"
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
