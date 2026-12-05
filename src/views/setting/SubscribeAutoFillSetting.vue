<script lang="ts" setup>
import { useToast } from 'vue-toastification'
import { useDisplay } from 'vuetify'
import VDialogCloseBtn from '@/@core/components/DialogCloseBtn.vue'
import api, { getApiErrorMessage } from '@/api'
import { effectOptions, qualityOptions, resolutionOptions } from '@/api/constants'
import type { CategoryConfig } from '@/api/types'
import { useI18n } from '@/composables/useChineseText'
import { useConfirm } from '@/composables/useConfirm'
import { useSubscribeFormOptions, useSubscribeFormOptionsRevision } from '@/composables/useSubscribeFormOptions'
import { filterDownloadDirectoryOption, toDownloadDirectoryValue } from '@/utils/downloadDirectory'
import {
  createOptionalRegexValidator,
  normalizeSubscribeSiteIds,
  normalizeSubscribeStringList,
} from '@/utils/subscribeNormalize'

/** 二级分类订阅规则，字段与后端 SUBSCRIBE_CATEGORY_RULE_FIELDS 对应 */
interface CategoryRule {
  id: string
  enabled: boolean
  type: '电影' | '电视剧'
  categories: string[]
  resolution?: string
  quality?: string
  effect?: string
  include?: string
  exclude?: string
  sites?: number[]
  filter_groups?: string[]
  downloader?: string
  save_path?: string
}

/** 系统设置接口响应 */
interface SettingResponse<T> {
  success?: boolean
  message?: string
  data?: { value?: T }
}

const props = defineProps({
  // 所在设置页是否处于激活状态，切回时重新加载
  active: { type: Boolean, default: true },
})

const { t } = useI18n()
const $toast = useToast()
const display = useDisplay()
const createConfirm = useConfirm()

const rules = ref<CategoryRule[]>([])
const backfillFields = ref<string[]>([])

const savingDraft = ref(false)
const deletingDraft = ref(false)
const savingBackfill = ref(false)
const savingToggle = ref(false)

const categoryConfig = ref<CategoryConfig>({})
const categoryConfigLoaded = ref(false)
const {
  downloaderOptions,
  downloadersLoaded,
  filterRuleGroupOptions,
  filterRuleGroupsLoaded,
  getSiteLabel,
  getSiteSelectOptions,
  loadFormOptions,
  targetDirectoryOptions: targetDirectories,
} = useSubscribeFormOptions({ siteSource: 'rss' })
const optionsRevision = useSubscribeFormOptionsRevision()

const draftFormRef = ref()

function cloneRules(list: CategoryRule[]): CategoryRule[] {
  return JSON.parse(JSON.stringify(list)) as CategoryRule[]
}

/** 校验可选正则表达式，防止非法正则写入分类规则导致运行时静默失效 */
const optionalRegexValidator = createOptionalRegexValidator(t('setting.subscribe.autoFill.invalidRegex'))

const cancelLabel = computed(() => {
  const label = t('common.cancel')
  return label === 'common.cancel' ? '取消' : label
})

const typeOptions = computed(() => [
  { title: t('mediaType.movie'), value: '电影' },
  { title: t('mediaType.tv'), value: '电视剧' },
])

const backfillOptions = computed(() => [
  { title: t('setting.subscribe.autoFill.fieldResolution'), value: 'resolution' },
  { title: t('setting.subscribe.autoFill.fieldQuality'), value: 'quality' },
  { title: t('setting.subscribe.autoFill.fieldEffect'), value: 'effect' },
  { title: t('setting.subscribe.autoFill.fieldWebSource'), value: 'web_source' },
  { title: t('setting.subscribe.autoFill.fieldReleaseGroup'), value: 'include' },
  { title: t('setting.subscribe.autoFill.fieldSite'), value: 'sites' },
])

function bindDraftSelectField(field: 'resolution' | 'quality' | 'effect' | 'downloader') {
  return computed<string | undefined>({
    get: () => {
      const raw = draft.value?.[field]
      if (typeof raw !== 'string') return undefined
      const trimmed = raw.trim()
      return trimmed || undefined
    },
    set: value => {
      if (!draft.value) return
      const trimmed = typeof value === 'string' ? value.trim() : ''
      draft.value[field] = trimmed || undefined
    },
  })
}

const draftResolutionModel = bindDraftSelectField('resolution')
const draftQualityModel = bindDraftSelectField('quality')
const draftEffectModel = bindDraftSelectField('effect')
const draftDownloaderModel = bindDraftSelectField('downloader')

const draftCategoriesModel = computed<string[]>({
  get: () => normalizeSubscribeStringList(draft.value?.categories),
  set: value => {
    if (!draft.value) return
    draft.value.categories = normalizeSubscribeStringList(value)
  },
})

const draftSitesModel = computed<number[]>({
  get: () => normalizeSubscribeSiteIds(draft.value?.sites),
  set: value => {
    if (!draft.value) return
    draft.value.sites = normalizeSubscribeSiteIds(value)
  },
})

