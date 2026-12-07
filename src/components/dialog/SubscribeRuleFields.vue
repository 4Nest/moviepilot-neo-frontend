<script lang="ts" setup>
import type { Subscribe } from '@/api/types'
import { contentVariantTypeOptions, effectOptions, qualityOptions, resolutionOptions } from '@/api/constants'
import { useI18n } from '@/composables/useChineseText'
import type { SubscribeSiteOption } from '@/composables/useSubscribeFormOptions'
import {
  filterDownloadDirectoryOption,
  toDownloadDirectoryValue,
  type DownloadDirectoryOption,
} from '@/utils/downloadDirectory'
import {
  createEpisodeRangeValidator,
  createOptionalEpisodeValidator,
  createOptionalRegexValidator,
  normalizeSubscribeSiteIds,
  normalizeSubscribeStringList,
  normalizeSubscribeVariantTypes,
  toBooleanFlag,
} from '@/utils/subscribeNormalize'

interface SelectOption<T = string> {
  title: string
  value: T
}

interface EpisodeGroupSelectOption {
  title: string
  subtitle: string
  value: string | number
}

const props = defineProps<{
  form: Subscribe
  isDefault?: boolean
  isTv?: boolean
  tvRenameMissingVariant?: boolean
  showVersionReleaseGroup?: boolean
  showSkipLibraryCheck?: boolean
  siteOptions: SubscribeSiteOption[]
  downloaderOptions: SelectOption<string>[]
  directoryOptions: DownloadDirectoryOption[]
  filterRuleGroupOptions: SelectOption<string>[]
  episodeGroupOptions: EpisodeGroupSelectOption[]
  seasonOptions: SelectOption<number>[]
}>()

const activeTab = defineModel<string>('activeTab', { default: 'basic' })
const releaseGroup = defineModel<string | undefined>('releaseGroup')

const emit = defineEmits<{
  updateField: [field: keyof Subscribe, value: unknown]
  openRenameSetting: []
}>()

const { t } = useI18n()
const formRef = ref<{ validate: () => Promise<{ valid: boolean }> }>()

function bindField<K extends keyof Subscribe>(field: K) {
  return computed<Subscribe[K]>({
    get: () => props.form[field],
    set: value => emit('updateField', field, value),
  })
}

function bindSelectField<K extends 'quality' | 'resolution' | 'effect' | 'downloader'>(field: K) {
  return computed<string>({
    get: () => {
      const raw = props.form[field]
      return typeof raw === 'string' ? raw.trim() : ''
    },
    set: value => {
      const normalized = typeof value === 'string' ? value.trim() : ''
      emit('updateField', field, normalized)
    },
  })
}

function appendUnknownOption(
  options: readonly SelectOption<string>[],
  currentValue: string | null | undefined,
): SelectOption<string>[] {
  const normalized = (currentValue ?? '').trim()
  if (!normalized || options.some(option => option.value === normalized)) {
    return [...options]
  }
  return [...options, { title: `${normalized}（自定义）`, value: normalized }]
}

const keywordModel = bindField('keyword')
const totalEpisodeModel = bindField('total_episode')
const startEpisodeModel = bindField('start_episode')
const qualityModel = bindSelectField('quality')
const resolutionModel = bindSelectField('resolution')
const effectModel = bindSelectField('effect')
const sitesModel = computed<number[]>({
  get: () => normalizeSubscribeSiteIds(props.form.sites),
  set: value => emit('updateField', 'sites', normalizeSubscribeSiteIds(value)),
})
const downloaderModel = bindSelectField('downloader')
const filterGroupsModel = computed<string[]>({
  get: () => normalizeSubscribeStringList(props.form.filter_groups),
  set: value => emit('updateField', 'filter_groups', normalizeSubscribeStringList(value)),
})

function appendUnknownMultiOptions(
  options: readonly SelectOption<string>[],
  selectedValues: readonly string[] | null | undefined,
): SelectOption<string>[] {
  const known = new Set(options.map(option => option.value))
  const extra: SelectOption<string>[] = []
  for (const normalized of normalizeSubscribeStringList(selectedValues)) {
    if (known.has(normalized)) continue
    known.add(normalized)
    extra.push({ title: `${normalized}（已失效）`, value: normalized })
  }
  return [...options, ...extra]
}

