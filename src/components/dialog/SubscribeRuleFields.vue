<script lang="ts" setup>
import type { Subscribe } from '@/api/types'
import { effectOptions, qualityOptions, resolutionOptions } from '@/api/constants'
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
}>()

const { t } = useI18n()
const formRef = ref<{ validate: () => Promise<{ valid: boolean }> }>()

function bindField<K extends keyof Subscribe>(field: K) {
  return computed<Subscribe[K]>({
    get: () => props.form[field],
    set: value => emit('updateField', field, value),
  })
}

const keywordModel = bindField('keyword')
const totalEpisodeModel = bindField('total_episode')
const startEpisodeModel = bindField('start_episode')
const qualityModel = bindField('quality')
const resolutionModel = bindField('resolution')
const effectModel = bindField('effect')
const sitesModel = bindField('sites')
const downloaderModel = bindField('downloader')
const bestVersionModel = bindField('best_version')
const bestVersionFullModel = bindField('best_version_full')
const searchImdbidModel = bindField('search_imdbid')
const skipLibraryCheckModel = bindField('skip_library_check')
const showEditDialogModel = bindField('show_edit_dialog')
const includeModel = bindField('include')
const excludeModel = bindField('exclude')
const filterGroupsModel = bindField('filter_groups')
const seasonModel = bindField('season')
const customWordsModel = bindField('custom_words')

// 保存路径输入框绑定：统一归一为路径字符串；清空写回 null，保证更新请求显式携带 save_path
const savePathModel = computed({
  get: () => props.form.save_path ?? null,
  set: (value: unknown) => {
    emit('updateField', 'save_path', toDownloadDirectoryValue(value))
  },
})

// 剧集组输入框绑定：clearable 清空时统一归一化为空串（默认剧集组）
const episodeGroupModel = computed({
  get: () => props.form.episode_group || null,
  set: (value: string | number | null | undefined) => {
    emit('updateField', 'episode_group', value ?? '')
  },
})

const optionalEpisodeValidator = createOptionalEpisodeValidator(t('dialog.subscribeEdit.invalidEpisodeNumber'))
const episodeRangeValidator = createEpisodeRangeValidator(
  () => props.form.total_episode,
  () => props.form.start_episode,
  t('dialog.subscribeEdit.startEpisodeExceedsTotal'),
)
const optionalRegexValidator = createOptionalRegexValidator(t('dialog.subscribeEdit.invalidRegex'))

function episodeGroupItemProps(item: { title: string; subtitle: string }) {
  return {
    title: item.title,
    subtitle: item.subtitle,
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
  <VForm ref="formRef" @submit.prevent="() => {}">
    <VWindow v-model="activeTab" class="disable-tab-transition" :touch="false">
      <VWindowItem value="basic">
        <div class="mp-form-sections">
          <!-- 基础匹配信息 -->
          <section v-if="!props.isDefault" class="mp-form-section">
            <VRow class="mp-form-grid">
              <VCol cols="12">
                <VTextField
                  v-model="keywordModel"
                  :label="t('dialog.subscribeEdit.searchKeyword')"
                  :hint="t('dialog.subscribeEdit.searchKeywordHint')"
                  prepend-inner-icon="mdi-magnify"
                />
              </VCol>
              <VCol v-if="props.form.type === '电视剧'" cols="12" sm="6">
                <VTextField
                  v-model="totalEpisodeModel"
                  :label="t('dialog.subscribeEdit.totalEpisode')"
                  :rules="[optionalEpisodeValidator, episodeRangeValidator]"
                  :hint="t('dialog.subscribeEdit.totalEpisodeHint')"
                  prepend-inner-icon="mdi-playlist-play"
                />
              </VCol>
              <VCol v-if="props.form.type === '电视剧'" cols="12" sm="6">
                <VTextField
                  v-model="startEpisodeModel"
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
                  :label="t('dialog.subscribeEdit.quality')"
                  :items="qualityOptions"
                  :hint="t('dialog.subscribeEdit.qualityHint')"
                  prepend-inner-icon="mdi-quality-high"
                />
              </VCol>
              <VCol cols="12" sm="4">
                <VAutocomplete
                  v-model="resolutionModel"
                  :label="t('dialog.subscribeEdit.resolution')"
                  :items="resolutionOptions"
                  :hint="t('dialog.subscribeEdit.resolutionHint')"
                  prepend-inner-icon="mdi-monitor"
                />
              </VCol>
              <VCol cols="12" sm="4">
                <VAutocomplete
                  v-model="effectModel"
                  :label="t('dialog.subscribeEdit.effect')"
                  :items="effectOptions"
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
                  :items="props.siteOptions"
                  chips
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
                  :items="props.downloaderOptions"
                  :label="t('dialog.subscribeEdit.downloader')"
                  :hint="t('dialog.subscribeEdit.downloaderHint')"
                  prepend-inner-icon="mdi-download"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VCombobox
                  v-model="savePathModel"
                  :items="props.directoryOptions"
                  item-title="title"
                  item-value="value"
                  :custom-filter="filterDownloadDirectoryOption"
                  :label="t('dialog.subscribeEdit.savePath')"
                  :hint="t('dialog.subscribeEdit.savePathHint')"
                  prepend-inner-icon="mdi-folder"
                >
                  <template #item="{ props: itemProps, item }">
                    <VListItem v-bind="itemProps" :title="item.raw.label" role="option" />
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

      <VWindowItem value="advance">
        <div class="mp-form-sections">
          <section class="mp-form-section">
            <VRow class="mp-form-grid">
              <VCol v-if="!props.isDefault && props.showVersionReleaseGroup" cols="12">
                <VTextField
                  v-model="releaseGroup"
                  :label="t('dialog.subscribeEdit.releaseGroup')"
                  :rules="[optionalRegexValidator]"
                  :hint="t('dialog.subscribeEdit.releaseGroupHint')"
                  prepend-inner-icon="mdi-account-group-outline"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VTextField
                  v-model="includeModel"
                  :label="t('dialog.subscribeEdit.include')"
                  :rules="[optionalRegexValidator]"
                  :hint="t('dialog.subscribeEdit.includeHint')"
                  prepend-inner-icon="mdi-plus-circle-outline"
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VTextField
                  v-model="excludeModel"
                  :label="t('dialog.subscribeEdit.exclude')"
                  :rules="[optionalRegexValidator]"
                  :hint="t('dialog.subscribeEdit.excludeHint')"
                  prepend-inner-icon="mdi-minus-circle-outline"
                />
              </VCol>
              <VCol cols="12">
                <VAutocomplete
                  v-model="filterGroupsModel"
                  :items="props.filterRuleGroupOptions"
                  chips
                  multiple
                  clearable
                  :label="t('dialog.subscribeEdit.filterGroups')"
                  :hint="t('dialog.subscribeEdit.filterGroupsHint')"
                  prepend-inner-icon="mdi-filter"
                />
              </VCol>
              <VCol v-if="!props.isDefault && props.form.type === '电视剧'" cols="12" sm="6">
                <VAutocomplete
                  v-model="episodeGroupModel"
                  :items="props.episodeGroupOptions"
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
                  :items="props.seasonOptions"
                  :label="t('dialog.subscribeEdit.season')"
                  :hint="t('dialog.subscribeEdit.seasonHint')"
                  prepend-inner-icon="mdi-calendar"
                />
              </VCol>
              <VCol v-if="!props.isDefault" cols="12">
                <VTextarea
                  v-model="customWordsModel"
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
</style>