const draftFilterGroupsModel = computed<string[]>({
  get: () => normalizeSubscribeStringList(draft.value?.filter_groups),
  set: value => {
    if (!draft.value) return
    draft.value.filter_groups = normalizeSubscribeStringList(value)
  },
})

const siteOptions = computed(() =>
  getSiteSelectOptions(draftSitesModel.value, id => t('setting.subscribe.autoFill.inactiveSite', { id })),
)

function appendUnknownOption(
  options: readonly { title: string; value: string }[],
  currentValue: string | null | undefined,
): { title: string; value: string }[] {
  const normalized = (currentValue ?? '').trim()
  if (!normalized || options.some(option => option.value === normalized)) {
    return [...options]
  }
  return [...options, { title: `${normalized}（自定义）`, value: normalized }]
}

function appendUnknownMultiOptions(
  options: readonly { title: string; value: string }[],
  selectedValues: readonly unknown[] | null | undefined,
  markUnknown: boolean,
): { title: string; value: string }[] {
  const known = new Set(options.map(option => option.value))
  const extra: { title: string; value: string }[] = []
  for (const normalized of normalizeSubscribeStringList(selectedValues)) {
    if (known.has(normalized)) continue
    known.add(normalized)
    extra.push({ title: markUnknown ? `${normalized}（已失效）` : normalized, value: normalized })
  }
  return [...options, ...extra]
}

const resolvedResolutionOptions = computed(() =>
  appendUnknownOption(resolutionOptions.value, draftResolutionModel.value),
)
const resolvedQualityOptions = computed(() => appendUnknownOption(qualityOptions.value, draftQualityModel.value))
const resolvedEffectOptions = computed(() => appendUnknownOption(effectOptions.value, draftEffectModel.value))
const resolvedDownloaderOptions = computed(() =>
  appendUnknownOption(downloaderOptions.value, draftDownloaderModel.value),
)
const resolvedFilterRuleGroupOptions = computed(() =>
  appendUnknownMultiOptions(filterRuleGroupOptions.value, draftFilterGroupsModel.value, filterRuleGroupsLoaded.value),
)
const resolvedCategoryOptions = computed(() => {
  if (!draft.value) return []
  const baseOptions = categoryOptions(draft.value.type).map(category => ({ title: category, value: category }))
  return appendUnknownMultiOptions(baseOptions, draftCategoriesModel.value, categoryConfigLoaded.value)
})

// 保存路径组合输入绑定：统一归一并去除首尾空白
const draftSavePathModel = computed({
  get: () => draft.value?.save_path ?? null,
  set: (value: unknown) => {
    if (!draft.value) return
    const normalized = toDownloadDirectoryValue(value)
    const trimmed = normalized?.trim() ?? ''
    draft.value.save_path = trimmed || undefined
  },
})

/** 当前媒体类型可选的二级分类 */
function categoryOptions(type: CategoryRule['type']): string[] {
  return Object.keys((type === '电影' ? categoryConfig.value.movie : categoryConfig.value.tv) ?? {})
}

/** 同一类型下被多条规则使用的分类：只有排在前面的规则生效 */
const shadowedCategories = computed(() => {
  const seen = new Set<string>()
  const shadowed = new Map<string, string[]>()
  for (const rule of rules.value) {
    if (!rule.enabled) continue
    for (const category of rule.categories) {
      const key = `${rule.type}:${category}`
      if (seen.has(key)) shadowed.set(rule.id, [...(shadowed.get(rule.id) ?? []), category])
      seen.add(key)
    }
  }
  return shadowed
})

/** 格式化规则卡片标题中的二级分类，对已从分类配置移除的旧分类显式标注「（已失效）」。 */
function formatRuleCategories(rule: CategoryRule): string {
  const validCategories = new Set(categoryOptions(rule.type))
  return normalizeSubscribeStringList(rule.categories)
    .map(category =>
      categoryConfigLoaded.value && !validCategories.has(category) ? `${category}（已失效）` : category,
    )
    .join('、')
}