const resolvedQualityOptions = computed(() => appendUnknownOption(qualityOptions.value, qualityModel.value))
const resolvedResolutionOptions = computed(() => appendUnknownOption(resolutionOptions.value, resolutionModel.value))
const resolvedEffectOptions = computed(() => appendUnknownOption(effectOptions.value, effectModel.value))
const resolvedDownloaderOptions = computed(() => appendUnknownOption(props.downloaderOptions, downloaderModel.value))
const resolvedFilterRuleGroupOptions = computed(() =>
  appendUnknownMultiOptions(props.filterRuleGroupOptions, filterGroupsModel.value),
)
const bestVersionModel = bindField('best_version')
const bestVersionFullModel = bindField('best_version_full')
const searchImdbidModel = bindField('search_imdbid')
const skipLibraryCheckModel = bindField('skip_library_check')
const includeVariantsModel = computed<boolean>({
  get: () => toBooleanFlag(props.form.include_variants),
  set: value => emit('updateField', 'include_variants', value ? 1 : 0),
})
const includeVariantTypesModel = computed<string[]>({
  get: () => normalizeSubscribeVariantTypes(props.form.include_variant_types),
  set: value => {
    const rawItems = Array.isArray(value) ? value : []
    const extracted = rawItems.map(item => {
      if (item && typeof item === 'object' && 'value' in item) {
        return String((item as { value: unknown }).value ?? '')
      }
      return String(item ?? '')
    })
    const current = includeVariantTypesModel.value
    const currentByLower = new Map(current.map(item => [item.toLowerCase(), item]))
    const normalized = normalizeSubscribeVariantTypes(extracted).map(
      item => currentByLower.get(item.toLowerCase()) ?? item,
    )
    // Vuetify VCombobox 重复回车已选项时会先移出旧位置再插到末尾；集合未增减时维持原顺序与首次录入形式
    if (normalized.length === current.length && normalized.every(item => currentByLower.has(item.toLowerCase()))) {
      return
    }
    emit('updateField', 'include_variant_types', normalized)
  },
})

function isSameVariantType(a: unknown, b: unknown): boolean {
  if (typeof a === 'string' && typeof b === 'string') {
    return a.trim().toLowerCase() === b.trim().toLowerCase()
  }
  return a === b
}

function isVariantTypeSelected(value: unknown): boolean {
  const target = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (!target) return false
  return includeVariantTypesModel.value.some(item => item.toLowerCase() === target)
}

/**
 * 剥离 VCombobox 注入的 value，避免 VListItem 向 VList useNested 注册固定 ID；
 * 根治 Vuetify 3.7.3 VVirtualScroll 在过滤缩容/扩容复用节点时抛出 Multiple nodes with the same ID 警告。
 */
function toVirtualSafeListItemProps(itemProps: Record<string, unknown>): Record<string, unknown> {
  const rest = { ...itemProps }
  delete rest.value
  return rest
}

const resolvedContentVariantTypeOptions = computed<SelectOption<string>[]>(() => {
  const known = new Set(contentVariantTypeOptions.value.map(option => option.value.toLowerCase()))
  const extra: SelectOption<string>[] = []
  for (const selected of includeVariantTypesModel.value) {
    const key = selected.toLowerCase()
    if (known.has(key)) continue
    known.add(key)
    extra.push({ title: selected, value: selected })
  }
  return [...contentVariantTypeOptions.value, ...extra]
})
const showEditDialogModel = bindField('show_edit_dialog')
const includeModel = bindField('include')
const excludeModel = bindField('exclude')
const seasonModel = bindField('season')
const customWordsModel = bindField('custom_words')

// 保存路径输入框绑定：统一归一为路径字符串；清空写回 null，保证更新请求显式携带 save_path
const savePathModel = computed({
  get: () => props.form.save_path ?? null,
  set: (value: unknown) => {
    emit('updateField', 'save_path', toDownloadDirectoryValue(value))
  },
})

// 剧集组输入框绑定：字符串自动 trim，clearable 清空时统一归一化为空串（默认剧集组）
const episodeGroupModel = computed<string | number | null>({
  get: () => {
    const raw = props.form.episode_group as string | number | null | undefined
    if (raw === null || raw === undefined) return null
    if (typeof raw === 'string') {
      const trimmed = raw.trim()
      return trimmed || null
    }
    return raw
  },
  set: (value: string | number | null | undefined) => {
    if (typeof value === 'string') {
      emit('updateField', 'episode_group', value.trim())
      return
    }
    emit('updateField', 'episode_group', value ?? '')
  },
})

