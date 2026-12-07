<script lang="ts" setup>
import { useToast } from 'vue-toastification'
import { useRouter } from 'vue-router'
import { useDisplay } from 'vuetify'
import api, { getApiErrorMessage } from '@/api'
import type { Subscribe, SubscribeVersionRule } from '@/api/types'
import SubscribeRuleFields from '@/components/dialog/SubscribeRuleFields.vue'
import { useConfirm } from '@/composables/useConfirm'
import { useI18n } from '@/composables/useChineseText'
import { useSubscribeFormOptions } from '@/composables/useSubscribeFormOptions'
import { useGlobalSettingsStore } from '@/stores'
import {
  buildSingleSubscribeUpdatePayload,
  buildVersionedSubscribeUpdatePayload,
  cloneJson,
  createInitialSubscribeForm,
  formatSubscribeDisplayName,
  getDefaultSubscribeConfigUrl,
  initSubscribeEditSession,
} from '@/utils/subscribeEditPayload'
import { buildDefaultSubscribeConfigPayload, normalizeSubscribeFlags } from '@/utils/subscribeNormalize'

const { t } = useI18n()
const router = useRouter()
const display = useDisplay()
const createConfirm = useConfirm()
const $toast = useToast()
const globalSettingsStore = useGlobalSettingsStore()

// 保持对外 Props 与 Emits 100% 向后兼容
const props = defineProps({
  subid: Number,
  default: Boolean,
  type: String,
  // 指定编辑的版本 ID；多版本订阅由版本选择页传入
  versionId: String,
  // 新增版本模式：打开时基于当前订阅设置创建一个新版本
  addVersion: Boolean,
})

const emit = defineEmits(['remove', 'save', 'close'])

const activeTab = ref('basic')
const ruleFieldsRef = ref<InstanceType<typeof SubscribeRuleFields>>()
const saving = ref(false)
const deleting = ref(false)

// 订阅编辑表单与多版本状态
const subscribeForm = ref<Subscribe>(createInitialSubscribeForm(props.subid))
const versionRules = ref<SubscribeVersionRule[]>([])
const activeVersionId = ref<string | null>(null)
const singleReleaseGroup = ref<string | undefined>(undefined)
const originalSubscribe = ref<Subscribe | null>(null)
let initialActiveVersionTotalEpisode: number | null = null

// 加载态守卫：加载完成前或失败后禁止保存/取消订阅，避免覆盖服务端数据
const subscribeLoaded = ref(false)
const defaultConfigLoaded = ref(false)
const loadErrorMessage = ref('')
const isFormReady = computed(() => (props.default ? defaultConfigLoaded.value : subscribeLoaded.value))
let loadRequestToken = 0
let episodeGroupsRequestToken = 0

// 共享表单选项源（站点/规则组/下载器/目录/剧集组）
const {
  clearEpisodeGroups,
  downloaderOptions,
  episodeGroups,
  filterRuleGroupOptions,
  getSiteSelectOptions,
  loadEpisodeGroups,
  loadFormOptions,
  targetDirectoryOptions,
} = useSubscribeFormOptions({ siteSource: 'rss' })

const selectSitesOptions = computed(() =>
  getSiteSelectOptions(subscribeForm.value.sites, id => t('dialog.subscribeEdit.inactiveSite', { id })),
)

const episodeGroupOptions = computed(() =>
  episodeGroups.value.map(item => ({
    title: item.name,
    subtitle: `${item.group_count} 季 • ${item.episode_count} 集`,
    value: item.id,
  })),
)

const seasonItems = ref(
  Array.from({ length: 101 }, (_, i) => ({
    title: t('dialog.subscribeEdit.seasonFormat', { number: i }),
    value: i,
  })),
)

const activeVersion = computed(() => versionRules.value.find(rule => rule.id === activeVersionId.value))
const activeVersionReleaseGroup = computed({
  get: () => (activeVersion.value ? activeVersion.value.release_group : singleReleaseGroup.value),
  set: (value: string | undefined) => {
    if (activeVersion.value) activeVersion.value.release_group = value
    else singleReleaseGroup.value = value
  },
})