/** 规则卡片上展示的覆盖项（同步标注非标准枚举「（自定义）」与失效规则组「（已失效）」）。 */
function ruleTags(rule: CategoryRule): string[] {
  const labelOf = (options: { title: string; value: string }[], rawValue?: string) => {
    const trimmed = typeof rawValue === 'string' ? rawValue.trim() : ''
    if (!trimmed) return ''
    return options.find(option => option.value === trimmed)?.title ?? `${trimmed}（自定义）`
  }
  const tags: string[] = []
  const resolutionTag = labelOf(resolutionOptions.value, rule.resolution)
  if (resolutionTag) tags.push(resolutionTag)
  const qualityTag = labelOf(qualityOptions.value, rule.quality)
  if (qualityTag) tags.push(qualityTag)
  const effectTag = labelOf(effectOptions.value, rule.effect)
  if (effectTag) tags.push(effectTag)
  const includeText = typeof rule.include === 'string' ? rule.include.trim() : ''
  if (includeText) tags.push(`${t('setting.subscribe.autoFill.include')} ${includeText}`)
  const excludeText = typeof rule.exclude === 'string' ? rule.exclude.trim() : ''
  if (excludeText) tags.push(`${t('setting.subscribe.autoFill.exclude')} ${excludeText}`)
  for (const id of normalizeSubscribeSiteIds(rule.sites)) {
    const siteLabel = getSiteLabel(id, siteId => t('setting.subscribe.autoFill.inactiveSite', { id: siteId }))
    if (siteLabel) tags.push(siteLabel)
  }
  const knownFilterGroups = new Set(filterRuleGroupOptions.value.map(option => option.value))
  for (const group of normalizeSubscribeStringList(rule.filter_groups)) {
    tags.push(filterRuleGroupsLoaded.value && !knownFilterGroups.has(group) ? `${group}（已失效）` : group)
  }
  const downloaderText = typeof rule.downloader === 'string' ? rule.downloader.trim() : ''
  if (downloaderText) {
    const knownDownloaders = new Set(downloaderOptions.value.map(option => option.value).filter(Boolean))
    tags.push(
      downloadersLoaded.value && !knownDownloaders.has(downloaderText) ? `${downloaderText}（自定义）` : downloaderText,
    )
  }
  if (rule.save_path?.trim()) tags.push(rule.save_path.trim())
  return tags
}

function newRuleId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

/** 归一化字符串、站点与数组字段并去掉空值，只保存实际设置的覆盖项。 */
function serializeRule(rule: CategoryRule): Record<string, unknown> {
  const entries: Array<[string, unknown]> = []
  for (const [key, rawValue] of Object.entries(rule)) {
    let value: unknown = rawValue
    if (key === 'sites') {
      value = normalizeSubscribeSiteIds(rawValue)
    } else if (key === 'filter_groups' || key === 'categories') {
      value = normalizeSubscribeStringList(rawValue)
    } else if (
      typeof rawValue === 'string' &&
      (key === 'save_path' ||
        key === 'include' ||
        key === 'exclude' ||
        key === 'resolution' ||
        key === 'quality' ||
        key === 'effect' ||
        key === 'downloader')
    ) {
      value = rawValue.trim()
    }
    if (Array.isArray(value) ? value.length > 0 : value !== '' && value != null) {
      entries.push([key, value])
    }
  }
  return Object.fromEntries(entries)
}

// ===== 加载与保存 =====
async function loadSettings() {
  try {
    const [ruleResult, backfillResult] = (await Promise.all([
      api.get('system/setting/SubscribeCategoryRules'),
      api.get('system/setting/SubscribeDownloadBackfill'),
    ])) as [SettingResponse<Partial<CategoryRule>[]>, SettingResponse<string[]>]
    rules.value = (ruleResult.data?.value ?? []).map(rule => ({
      enabled: true,
      type: '电视剧',
      categories: [],
      ...rule,
      id: rule.id || newRuleId(),
    })) as CategoryRule[]
    backfillFields.value = backfillResult.data?.value ?? []
  } catch (error) {
    console.error(error)
  }
}

async function loadOptions() {
  await Promise.all([
    api
      .get('media/category/config')
      .then(res => {
        categoryConfig.value = (res as { data?: CategoryConfig })?.data ?? {}
        categoryConfigLoaded.value = true
      })
      .catch(error => console.error(error)),
    loadFormOptions({ force: true }),
  ])
}

/** 即时保存一项设置，失败时透传错误提示 */
async function persist(key: string, value: unknown): Promise<boolean> {
  try {
    const result = (await api.post(`system/setting/${key}`, value)) as SettingResponse<unknown>
    if (result?.success) return true
    $toast.error(result?.message || t('setting.subscribe.settingsSaveFailed'))
    return false
  } catch (error) {
    console.error(error)
    $toast.error(getApiErrorMessage(error) || t('setting.subscribe.settingsSaveFailed'))
    return false
  }
}

function saveRules(targetRules: CategoryRule[] = rules.value) {
  return persist('SubscribeCategoryRules', targetRules.map(serializeRule))
}

async function saveBackfill(fields: string[]) {
  if (savingBackfill.value) return false
  const previousFields = [...backfillFields.value]
  backfillFields.value = fields
  savingBackfill.value = true
  try {
    const ok = await persist('SubscribeDownloadBackfill', fields)
    if (!ok) {
      backfillFields.value = previousFields
    }
    return ok
  } finally {
    savingBackfill.value = false
  }
}

function toggleBackfillField(field: string) {
  if (savingBackfill.value) return
  const next = backfillFields.value.includes(field)
    ? backfillFields.value.filter(item => item !== field)
    : [...backfillFields.value, field]
  void saveBackfill(next)
}

async function toggleRule(rule: CategoryRule, enabled: boolean | null) {
  if (savingToggle.value || savingDraft.value || deletingDraft.value) return
  const previousEnabled = rule.enabled
  rule.enabled = Boolean(enabled)
  savingToggle.value = true
  try {
    const ok = await saveRules()
    if (!ok) {
      rule.enabled = previousEnabled
    }
  } finally {
    savingToggle.value = false
  }
}