const resolvedEpisodeGroupOptions = computed<EpisodeGroupSelectOption[]>(() => {
  const currentValue = episodeGroupModel.value
  if (currentValue === null || currentValue === '') {
    return [...props.episodeGroupOptions]
  }
  if (props.episodeGroupOptions.some(option => option.value === currentValue)) {
    return [...props.episodeGroupOptions]
  }
  const matchedByString = props.episodeGroupOptions.find(option => String(option.value) === String(currentValue))
  if (matchedByString) {
    return [...props.episodeGroupOptions, { ...matchedByString, value: currentValue }]
  }
  return [
    ...props.episodeGroupOptions,
    {
      title: `${currentValue}（已失效/未知）`,
      subtitle: '',
      value: currentValue,
    },
  ]
})

const optionalEpisodeValidator = createOptionalEpisodeValidator(t('dialog.subscribeEdit.invalidEpisodeNumber'))
const episodeRangeValidator = createEpisodeRangeValidator(
  () => props.form.total_episode,
  () => props.form.start_episode,
  t('dialog.subscribeEdit.startEpisodeExceedsTotal'),
)
const optionalRegexValidator = createOptionalRegexValidator(t('dialog.subscribeEdit.invalidRegex'))

function episodeGroupItemProps(item: unknown) {
  if (!item || typeof item !== 'object') {
    const rawText = item === null || item === undefined ? '' : String(item).trim()
    return {
      title: rawText ? `${rawText}（已失效/未知）` : '',
      subtitle: '',
    }
  }
  const record = item as Partial<EpisodeGroupSelectOption>
  return {
    title: record.title ?? '',
    subtitle: record.subtitle ?? '',
  }
}

async function validate(): Promise<boolean> {
  const { valid } = (await formRef.value?.validate()) || { valid: true }
  if (!valid) return false

  if (!props.isDefault && props.form.type === '电视剧') {
    if (
      optionalEpisodeValidator(props.form.total_episode) !== true ||
      optionalEpisodeValidator(props.form.start_episode) !== true ||
      episodeRangeValidator() !== true
    ) {
      activeTab.value = 'basic'
      await nextTick()
      await formRef.value?.validate()
      return false
    }
  }

  const hasInvalidRegex =
    optionalRegexValidator(props.form.include) !== true ||
    optionalRegexValidator(props.form.exclude) !== true ||
    (!props.isDefault && props.showVersionReleaseGroup && optionalRegexValidator(releaseGroup.value) !== true)

  if (hasInvalidRegex) {
    activeTab.value = 'advance'
    await nextTick()
    await formRef.value?.validate()
    return false
  }

  return true
}

defineExpose({ validate })
</script>