const isTvSubscribe = computed(() => props.type === '电视剧' || subscribeForm.value.type === '电视剧')
const tvRenameMissingVariant = computed(
  () => isTvSubscribe.value && globalSettingsStore.globalSettings?.TV_RENAME_FORMAT_HAS_VARIANT === false,
)
const showSkipLibraryCheck = computed(() => (props.default || subscribeLoaded.value) && versionRules.value.length <= 1)

function openRenameSetting() {
  emit('close')
  void router.push({ path: '/setting', query: { tab: 'directory' } })
}

// 版本名称就地编辑状态
const editingVersionName = ref(false)
const versionNameInput = ref<HTMLInputElement | null>(null)
let versionNameOriginal = ''

async function startEditVersionName() {
  if (!activeVersion.value) return
  versionNameOriginal = activeVersion.value.name
  editingVersionName.value = true
  await nextTick()
  versionNameInput.value?.focus()
  versionNameInput.value?.select()
}

function finishEditVersionName() {
  if (activeVersion.value && !activeVersion.value.name.trim()) {
    activeVersion.value.name = versionNameOriginal
  }
  editingVersionName.value = false
}

function cancelEditVersionName() {
  if (activeVersion.value) activeVersion.value.name = versionNameOriginal
  editingVersionName.value = false
}

function handleFieldUpdate(field: keyof Subscribe, value: unknown) {
  ;(subscribeForm.value as unknown as Record<string, unknown>)[field] = value
}

function getSubscribeDisplayName() {
  return formatSubscribeDisplayName(subscribeForm.value.name, subscribeForm.value.season, t('media.specials'))
}

function getDefaultSubscribeTypeName() {
  if (props.type === '电影') return t('mediaType.movie')
  if (props.type === '电视剧') return t('mediaType.tv')
  return props.type ?? ''
}

/** 同实例切换订阅 / 版本 / 默认配置模式时重置表单与禁用锁状态，避免脏数据串扰。 */
function resetDialogState() {
  activeTab.value = 'basic'
  editingVersionName.value = false
  saving.value = false
  deleting.value = false
  subscribeForm.value = createInitialSubscribeForm(props.subid)
  versionRules.value = []
  activeVersionId.value = null
  singleReleaseGroup.value = undefined
  originalSubscribe.value = null
  initialActiveVersionTotalEpisode = null
  episodeGroupsRequestToken += 1
  clearEpisodeGroups()
  subscribeLoaded.value = false
  defaultConfigLoaded.value = false
  loadErrorMessage.value = ''
}

/** 带请求令牌竞态保护的剧集组拉取，防止同实例切换订阅时旧响应覆写新剧集组列表。 */
async function loadDialogEpisodeGroups(requestToken: number, tmdbId?: number | null, mediaSource?: string | null) {
  const groupToken = ++episodeGroupsRequestToken
  const list = await loadEpisodeGroups(tmdbId, { mediaSource })
  if (requestToken !== loadRequestToken || groupToken !== episodeGroupsRequestToken) return
  episodeGroups.value = list
}

// ===== 路径 1：单订阅与多版本订阅编辑 =====
async function getSubscribeInfo(requestToken: number) {
  subscribeLoaded.value = false
  loadErrorMessage.value = ''
  try {
    const result: Subscribe = await api.get(`subscribe/${props.subid}`)
    if (requestToken !== loadRequestToken) return
    originalSubscribe.value = cloneJson(result)
    const session = initSubscribeEditSession(result, {
      addVersion: props.addVersion,
      versionId: props.versionId,
      newVersionName: t('dialog.subscribeEdit.newVersion'),
    })
    subscribeForm.value = session.form
    versionRules.value = session.versionRules
    activeVersionId.value = session.activeVersionId
    initialActiveVersionTotalEpisode = session.initialActiveVersionTotalEpisode
    if (session.notifyLegacyFirstMultiVersion) {
      $toast.info(t('dialog.subscribeEdit.legacyVersionNotice'))
    }
    subscribeLoaded.value = true
    if (subscribeForm.value.type === '电视剧') {
      void loadDialogEpisodeGroups(requestToken, subscribeForm.value.tmdbid, subscribeForm.value.media_source)
    }
  } catch (e) {
    if (requestToken !== loadRequestToken) return
    console.log(e)
    loadErrorMessage.value = getApiErrorMessage(e) || t('dialog.subscribeEdit.loadFailed')
    $toast.error(loadErrorMessage.value)
  }
}