// ===== 编辑对话框 =====
const dialogVisible = ref(false)
// 编辑中的规则副本；确定后才写回列表，取消不影响原规则
const draft = ref<CategoryRule | null>(null)
const draftIndex = ref(-1)

function openRule(index: number) {
  draftIndex.value = index
  draft.value = JSON.parse(JSON.stringify(rules.value[index])) as CategoryRule
  dialogVisible.value = true
}

function openNewRule() {
  draftIndex.value = -1
  draft.value = { id: newRuleId(), enabled: true, type: '电视剧', categories: [] }
  dialogVisible.value = true
}

/** 切换媒体类型时清掉不属于新类型的分类 */
function onDraftTypeChange() {
  if (!draft.value) return
  const available = categoryOptions(draft.value.type)
  draft.value.categories = draft.value.categories.filter(category => available.includes(category))
}

async function confirmDraft() {
  if (!draft.value || savingDraft.value || deletingDraft.value) return
  if (!draftCategoriesModel.value.length) {
    $toast.error(t('setting.subscribe.autoFill.categoryRequired'))
    return
  }
  const { valid } = (await draftFormRef.value?.validate()) || { valid: true }
  if (
    !valid ||
    optionalRegexValidator(draft.value.include) !== true ||
    optionalRegexValidator(draft.value.exclude) !== true
  ) {
    return
  }
  const normalizedDraft: CategoryRule = {
    ...(JSON.parse(JSON.stringify(draft.value)) as CategoryRule),
    categories: normalizeSubscribeStringList(draft.value.categories),
    sites: normalizeSubscribeSiteIds(draft.value.sites),
    filter_groups: normalizeSubscribeStringList(draft.value.filter_groups),
    resolution: draft.value.resolution?.trim() || undefined,
    quality: draft.value.quality?.trim() || undefined,
    effect: draft.value.effect?.trim() || undefined,
    downloader: draft.value.downloader?.trim() || undefined,
    include: draft.value.include?.trim() || undefined,
    exclude: draft.value.exclude?.trim() || undefined,
    save_path: draft.value.save_path?.trim() || undefined,
  }
  const nextRules = cloneRules(rules.value)
  if (draftIndex.value >= 0) nextRules.splice(draftIndex.value, 1, normalizedDraft)
  else nextRules.push(normalizedDraft)
  savingDraft.value = true
  try {
    if (await saveRules(nextRules)) {
      rules.value = nextRules
      dialogVisible.value = false
    }
  } finally {
    savingDraft.value = false
  }
}

async function deleteDraft() {
  if (savingDraft.value || deletingDraft.value) return
  if (draftIndex.value < 0) {
    dialogVisible.value = false
    return
  }
  const confirmed = await createConfirm({
    title: t('common.confirm'),
    content: t('setting.subscribe.autoFill.deleteConfirm'),
    confirmText: t('common.delete'),
  })
  if (!confirmed) return
  const nextRules = cloneRules(rules.value)
  nextRules.splice(draftIndex.value, 1)
  deletingDraft.value = true
  try {
    if (await saveRules(nextRules)) {
      rules.value = nextRules
      dialogVisible.value = false
    }
  } finally {
    deletingDraft.value = false
  }
}

/** 调整规则顺序（同一分类以靠前的规则为准），仅在服务端持久化成功后提交本地变更 */
async function moveDraft(offset: number) {
  if (savingDraft.value || deletingDraft.value) return
  const from = draftIndex.value
  const target = from + offset
  if (from < 0 || target < 0 || target >= rules.value.length) return
  const nextRules = cloneRules(rules.value)
  const [rule] = nextRules.splice(from, 1)
  nextRules.splice(target, 0, rule)
  savingDraft.value = true
  try {
    if (await saveRules(nextRules)) {
      rules.value = nextRules
      draftIndex.value = target
    }
  } finally {
    savingDraft.value = false
  }
}

onMounted(() => {
  loadSettings()
  loadOptions()
})

watch(
  () => props.active,
  active => {
    if (active) {
      loadSettings()
      loadOptions()
    }
  },
)

watch(optionsRevision, () => {
  if (props.active) void loadFormOptions({ force: true })
})

defineExpose({
  loadOptions,
})
</script>