<template>
  <VForm
    ref="formRef"
    autocomplete="off"
    data-1p-ignore
    data-lpignore="true"
    data-bwignore="true"
    data-form-type="other"
    @submit.prevent="() => {}"
  >
    <VWindow v-model="activeTab" class="disable-tab-transition" :touch="false">
      <VWindowItem value="basic" :transition="false" :reverse-transition="false">
        <div class="mp-form-sections">
          <!-- 基础匹配信息 -->
          <section v-if="!props.isDefault" class="mp-form-section">
            <VRow class="mp-form-grid">
              <VCol cols="12">
                <VTextField
                  v-model="keywordModel"
                  name="mp-subscribe-keyword"
                  autocomplete="off"
                  data-1p-ignore
                  data-lpignore="true"
                  data-bwignore="true"
                  data-form-type="other"
                  :label="t('dialog.subscribeEdit.searchKeyword')"
                  :hint="t('dialog.subscribeEdit.searchKeywordHint')"
                  prepend-inner-icon="mdi-magnify"
                />
              </VCol>
              <VCol v-if="props.form.type === '电视剧'" cols="12" sm="6">
                <VTextField
                  v-model="totalEpisodeModel"
                  name="mp-subscribe-total-episode"
                  autocomplete="off"
                  data-1p-ignore
                  data-lpignore="true"
                  data-bwignore="true"
                  data-form-type="other"
                  :label="t('dialog.subscribeEdit.totalEpisode')"
                  :rules="[optionalEpisodeValidator, episodeRangeValidator]"
                  :hint="t('dialog.subscribeEdit.totalEpisodeHint')"
                  prepend-inner-icon="mdi-playlist-play"
                />
              </VCol>
              <VCol v-if="props.form.type === '电视剧'" cols="12" sm="6">
                <VTextField
                  v-model="startEpisodeModel"
                  name="mp-subscribe-start-episode"
                  autocomplete="off"
                  data-1p-ignore
                  data-lpignore="true"
                  data-bwignore="true"
                  data-form-type="other"
                  :label="t('dialog.subscribeEdit.startEpisode')"
                  :rules="[optionalEpisodeValidator, episodeRangeValidator]"
                  :hint="t('dialog.subscribeEdit.startEpisodeHint')"
                  prepend-inner-icon="mdi-play-circle-outline"
                />
              </VCol>
            </VRow>
          </section>

          <!-- 过滤与质量规则 -->
          <section class="mp-form-section">
            <VRow class="mp-form-grid">
              <VCol cols="12" sm="4">
                <VAutocomplete
                  v-model="qualityModel"
                  name="mp-subscribe-quality"
                  autocomplete="off"
                  data-1p-ignore
                  data-lpignore="true"
                  data-bwignore="true"
                  data-form-type="other"
                  clearable
                  :label="t('dialog.subscribeEdit.quality')"
                  :items="resolvedQualityOptions"
                  :hint="t('dialog.subscribeEdit.qualityHint')"
                  prepend-inner-icon="mdi-quality-high"
                />
              </VCol>
              <VCol cols="12" sm="4">
                <VAutocomplete
                  v-model="resolutionModel"
                  name="mp-subscribe-resolution"
                  autocomplete="off"
                  data-1p-ignore
                  data-lpignore="true"
                  data-bwignore="true"
                  data-form-type="other"
                  clearable
                  :label="t('dialog.subscribeEdit.resolution')"
                  :items="resolvedResolutionOptions"
                  :hint="t('dialog.subscribeEdit.resolutionHint')"
                  prepend-inner-icon="mdi-monitor"
                />
              </VCol>
              <VCol cols="12" sm="4">
                <VAutocomplete
                  v-model="effectModel"
                  name="mp-subscribe-effect"
                  autocomplete="off"
                  data-1p-ignore
                  data-lpignore="true"
                  data-bwignore="true"
                  data-form-type="other"
                  clearable
                  :label="t('dialog.subscribeEdit.effect')"
                  :items="resolvedEffectOptions"
                  :hint="t('dialog.subscribeEdit.effectHint')"
                  prepend-inner-icon="mdi-auto-fix"
                />
              </VCol>
            </VRow>
          </section>

          <!-- 站点、目录与下载器设置 -->
          <section class="mp-form-section">
            <VRow class="mp-form-grid">
              <VCol cols="12">
                <VAutocomplete
                  v-model="sitesModel"
                  name="mp-subscribe-sites"
                  autocomplete="off"
                  data-1p-ignore
                  data-lpignore="true"
                  data-bwignore="true"
                  data-form-type="other"
                  :items="props.siteOptions"
                  chips
                  closable-chips
                  :label="t('dialog.subscribeEdit.subscribeSites')"
                  multiple
                  clearable
                  :hint="t('dialog.subscribeEdit.subscribeSitesHint')"
                  prepend-inner-icon="mdi-web"
                >
                  <template #chip="{ props: chipProps, item }">
                    <VChip
                      v-bind="chipProps"
                      :color="item.raw?.inactive ? 'secondary' : undefined"
                      :variant="item.raw?.inactive ? 'outlined' : 'tonal'"
                      :class="{ 'text-medium-emphasis': item.raw?.inactive }"
                      :text="item.title"
                    />
                  </template>
                </VAutocomplete>
              </VCol>
              <VCol cols="12" sm="6">
                <VAutocomplete
                  v-model="downloaderModel"
                  name="mp-subscribe-downloader"
                  autocomplete="off"
                  data-1p-ignore
                  data-lpignore="true"
                  data-bwignore="true"
                  data-form-type="other"
                  clearable
                  :items="resolvedDownloaderOptions"
                  :label="t('dialog.subscribeEdit.downloader')"
                  :hint="t('dialog.subscribeEdit.downloaderHint')"
                  prepend-inner-icon="mdi-download"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VCombobox
                  v-model="savePathModel"
                  name="mp-subscribe-save-path"
                  autocomplete="off"
                  data-1p-ignore
                  data-lpignore="true"
                  data-bwignore="true"
                  data-form-type="other"
                  :items="props.directoryOptions"
                  item-title="title"
                  item-value="value"
                  :custom-filter="filterDownloadDirectoryOption"
                  :label="t('dialog.subscribeEdit.savePath')"
                  :hint="t('dialog.subscribeEdit.savePathHint')"
                  prepend-inner-icon="mdi-folder"
                >
                  <template #item="{ props: itemProps, item }">
                    <VListItem
                      v-bind="toVirtualSafeListItemProps(itemProps)"
                      link
                      :active="Boolean(itemProps.active) || savePathModel === item.value"
                      :title="item.raw.label"
                      role="option"
                    />
                  </template>
                </VCombobox>
              </VCol>
            </VRow>
          </section>

          <!-- 洗版与检索策略紧凑开关组 -->
          <section class="mp-form-section">
            <div class="mp-settings-card">
              <div class="mp-setting-row" :title="t('dialog.subscribeEdit.bestVersionHint')">
                <VSwitch
                  v-model="bestVersionModel"
                  :label="t('dialog.subscribeEdit.bestVersion')"
                  hide-details
                  color="primary"
                  inset
                  density="compact"
                />
              </div>
              <div
                v-if="props.isTv && bestVersionModel"
                class="mp-setting-row"
                :title="t('dialog.subscribeEdit.bestVersionFullHint')"
              >
                <VSwitch
                  v-model="bestVersionFullModel"
                  :label="t('dialog.subscribeEdit.bestVersionFull')"
                  hide-details
                  color="primary"
                  inset
                  density="compact"
                />
              </div>
              <div class="mp-setting-row" :title="t('dialog.subscribeEdit.searchImdbidHint')">
                <VSwitch
                  v-model="searchImdbidModel"
                  :label="t('dialog.subscribeEdit.searchImdbid')"
                  hide-details
                  color="primary"
                  inset
                  density="compact"
                />
              </div>
              <div
                v-if="props.showSkipLibraryCheck"
                class="mp-setting-row"
                :title="t('dialog.subscribeEdit.skipLibraryCheckHint')"
              >
                <VSwitch
                  v-model="skipLibraryCheckModel"
                  :label="t('dialog.subscribeEdit.skipLibraryCheck')"
                  hide-details
                  color="primary"
                  inset
                  density="compact"
                />
              </div>
              <div v-if="props.isDefault" class="mp-setting-row" :title="t('dialog.subscribeEdit.showEditDialogHint')">
                <VSwitch
                  v-model="showEditDialogModel"
                  :label="t('dialog.subscribeEdit.showEditDialog')"
                  hide-details
                  color="primary"
                  inset
                  density="compact"
                />
              </div>
            </div>
          </section>
        </div>
      </VWindowItem>

      <VWindowItem value="advance" :transition="false" :reverse-transition="false">
        <div class="mp-form-sections">
          <section class="mp-form-section">
            <VRow class="mp-form-grid">
              <VCol v-if="!props.isDefault && props.showVersionReleaseGroup" cols="12">
                <VTextField
                  v-model="releaseGroup"
                  name="mp-subscribe-release-group"
                  autocomplete="off"
                  data-1p-ignore
                  data-lpignore="true"
                  data-bwignore="true"
                  data-form-type="other"
                  :label="t('dialog.subscribeEdit.releaseGroup')"
                  :rules="[optionalRegexValidator]"
                  :hint="t('dialog.subscribeEdit.releaseGroupHint')"
                  prepend-inner-icon="mdi-account-group-outline"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VTextField
                  v-model="includeModel"
                  name="mp-subscribe-include"
                  autocomplete="off"
                  data-1p-ignore
                  data-lpignore="true"
                  data-bwignore="true"
                  data-form-type="other"
                  :label="t('dialog.subscribeEdit.include')"
                  :rules="[optionalRegexValidator]"
                  :hint="t('dialog.subscribeEdit.includeHint')"
                  prepend-inner-icon="mdi-plus-circle-outline"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VTextField
                  v-model="excludeModel"
                  name="mp-subscribe-exclude"
                  autocomplete="off"
                  data-1p-ignore
                  data-lpignore="true"
                  data-bwignore="true"
                  data-form-type="other"
                  :label="t('dialog.subscribeEdit.exclude')"
                  :rules="[optionalRegexValidator]"
                  :hint="t('dialog.subscribeEdit.excludeHint')"
                  prepend-inner-icon="mdi-minus-circle-outline"
                />
              </VCol>
              <VCol cols="12">
                <VAutocomplete
                  v-model="filterGroupsModel"
                  name="mp-subscribe-filter-groups"
                  autocomplete="off"
                  data-1p-ignore
                  data-lpignore="true"
                  data-bwignore="true"
                  data-form-type="other"
                  :items="resolvedFilterRuleGroupOptions"
                  chips
                  closable-chips
                  multiple
                  clearable
                  :label="t('dialog.subscribeEdit.filterGroups')"
                  :hint="t('dialog.subscribeEdit.filterGroupsHint')"
                  prepend-inner-icon="mdi-filter"
                />
              </VCol>
              <VCol v-if="props.isTv" cols="12">
                <div class="mp-settings-card">
                  <div class="mp-setting-row mp-setting-row--full">
                    <VSwitch
                      v-model="includeVariantsModel"
                      :label="t('dialog.subscribeEdit.includeVariants')"
                      hide-details
                      color="primary"
                      inset
                      density="compact"
                    />
                    <span class="mp-setting-row__hint">{{ t('dialog.subscribeEdit.includeVariantsHint') }}</span>
                  </div>
                </div>
                <VCombobox
                  v-if="includeVariantsModel"
                  v-model="includeVariantTypesModel"
                  name="mp-subscribe-include-variant-types"
                  autocomplete="off"
                  data-1p-ignore
                  data-lpignore="true"
                  data-bwignore="true"
                  data-form-type="other"
                  data-testid="include-variant-types-select"
                  class="mt-3"
                  :items="resolvedContentVariantTypeOptions"
                  item-title="title"
                  item-value="value"
                  :value-comparator="isSameVariantType"
                  :return-object="false"
                  chips
                  closable-chips
                  multiple
                  clearable
                  :label="t('dialog.subscribeEdit.includeVariantTypes')"
                  :placeholder="t('dialog.subscribeEdit.includeVariantTypesPlaceholder')"
                  :hint="t('dialog.subscribeEdit.includeVariantTypesHint')"
                  persistent-hint
                  prepend-inner-icon="mdi-tag-multiple-outline"
                >
                  <template #item="{ props: itemProps, item }">
                    <VListItem
                      v-bind="toVirtualSafeListItemProps(itemProps)"
                      link
                      :active="Boolean(itemProps.active) || isVariantTypeSelected(item.value)"
                      :title="item.title"
                      role="option"
                      :aria-selected="isVariantTypeSelected(item.value)"
                    >
                      <template #prepend>
                        <VCheckboxBtn :model-value="isVariantTypeSelected(item.value)" :ripple="false" tabindex="-1" />
                      </template>
                    </VListItem>
                  </template>
                </VCombobox>
                <div
                  v-if="includeVariantsModel && props.tvRenameMissingVariant"
                  role="status"
                  class="mp-inline-note mp-inline-note--warning mp-variant-rename-tip mt-2"
                  data-testid="include-variants-rename-tip"
                >
                  <VIcon icon="mdi-information-outline" size="16" class="flex-shrink-0" />
                  <span class="mp-variant-rename-tip__text">
                    {{ t('dialog.subscribeEdit.includeVariantsRenameTip') }}
                  </span>
                  <button type="button" class="mp-variant-rename-tip__action" @click="emit('openRenameSetting')">
                    {{ t('dialog.subscribeEdit.goToRenameSetting') }}
                  </button>
                </div>
              </VCol>
              <VCol v-if="!props.isDefault && props.form.type === '电视剧'" cols="12" sm="6">
                <VAutocomplete
                  v-model="episodeGroupModel"
                  name="mp-subscribe-episode-group"
                  autocomplete="off"
                  data-1p-ignore
                  data-lpignore="true"
                  data-bwignore="true"
                  data-form-type="other"
                  :items="resolvedEpisodeGroupOptions"
                  :item-props="episodeGroupItemProps"
                  clearable
                  :label="t('dialog.subscribeEdit.episodeGroup')"
                  :hint="t('dialog.subscribeEdit.episodeGroupHint')"
                  prepend-inner-icon="mdi-view-list"
                />
              </VCol>
              <VCol v-if="!props.isDefault && props.form.type === '电视剧'" cols="12" sm="6">
                <VAutocomplete
                  v-model="seasonModel"
                  name="mp-subscribe-season"
                  autocomplete="off"
                  data-1p-ignore
                  data-lpignore="true"
                  data-bwignore="true"
                  data-form-type="other"
                  :items="props.seasonOptions"
                  :label="t('dialog.subscribeEdit.season')"
                  :hint="t('dialog.subscribeEdit.seasonHint')"
                  prepend-inner-icon="mdi-calendar"
                />
              </VCol>
              <VCol v-if="!props.isDefault" cols="12">
                <VTextarea
                  v-model="customWordsModel"
                  name="mp-subscribe-custom-words"
                  autocomplete="off"
                  data-1p-ignore
                  data-lpignore="true"
                  data-bwignore="true"
                  data-form-type="other"
                  :label="t('dialog.subscribeEdit.customWords')"
                  :hint="t('dialog.subscribeEdit.customWordsHint')"
                  rows="3"
                  auto-grow
                  :placeholder="t('dialog.subscribeEdit.customWordsPlaceholder')"
                  prepend-inner-icon="mdi-text"
                />
              </VCol>
            </VRow>
          </section>
        </div>
      </VWindowItem>
    </VWindow>
  </VForm>