async function updateSubscribeInfo() {
  if (saving.value || deleting.value) return
  if (!subscribeLoaded.value || loadErrorMessage.value) {
    $toast.error(loadErrorMessage.value || t('dialog.subscribeEdit.versionNotLoaded'))
    return
  }
  if (editingVersionName.value) {
    finishEditVersionName()
  }

  saving.value = true
  try {
    if (!(await ruleFieldsRef.value?.validate())) return

    const displayName = getSubscribeDisplayName()
    const payload =
      versionRules.value.length === 0
        ? buildSingleSubscribeUpdatePayload(subscribeForm.value, {
            releaseGroup: singleReleaseGroup.value,
            originalSubscribe: originalSubscribe.value,
            initialTotalEpisode: initialActiveVersionTotalEpisode,
          })
        : buildVersionedSubscribeUpdatePayload({
            form: subscribeForm.value,
            originalSubscribe: originalSubscribe.value,
            versionRules: versionRules.value,
            activeVersionId: activeVersionId.value,
            initialActiveVersionTotalEpisode,
            versionId: props.versionId,
            addVersion: props.addVersion,
          })

    const result: { [key: string]: unknown } = await api.put('subscribe/', payload)
    if (result.success) {
      $toast.success(t('dialog.subscribeEdit.updateSuccess', { name: displayName }))
      emit('save', payload)
    } else {
      $toast.error(
        t('dialog.subscribeEdit.updateFailed', {
          name: displayName,
          message: result.message ?? t('subscribe.requestFailed'),
        }),
      )
    }
  } catch (e) {
    const displayName = getSubscribeDisplayName()
    $toast.error(
      t('dialog.subscribeEdit.updateFailed', {
        name: displayName,
        message: getApiErrorMessage(e) || t('subscribe.requestFailed'),
      }),
    )
  } finally {
    saving.value = false
  }
}

async function removeSubscribe() {
  if (deleting.value || saving.value || !subscribeLoaded.value || loadErrorMessage.value) return
  deleting.value = true
  try {
    const isConfirmed = await createConfirm({
      title: t('common.confirm'),
      content: t('dialog.subscribeEdit.cancelSubscribeConfirm'),
    })
    if (!isConfirmed) return

    const displayName = getSubscribeDisplayName()
    const result: { [key: string]: unknown } = await api.delete(`subscribe/${props.subid}`)
    if (result.success) {
      $toast.success(`${displayName} ${t('subscribe.cancelSuccess')}`)
      emit('remove')
    } else {
      $toast.error(
        `${displayName} ${t('subscribe.cancelFailed', { message: result.message ?? t('subscribe.requestFailed') })}`,
      )
    }
  } catch (e) {
    const displayName = getSubscribeDisplayName()
    $toast.error(
      `${displayName} ${t('subscribe.cancelFailed', { message: getApiErrorMessage(e) || t('subscribe.requestFailed') })}`,
    )
  } finally {
    deleting.value = false
  }
}

// ===== 路径 2：全局默认订阅规则配置（白名单字段持久化） =====
async function queryDefaultSubscribeConfig(requestToken: number) {
  defaultConfigLoaded.value = false
  loadErrorMessage.value = ''
  try {
    const result: { success?: boolean; message?: string; data?: { value?: Subscribe & Record<string, unknown> } } =
      await api.get(getDefaultSubscribeConfigUrl(props.type, true))
    if (requestToken !== loadRequestToken) return

    if (result?.success === false) {
      loadErrorMessage.value = result.message || t('dialog.subscribeEdit.defaultLoadFailed')
      $toast.error(loadErrorMessage.value)
      return
    }

    if (result.data?.value) {
      // 仅合并默认订阅规则白名单字段，避免历史脏配置中的 id/name/type/username 或电影 best_version_full 污染默认表单
      const sanitizedDefault = buildDefaultSubscribeConfigPayload(result.data.value, { mediaType: props.type })
      normalizeSubscribeFlags(sanitizedDefault)
      subscribeForm.value = {
        ...subscribeForm.value,
        ...(sanitizedDefault as Partial<Subscribe>),
        type: props.type ?? subscribeForm.value.type,
      }
    }
    defaultConfigLoaded.value = true
  } catch (error) {
    if (requestToken !== loadRequestToken) return
    console.log(error)
    loadErrorMessage.value = getApiErrorMessage(error) || t('dialog.subscribeEdit.defaultLoadFailed')
    $toast.error(loadErrorMessage.value)
  }
}