<template>
  <VCard class="mp-setting-card">
    <VCardItem>
      <template #prepend>
        <div class="mp-setting-card__icon mp-setting-card__icon--success">
          <VIcon icon="mdi-auto-fix" size="18" />
        </div>
      </template>
      <VCardTitle class="d-flex align-center gap-2">
        <span>{{ t('setting.subscribe.autoFill.title') }}</span>
        <span v-if="rules.length > 0" class="mp-count-pill">{{ rules.length }}</span>
      </VCardTitle>
      <VCardSubtitle>{{ t('setting.subscribe.autoFill.desc') }}</VCardSubtitle>
    </VCardItem>

    <!-- 分类规则 -->
    <VCardText>
      <div class="auto-fill__section-head">
        <span class="auto-fill__section-title">{{ t('setting.subscribe.autoFill.categoryTitle') }}</span>
        <VTooltip :text="t('setting.subscribe.autoFill.categoryHint')" location="top" max-width="320">
          <template #activator="{ props: tip }">
            <VIcon v-bind="tip" icon="mdi-information-outline" size="16" class="auto-fill__info" />
          </template>
        </VTooltip>
      </div>

      <div class="auto-fill__grid">
        <VCard
          v-for="(rule, index) in rules"
          :key="rule.id"
          class="auto-fill__rule app-surface-borderless"
          :class="{ 'auto-fill__rule--disabled': !rule.enabled }"
          variant="flat"
          data-testid="category-rule"
          @click="openRule(index)"
        >
          <div class="auto-fill__rule-top">
            <VChip size="x-small" variant="tonal" :color="rule.type === '电影' ? 'info' : 'primary'" label>
              {{ rule.type === '电影' ? t('mediaType.movie') : t('mediaType.tv') }}
            </VChip>
            <VTooltip
              v-if="shadowedCategories.has(rule.id)"
              :text="
                t('setting.subscribe.autoFill.shadowed', { categories: shadowedCategories.get(rule.id)!.join('、') })
              "
              location="top"
              max-width="280"
            >
              <template #activator="{ props: tip }">
                <VIcon v-bind="tip" icon="mdi-alert-outline" size="16" color="warning" />
              </template>
            </VTooltip>
            <VSpacer />
            <VSwitch
              :model-value="rule.enabled"
              :disabled="savingToggle"
              class="auto-fill__switch"
              density="compact"
              hide-details
              inset
              color="primary"
              @click.stop
              @update:model-value="enabled => toggleRule(rule, enabled)"
            />
          </div>
          <div class="auto-fill__rule-title">{{ formatRuleCategories(rule) }}</div>
          <div class="auto-fill__rule-tags">
            <span v-for="tag in ruleTags(rule)" :key="tag" class="auto-fill__tag">{{ tag }}</span>
            <span v-if="!ruleTags(rule).length" class="auto-fill__tag auto-fill__tag--empty">
              {{ t('setting.subscribe.autoFill.noOverride') }}
            </span>
          </div>
        </VCard>

        <button type="button" class="auto-fill__add" @click="openNewRule">
          <VIcon icon="mdi-plus" size="20" />
          <span>{{ t('setting.subscribe.autoFill.addRule') }}</span>
        </button>
      </div>
    </VCardText>

    <hr class="mp-hairline" />

    <!-- 下载后回填：即时保存 -->
    <VCardText>
      <div class="auto-fill__section-head">
        <span class="auto-fill__section-title">{{ t('setting.subscribe.autoFill.backfillTitle') }}</span>
        <VTooltip :text="t('setting.subscribe.autoFill.backfillHint')" location="top" max-width="320">
          <template #activator="{ props: tip }">
            <VIcon v-bind="tip" icon="mdi-information-outline" size="16" class="auto-fill__info" />
          </template>
        </VTooltip>
      </div>
      <div class="auto-fill__backfill" role="group" :aria-label="t('setting.subscribe.autoFill.backfillTitle')">
        <button
          v-for="option in backfillOptions"
          :key="option.value"
          type="button"
          class="mp-selectable-tile auto-fill__backfill-tile"
          :class="{ 'is-selected': backfillFields.includes(option.value) }"
          :aria-pressed="backfillFields.includes(option.value)"
          :disabled="savingBackfill"
          @click="toggleBackfillField(option.value)"
        >
          <VIcon
            v-if="backfillFields.includes(option.value)"
            icon="mdi-check"
            size="14"
            class="auto-fill__backfill-check"
          />
          <span>{{ option.title }}</span>
        </button>
      </div>
      <p class="text-caption text-medium-emphasis mt-2 mb-0" data-testid="web-source-include-note">
        {{ t('setting.subscribe.autoFill.webSourceIncludeNote') }}
      </p>
    </VCardText>
  </VCard>

  <!-- 规则编辑对话框（清爽分组排版与底栏） -->
  <VDialog v-model="dialogVisible" scrollable max-width="46rem" :fullscreen="!display.smAndUp.value">
    <VCard v-if="draft" class="auto-fill-dialog">
      <header class="auto-fill-dialog__header">
        <div class="auto-fill-dialog__header-copy">
          <h3 class="auto-fill-dialog__title">
            {{ draftIndex >= 0 ? t('setting.subscribe.autoFill.editRule') : t('setting.subscribe.autoFill.addRule') }}
          </h3>
          <p class="auto-fill-dialog__subtitle">为选中的二级分类自动填充默认订阅过滤与下载配置</p>
        </div>
        <VDialogCloseBtn inner-class="auto-fill-dialog__close flex-shrink-0" @click="dialogVisible = false" />
      </header>

      <VCardText class="auto-fill-dialog__body">
        <VForm
          ref="draftFormRef"
          autocomplete="off"
          data-1p-ignore
          data-lpignore="true"
          data-bwignore="true"
          data-form-type="other"
          class="auto-fill-dialog__form"
          @submit.prevent="() => {}"
        >
          <div class="auto-fill-dialog__group mp-well">
            <div class="auto-fill-dialog__group-title">适用分类</div>
            <VRow>
              <VCol cols="12" sm="4">
                <VSelect
                  v-model="draft.type"
                  name="mp-autofill-type"
                  autocomplete="off"
                  data-1p-ignore
                  data-lpignore="true"
                  data-bwignore="true"
                  data-form-type="other"
                  :items="typeOptions"
                  :label="t('setting.subscribe.autoFill.mediaType')"
                  hide-details="auto"
                  @update:model-value="onDraftTypeChange"
                />
              </VCol>
              <VCol cols="12" sm="8">
                <VAutocomplete
                  v-model="draftCategoriesModel"
                  name="mp-autofill-categories"
                  autocomplete="off"
                  data-1p-ignore
                  data-lpignore="true"
                  data-bwignore="true"
                  data-form-type="other"
                  :items="resolvedCategoryOptions"
                  :label="t('setting.subscribe.autoFill.categories')"
                  hide-details="auto"
                  chips
                  closable-chips
                  multiple
                />
              </VCol>
            </VRow>
          </div>

          <div class="auto-fill-dialog__group mp-well">
            <div class="auto-fill-dialog__group-title">资源规格与过滤条件</div>
            <VRow>
              <VCol cols="12" sm="4">
                <VSelect
                  v-model="draftResolutionModel"
                  name="mp-autofill-resolution"
                  autocomplete="off"
                  data-1p-ignore
                  data-lpignore="true"
                  data-bwignore="true"
                  data-form-type="other"
                  :items="resolvedResolutionOptions"
                  :label="t('setting.subscribe.autoFill.fieldResolution')"
                  hide-details="auto"
                  clearable
                />
              </VCol>
              <VCol cols="12" sm="4">
                <VSelect
                  v-model="draftQualityModel"
                  name="mp-autofill-quality"
                  autocomplete="off"
                  data-1p-ignore
                  data-lpignore="true"
                  data-bwignore="true"
                  data-form-type="other"
                  :items="resolvedQualityOptions"
                  :label="t('setting.subscribe.autoFill.fieldQuality')"
                  hide-details="auto"
                  clearable
                />
              </VCol>
              <VCol cols="12" sm="4">
                <VSelect
                  v-model="draftEffectModel"
                  name="mp-autofill-effect"
                  autocomplete="off"
                  data-1p-ignore
                  data-lpignore="true"
                  data-bwignore="true"
                  data-form-type="other"
                  :items="resolvedEffectOptions"
                  :label="t('setting.subscribe.autoFill.fieldEffect')"
                  hide-details="auto"
                  clearable
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VTextField
                  v-model="draft.include"
                  name="mp-autofill-include"
                  autocomplete="off"
                  data-1p-ignore
                  data-lpignore="true"
                  data-bwignore="true"
                  data-form-type="other"
                  :label="t('setting.subscribe.autoFill.include')"
                  :rules="[optionalRegexValidator]"
                  :placeholder="t('setting.subscribe.autoFill.regexPlaceholder')"
                  hide-details="auto"
                  clearable
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VTextField
                  v-model="draft.exclude"
                  name="mp-autofill-exclude"
                  autocomplete="off"
                  data-1p-ignore
                  data-lpignore="true"
                  data-bwignore="true"
                  data-form-type="other"
                  :label="t('setting.subscribe.autoFill.exclude')"
                  :rules="[optionalRegexValidator]"
                  :placeholder="t('setting.subscribe.autoFill.regexPlaceholder')"
                  hide-details="auto"
                  clearable
                />
              </VCol>
              <VCol cols="12" sm="6">
                <VAutocomplete
                  v-model="draftSitesModel"
                  name="mp-autofill-sites"
                  autocomplete="off"
                  data-1p-ignore
                  data-lpignore="true"
                  data-bwignore="true"
                  data-form-type="other"
                  :items="siteOptions"
                  :label="t('setting.subscribe.autoFill.fieldSite')"
                  hide-details="auto"
                  chips
                  closable-chips
                  multiple
                  clearable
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
                  v-model="draftFilterGroupsModel"
                  name="mp-autofill-filter-groups"
                  autocomplete="off"
                  data-1p-ignore
                  data-lpignore="true"
                  data-bwignore="true"
                  data-form-type="other"
                  :items="resolvedFilterRuleGroupOptions"
                  :label="t('setting.subscribe.autoFill.filterGroups')"
                  hide-details="auto"
                  chips
                  closable-chips
                  multiple
                  clearable
                />
              </VCol>
            </VRow>
          </div>

          <div class="auto-fill-dialog__group mp-well">
            <div class="auto-fill-dialog__group-title">下载目标</div>
            <VRow>
              <VCol cols="12" sm="4">
                <VSelect
                  v-model="draftDownloaderModel"
                  name="mp-autofill-downloader"
                  autocomplete="off"
                  data-1p-ignore
                  data-lpignore="true"
                  data-bwignore="true"
                  data-form-type="other"
                  :items="resolvedDownloaderOptions"
                  :label="t('setting.subscribe.autoFill.downloader')"
                  hide-details="auto"
                  clearable
                />
              </VCol>
              <VCol cols="12" sm="8">
                <VCombobox
                  v-model="draftSavePathModel"
                  name="mp-autofill-save-path"
                  autocomplete="off"
                  data-1p-ignore
                  data-lpignore="true"
                  data-bwignore="true"
                  data-form-type="other"
                  :items="targetDirectories"
                  item-title="title"
                  item-value="value"
                  :custom-filter="filterDownloadDirectoryOption"
                  :label="t('setting.subscribe.autoFill.savePath')"
                  :placeholder="t('setting.subscribe.autoFill.savePathHint')"
                  hide-details="auto"
                  clearable
                >
                  <template #item="{ props: itemProps, item }">
                    <VListItem v-bind="itemProps" :title="item.raw.label" role="option" />
                  </template>
                </VCombobox>
              </VCol>
            </VRow>
          </div>
        </VForm>
      </VCardText>

      <footer class="auto-fill-dialog__footer">
        <div class="auto-fill-dialog__footer-left">
          <template v-if="draftIndex >= 0">
            <VBtn
              color="error"
              variant="tonal"
              size="small"
              icon="mdi-delete-outline"
              class="auto-fill-dialog__icon-btn"
              :loading="deletingDraft"
              :disabled="savingDraft || deletingDraft"
              :aria-label="t('common.delete')"
              @click="deleteDraft"
            />
            <VTooltip :text="t('setting.subscribe.autoFill.moveUp')" location="top">
              <template #activator="{ props: tip }">
                <VBtn
                  v-bind="tip"
                  variant="tonal"
                  color="secondary"
                  size="small"
                  icon="mdi-arrow-up"
                  class="auto-fill-dialog__icon-btn"
                  :disabled="draftIndex === 0 || savingDraft || deletingDraft"
                  :aria-label="t('setting.subscribe.autoFill.moveUp')"
                  @click="moveDraft(-1)"
                />
              </template>
            </VTooltip>
            <VTooltip :text="t('setting.subscribe.autoFill.moveDown')" location="top">
              <template #activator="{ props: tip }">
                <VBtn
                  v-bind="tip"
                  variant="tonal"
                  color="secondary"
                  size="small"
                  icon="mdi-arrow-down"
                  class="auto-fill-dialog__icon-btn"
                  :disabled="draftIndex === rules.length - 1 || savingDraft || deletingDraft"
                  :aria-label="t('setting.subscribe.autoFill.moveDown')"
                  @click="moveDraft(1)"
                />
              </template>
            </VTooltip>
          </template>
        </div>
        <div class="auto-fill-dialog__footer-right">
          <VBtn
            variant="text"
            color="default"
            size="small"
            rounded="lg"
            :disabled="savingDraft || deletingDraft"
            @click="dialogVisible = false"
          >
            {{ cancelLabel }}
          </VBtn>
          <VBtn
            color="primary"
            variant="flat"
            size="small"
            rounded="lg"
            class="px-4"
            :loading="savingDraft"
            :disabled="savingDraft || deletingDraft"
            @click="confirmDraft"
          >
            {{ t('common.confirm') }}
          </VBtn>
        </div>
      </footer>
    </VCard>
  </VDialog>