</template>

<style lang="scss" scoped>
.mp-form-sections {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.mp-form-grid {
  row-gap: 6px;
}

.mp-setting-row--full {
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 4px 12px;
  grid-column: 1 / -1;
}

.mp-setting-row__hint {
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  font-size: 12px;
  line-height: 1.4;
}

.mp-variant-rename-tip {
  align-items: center;
  gap: 8px;
}

.mp-variant-rename-tip__text {
  flex: 1 1 auto;
  font-size: 12.5px;
  line-height: 1.4;
}

.mp-variant-rename-tip__action {
  flex-shrink: 0;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  font-size: 12.5px;
  font-weight: 600;
  padding: 2px 6px;
  text-decoration: underline;
  text-underline-offset: 2px;
}

.mp-variant-rename-tip__action:hover {
  background-color: rgba(var(--v-theme-warning), 0.14);
}

// 窄屏（<600px）切换为单列全宽并允许长文本与 chip 折行，完整展示「（自定义）」「（已失效）」「#999」等关键后缀
@media (max-width: 599.98px) {
  .mp-form-sections :deep(.app-responsive-input--field) {
    --app-responsive-input-value-alignment: start;

    align-items: start;
    grid-template-columns: minmax(0, 1fr);
    min-block-size: auto;
    padding-block: 0.625rem;
    row-gap: 0.375rem;
  }

  .mp-form-sections :deep(.app-responsive-input--field .app-responsive-input__control) {
    inline-size: 100%;
  }

  .mp-form-sections :deep(.app-responsive-input--field .v-field) {
    background-color: rgba(var(--v-theme-on-surface), 0.04);
  }

  .mp-form-sections :deep(.app-responsive-input--field .v-field__input) {
    min-block-size: 2.5rem;
    overflow: visible;
    flex-wrap: wrap;
    padding: 0.4375rem 0.625rem;
  }

  .mp-form-sections
    :deep(
      .app-responsive-input--field
        .app-responsive-input__native:is(.v-select--single, .v-autocomplete--single, .v-combobox--single)
        :is(
          .v-select__selection,
          .v-select__selection-text,
          .v-autocomplete__selection,
          .v-autocomplete__selection-text,
          .v-combobox__selection,
          .v-combobox__selection-text
        )
    ) {
    overflow: visible;
    overflow-wrap: anywhere;
    text-overflow: clip;
    white-space: normal;
  }

  .mp-form-sections :deep(.app-responsive-input--field .v-chip) {
    block-size: auto;
    max-inline-size: 100%;
    min-block-size: 24px;
    padding-block: 2px;
  }

  .mp-form-sections :deep(.app-responsive-input--field .v-chip__content) {
    overflow: visible;
    line-height: 1.35;
    overflow-wrap: anywhere;
    text-overflow: clip;
    white-space: normal;
  }
}
</style>