/** 按当前 props 模式（默认配置或订阅实例）重新加载表单数据。 */
async function loadDialogData() {
  const requestToken = ++loadRequestToken
  resetDialogState()
  if (props.default) {
    await queryDefaultSubscribeConfig(requestToken)
  } else if (props.subid) {
    await getSubscribeInfo(requestToken)
  }
}

async function saveDefaultSubscribeConfig() {
  if (saving.value || deleting.value) return
  if (!defaultConfigLoaded.value || loadErrorMessage.value) {
    $toast.error(loadErrorMessage.value || t('dialog.subscribeEdit.versionNotLoaded'))
    return
  }

  saving.value = true
  try {
    if (!(await ruleFieldsRef.value?.validate())) return

    const typeName = getDefaultSubscribeTypeName()
    const payload = buildDefaultSubscribeConfigPayload(
      subscribeForm.value as unknown as Partial<Subscribe> & Record<string, unknown>,
      { mediaType: props.type },
    )

    const result: { success?: boolean; message?: string } = await api.post(
      getDefaultSubscribeConfigUrl(props.type, false),
      payload,
    )
    if (result.success) {
      $toast.success(t('dialog.subscribeEdit.defaultSaveSuccess', { type: typeName }))
      emit('save', payload)
    } else {
      $toast.error(
        t('dialog.subscribeEdit.defaultSaveFailed', {
          type: typeName,
          message: result.message ?? t('subscribe.requestFailed'),
        }),
      )
    }
  } catch (error) {
    const typeName = getDefaultSubscribeTypeName()
    console.log(error)
    $toast.error(
      t('dialog.subscribeEdit.defaultSaveFailed', {
        type: typeName,
        message: getApiErrorMessage(error) || t('subscribe.requestFailed'),
      }),
    )
  } finally {
    saving.value = false
  }
}

watch(
  () => subscribeForm.value.best_version,
  bestVersion => {
    if (!bestVersion) subscribeForm.value.best_version_full = false
  },
)

watch([() => props.subid, () => props.default, () => props.type, () => props.versionId, () => props.addVersion], () => {
  void loadDialogData()
})

onMounted(() => {
  void loadFormOptions()
  void loadDialogData()
})
</script>