</template>

<style scoped>
.auto-fill__section-head {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-block-end: 13px;
}

.auto-fill__section-title {
  font-size: 13.5px;
  font-weight: 600;
}

.auto-fill__info {
  cursor: help;
  opacity: 0.5;
}

/* ===== 规则卡片网格 ===== */
.auto-fill__grid {
  display: grid;
  gap: 13px;
  grid-template-columns: repeat(auto-fill, minmax(14.5rem, 1fr));
}

.auto-fill__rule {
  display: flex;
  flex-direction: column;
  padding: 11px 14px;
  border: none !important;
  border-radius: 10px !important;
  background: var(--mp-tile-bg) !important;
  cursor: pointer;
  gap: 5px;
  min-block-size: 76px;
  transition:
    background-color 0.16s var(--mp-motion-ease-standard),
    opacity 0.16s var(--mp-motion-ease-standard);
}

.auto-fill__rule:hover {
  background: var(--mp-tile-hover-bg) !important;
}

.auto-fill__rule--disabled {
  opacity: 0.55;
}

.auto-fill__rule-top {
  display: flex;
  align-items: center;
  gap: 6px;
}

.auto-fill__switch {
  flex: 0 0 auto;
}

.auto-fill__switch :deep(.v-selection-control) {
  min-block-size: auto;
}

.auto-fill__rule-title {
  overflow: hidden;
  font-size: 13.5px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.auto-fill__rule-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.auto-fill__tag {
  overflow: hidden;
  padding: 2px 8px;
  border-radius: 6px;
  background: rgba(var(--v-theme-on-surface), 0.06);
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  font-size: 12px;
  line-height: 1.4;
  max-inline-size: 100%;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.auto-fill__tag--empty {
  background: none;
  padding-inline: 0;
}

/* 添加卡片：轻量浅底入口，与规则卡片同尺寸 */
.auto-fill__add {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 11px 14px;
  border: 1px dashed var(--mp-hairline);
  border-radius: 10px;
  background: var(--mp-surface-recessed);
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  cursor: pointer;
  font-size: 12.5px;
  gap: 4px;
  min-block-size: 76px;
  transition:
    background-color 0.16s var(--mp-motion-ease-standard),
    border-color 0.16s var(--mp-motion-ease-standard),
    color 0.16s var(--mp-motion-ease-standard);
}

.auto-fill__add:hover {
  border-color: var(--mp-tile-selected-border);
  background: var(--mp-tile-selected-bg);
  color: rgb(var(--v-theme-primary));
}

.auto-fill__backfill {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.auto-fill__backfill-tile {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 6px 12px;
  color: rgba(var(--v-theme-on-surface), 0.8);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.3;
}

.auto-fill__backfill-tile.is-selected {
  color: rgb(var(--v-theme-primary));
}

.auto-fill__backfill-check {
  flex-shrink: 0;
}

/* ===== 规则编辑弹窗分组样式 ===== */
.auto-fill-dialog__header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  padding: 15px 21px 12px;
  border-block-end: 1px solid var(--mp-border-subtle);
  gap: 13px;
}

.auto-fill-dialog__title {
  margin: 0;
  color: rgb(var(--v-theme-on-surface));
  font-size: 15.5px;
  font-weight: 600;
  line-height: 1.35;
}

.auto-fill-dialog__subtitle {
  margin: 2px 0 0;
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  font-size: 12px;
  line-height: 1.45;
}

.auto-fill-dialog__close {
  color: rgba(var(--v-theme-on-surface), 0.56) !important;
}

.auto-fill-dialog__body {
  padding: 16px 21px !important;
}

.auto-fill-dialog__form {
  display: flex;
  flex-direction: column;
  gap: 13px;
}

.auto-fill-dialog__group {
  padding: 13px 16px;
}

.auto-fill-dialog__group-title {
  color: rgba(var(--v-theme-on-surface), 0.68);
  font-size: 12px;
  font-weight: 600;
  margin-block-end: 10px;
}

.auto-fill-dialog__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 21px;
  border-block-start: 1px solid var(--mp-border-subtle);
  gap: 13px;
}

.auto-fill-dialog__footer-left,
.auto-fill-dialog__footer-right {
  display: flex;
  align-items: center;
  gap: 6px;
}

.auto-fill-dialog__icon-btn {
  border-radius: 7px !important;
  block-size: 30px !important;
  inline-size: 30px !important;
}

@media (width <= 600px) {
  .auto-fill__grid {
    gap: 10px;
    grid-template-columns: minmax(0, 1fr);
  }

  .auto-fill__rule,
  .auto-fill__add {
    min-block-size: 64px;
    padding: 10px 12px;
  }

  .auto-fill-dialog__header {
    padding: 12px 14px 10px;
    gap: 10px;
  }

  .auto-fill-dialog__title {
    font-size: 14.5px;
  }

  .auto-fill-dialog__subtitle {
    font-size: 11.5px;
    overflow-wrap: anywhere;
    word-break: normal;
  }

  .auto-fill-dialog__body {
    padding: 12px 14px !important;
  }

  .auto-fill-dialog__group {
    padding: 11px 12px;
  }

  .auto-fill__tag {
    overflow: visible;
    overflow-wrap: anywhere;
    text-overflow: clip;
    white-space: normal;
  }

  /* 窄屏单列全宽并允许长文本与 chip 折行，避免截断「（自定义）」「（已失效）」「#999」等关键后缀 */
  .auto-fill-dialog__form :deep(.app-responsive-input--field) {
    --app-responsive-input-value-alignment: start;

    align-items: start;
    grid-template-columns: minmax(0, 1fr);
    min-block-size: auto;
    padding-block: 0.625rem;
    row-gap: 0.375rem;
  }

  .auto-fill-dialog__form :deep(.app-responsive-input--field .app-responsive-input__control) {
    inline-size: 100%;
  }

  .auto-fill-dialog__form :deep(.app-responsive-input--field .v-field) {
    background-color: rgba(var(--v-theme-on-surface), 0.04);
  }

  .auto-fill-dialog__form :deep(.app-responsive-input--field .v-field__input) {
    min-block-size: 2.5rem;
    overflow: visible;
    flex-wrap: wrap;
    padding: 0.4375rem 0.625rem;
  }

  .auto-fill-dialog__form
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

  .auto-fill-dialog__form :deep(.app-responsive-input--field .v-chip) {
    block-size: auto;
    max-inline-size: 100%;
    min-block-size: 24px;
    padding-block: 2px;
  }

  .auto-fill-dialog__form :deep(.app-responsive-input--field .v-chip__content) {
    overflow: visible;
    line-height: 1.35;
    overflow-wrap: anywhere;
    text-overflow: clip;
    white-space: normal;
  }

  .auto-fill-dialog__footer {
    flex-wrap: wrap;
    gap: 8px;
    padding: 10px 14px calc(10px + env(safe-area-inset-bottom, 0px));
  }
}
</style>