<template>
  <VDialog scrollable :persistent="saving || deleting" max-width="46rem" :fullscreen="!display.mdAndUp.value">
    <VCard class="mp-dialog-card mp-tabbed-dialog">
      <VCardItem class="mp-dialog-header">
        <VDialogCloseBtn :disabled="saving || deleting" @click="emit('close')" />
        <template #prepend>
          <VIcon icon="mdi-clipboard-list-outline" size="20" class="me-2 text-primary" />
        </template>
        <VCardTitle>
          {{
            props.default
              ? t('dialog.subscribeEdit.titleDefault')
              : props.addVersion
                ? t('dialog.subscribeEdit.titleAddVersion')
                : t('dialog.subscribeEdit.titleEdit')
          }}
        </VCardTitle>
        <VCardSubtitle v-if="!props.default">
          {{ getSubscribeDisplayName() }}
          <template v-if="activeVersion">
            <span class="mx-1">·</span
            ><input
              v-if="editingVersionName"
              ref="versionNameInput"
              v-model="activeVersion.name"
              name="mp-subscribe-version-name"
              autocomplete="off"
              data-1p-ignore
              data-lpignore="true"
              data-bwignore="true"
              data-form-type="other"
              class="version-name-input mp-search-field text-primary"
              :size="Math.max(activeVersion.name.length + 2, 8)"
              :aria-label="t('dialog.subscribeEdit.versionName')"
              @blur="finishEditVersionName"
              @keyup.enter="finishEditVersionName"
              @keydown.esc.stop="cancelEditVersionName"
            /><span
              v-else
              class="text-primary version-name-label"
              role="button"
              tabindex="0"
              @click="startEditVersionName"
              @keydown.enter="startEditVersionName"
              >{{ activeVersion.name }}<VIcon icon="mdi-pencil" size="12" class="version-name-edit-icon" /><VTooltip
                activator="parent"
                location="top"
                >{{ t('dialog.subscribeEdit.versionNameHint') }}</VTooltip
              ></span
            >
          </template>
        </VCardSubtitle>
        <VCardSubtitle v-else>
          {{ props.type }}
        </VCardSubtitle>
      </VCardItem>
      <div class="mp-tabbed-dialog__tabs">
        <VTabs v-model="activeTab" density="compact" class="mp-segmented-tabs mp-segmented-tabs--block">
          <VTab value="basic" :ripple="false">
            {{ t('dialog.subscribeEdit.tabs.basic') }}
          </VTab>
          <VTab value="advance" :ripple="false">
            {{ t('dialog.subscribeEdit.tabs.advance') }}
          </VTab>
        </VTabs>
      </div>
      <hr class="mp-hairline" />
      <VCardText class="mp-dialog-body mp-tabbed-dialog__body mp-tabbed-dialog__body--tall">
        <div
          v-if="loadErrorMessage"
          role="alert"
          class="mp-inline-note mp-inline-note--error mb-4"
          data-testid="subscribe-edit-load-error"
        >
          <VIcon icon="mdi-alert-circle-outline" size="18" />
          <span>{{ loadErrorMessage }}</span>
        </div>
        <SubscribeRuleFields
          ref="ruleFieldsRef"
          v-model:active-tab="activeTab"
          v-model:release-group="activeVersionReleaseGroup"
          :form="subscribeForm"
          :is-default="Boolean(props.default)"
          :is-tv="isTvSubscribe"
          :tv-rename-missing-variant="tvRenameMissingVariant"
          :show-version-release-group="!props.default"
          :show-skip-library-check="showSkipLibraryCheck"
          :site-options="selectSitesOptions"
          :downloader-options="downloaderOptions"
          :directory-options="targetDirectoryOptions"
          :filter-rule-group-options="filterRuleGroupOptions"
          :episode-group-options="episodeGroupOptions"
          :season-options="seasonItems"
          @update-field="handleFieldUpdate"
          @open-rename-setting="openRenameSetting"
        />
      </VCardText>
      <hr class="mp-hairline" />
      <VCardActions class="app-dialog-actions mp-dialog-footer">
        <VBtn
          v-if="!props.default"
          color="error"
          variant="tonal"
          size="small"
          :loading="deleting"
          :disabled="saving || deleting || !subscribeLoaded || Boolean(loadErrorMessage)"
          @click="removeSubscribe"
        >
          {{ t('dialog.subscribeEdit.cancelSubscribe') }}
        </VBtn>
        <VSpacer />
        <VBtn color="default" variant="text" size="small" :disabled="saving || deleting" @click="emit('close')">
          {{ t('common.cancel') }}
        </VBtn>
        <VBtn
          color="primary"
          variant="flat"
          size="small"
          class="px-4"
          :loading="saving"
          :disabled="saving || deleting || !isFormReady || Boolean(loadErrorMessage)"
          @click="props.default ? saveDefaultSubscribeConfig() : updateSubscribeInfo()"
        >
          {{ t('dialog.subscribeEdit.save') }}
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

// 版本名称就地编辑：默认与副标题文本一致，铅笔图标提示可点击，悬停浮出底色
.version-name-label {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 1px 6px;
  border-radius: 6px;
  cursor: pointer;
  transition: background-color 0.15s ease;
}

.version-name-label:hover {
  background: rgba(var(--v-theme-primary), 0.12);
}

.version-name-edit-icon {
  opacity: 0.7;
}

// 编辑态输入框：对齐 .mp-search-field / VField 的凹槽圆角、高度与主色焦点环
.version-name-input {
  block-size: 28px;
  border-radius: 8px;
  font: inherit;
  line-height: 1.35;
  padding-inline: 8px;
  vertical-align: middle;
}

.version-name-input:focus {
  box-shadow: 0 0 0 2px rgba(var(--v-theme-primary), 0.16);
}

@media (max-width: 599.98px) {
  .mp-dialog-body {
    padding: 16px !important;
  }
}
</style>
