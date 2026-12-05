<script setup lang="ts">
import api from '@/api'
import type { CustomRule, FilterRuleGroup, Site } from '@/api/types'
import { useI18n } from '@/composables/useChineseText'
import {
  clearStoredSearchSelection,
  decodeSearchRuleGroupsParam,
  encodeSearchRuleGroupsParam,
  loadStoredSearchSelection,
  normalizeSearchMediaType,
  saveStoredSearchSelection,
  type SearchRuleMode,
} from '@/composables/useSearchSelection'
import { useDisplay } from 'vuetify'

const { t } = useI18n()
const display = useDisplay()

const props = defineProps({
  sites: {
    type: Array as PropType<Site[]>,
    required: true,
  },
  selected: Array as PropType<number[]>,
  mediaType: {
    type: String,
    default: '',
  },
  initialRuleGroupsParam: {
    type: String,
    default: undefined,
  },
})

const emit = defineEmits(['close', 'search', 'reload'])

// 当前分页：站点 / 过滤规则
const activeTab = ref<'sites' | 'rules'>('sites')

// 站点选中状态
const selectedSites = ref<number[]>([])

// 规则数据与加载态
const ruleGroups = ref<FilterRuleGroup[]>([])
const customRules = ref<CustomRule[]>([])
const defaultSearchRuleGroups = ref<string[]>([])
const rulesLoading = ref(false)
const rulesLoaded = ref(false)

// 规则选择状态（默认遵循系统原本规则，临时切换默认仅本次生效）
const ruleMode = ref<SearchRuleMode>('default')
const selectedRuleGroups = ref<string[]>([])
const selectedCustomRules = ref<string[]>([])
const rememberRules = ref(false)
const ruleFilter = ref('')

// 记录是否存在本地记忆，用于决定站点初始值与恢复默认按钮状态
const storedSelection = ref(loadStoredSearchSelection())

const normalizedMediaType = computed(() => normalizeSearchMediaType(props.mediaType))

function normalizeSelectedSites(selectedSiteIds: number[] = []) {
  const availableSiteIds = new Set(props.sites.map((site: Site) => site.id))
  const normalizedSiteIds: number[] = []

  selectedSiteIds.forEach(siteId => {
    if (availableSiteIds.has(siteId) && !normalizedSiteIds.includes(siteId)) {
      normalizedSiteIds.push(siteId)
    }
  })

  return normalizedSiteIds
}

function normalizeSelectedRuleGroups(names: string[] = []) {
  if (!rulesLoaded.value) return [...new Set(names.filter(Boolean))]
  const availableNames = new Set(ruleGroups.value.map(group => group.name).filter(Boolean))
  return [...new Set(names.filter(name => availableNames.has(name)))]
}

function normalizeSelectedCustomRules(ids: string[] = []) {
  if (!rulesLoaded.value) return [...new Set(ids.filter(Boolean))]
  const availableIds = new Set(customRules.value.map(rule => rule.id).filter(Boolean))
  return [...new Set(ids.filter(id => availableIds.has(id)))]
}

function initRuleSelection() {
  if (props.initialRuleGroupsParam !== undefined) {
    const decoded = decodeSearchRuleGroupsParam(props.initialRuleGroupsParam)
    ruleMode.value = decoded.ruleMode
    selectedRuleGroups.value = normalizeSelectedRuleGroups(decoded.ruleGroups)
    selectedCustomRules.value = normalizeSelectedCustomRules(decoded.customRules)
    rememberRules.value = false
    return
  }

  const stored = storedSelection.value
  if (!stored || stored.rememberRules === false) {
    ruleMode.value = 'default'
    selectedRuleGroups.value = []
    selectedCustomRules.value = []
    rememberRules.value = false
    return
  }

  ruleMode.value = stored.ruleMode
  selectedRuleGroups.value = normalizeSelectedRuleGroups(stored.ruleGroups)
  selectedCustomRules.value = normalizeSelectedCustomRules(stored.customRules)
  rememberRules.value = stored.ruleMode !== 'default'
}

initRuleSelection()

watch(
  [() => props.selected, () => props.sites],
  ([defaultSelected]) => {
    // 若由结果页传入显式规则上下文，优先采用传入站点，不强行覆盖
    const storedSites = props.initialRuleGroupsParam !== undefined ? undefined : storedSelection.value?.sites
    const sourceSites = storedSites && storedSites.length > 0 ? storedSites : defaultSelected || []
    const normalized = normalizeSelectedSites(sourceSites)
    // 若记住的站点均已失效，回退到系统默认站点
    selectedSites.value =
      normalized.length > 0 || !storedSites?.length ? normalized : normalizeSelectedSites(defaultSelected || [])
  },
  { immediate: true },
)

async function loadRuleSettings() {
  rulesLoading.value = true
  try {
    const [groupsRes, customRes, defaultRes] = await Promise.allSettled([
      api.get('system/setting/public/UserFilterRuleGroups'),
      api.get('system/setting/public/CustomFilterRules'),
      api.get('system/setting/public/SearchFilterRuleGroups'),
    ])

    if (groupsRes.status === 'fulfilled') {
      const val = (groupsRes.value as { data?: { value?: FilterRuleGroup[] } })?.data?.value
      ruleGroups.value = Array.isArray(val) ? val.filter(item => Boolean(item?.name)) : []
    }
    if (customRes.status === 'fulfilled') {
      const val = (customRes.value as { data?: { value?: CustomRule[] } })?.data?.value
      customRules.value = Array.isArray(val) ? val.filter(item => Boolean(item?.id)) : []
    }
    if (defaultRes.status === 'fulfilled') {
      const val = (defaultRes.value as { data?: { value?: string[] } })?.data?.value
      defaultSearchRuleGroups.value = Array.isArray(val) ? val.filter(Boolean) : []
    }
  } finally {
    rulesLoaded.value = true
    rulesLoading.value = false
    selectedRuleGroups.value = normalizeSelectedRuleGroups(selectedRuleGroups.value)
    selectedCustomRules.value = normalizeSelectedCustomRules(selectedCustomRules.value)
  }
}

onMounted(() => {
  void loadRuleSettings()
})

// 站点选择操作
const checkAllText = computed(() => {
  return selectedSites.value.length < props.sites.length
    ? t('dialog.searchSite.selectAll')
    : t('dialog.searchSite.deselectAll')
})

const checkAllSitesorNot = () => {
  if (selectedSites.value.length < props.sites.length) {
    selectedSites.value = props.sites.map((item: Site) => item.id)
  } else {
    selectedSites.value = []
  }
}

function toggleSiteSelection(siteId: number) {
  const index = selectedSites.value.indexOf(siteId)
  if (index === -1) {
    selectedSites.value.push(siteId)
  } else {
    selectedSites.value.splice(index, 1)
  }
}

function isRuleGroupMismatched(group: FilterRuleGroup): boolean {
  const targetType = normalizedMediaType.value
  if (!targetType || !group.media_type) return false
  return normalizeSearchMediaType(group.media_type) !== targetType
}

function getRuleGroupRelevanceRank(group: FilterRuleGroup): number {
  const targetType = normalizedMediaType.value
  const groupType = normalizeSearchMediaType(group.media_type)
  const isDefault = defaultSearchRuleGroups.value.includes(group.name)

  if (targetType) {
    if (groupType === targetType) return isDefault ? 0 : 1
    if (!groupType) return isDefault ? 2 : 3
    return 4
  }
  return isDefault ? 0 : 1
}

// 规则组按媒体类型适用性与默认组优先排序
const sortedRuleGroups = computed(() => {
  return [...ruleGroups.value].sort((a, b) => getRuleGroupRelevanceRank(a) - getRuleGroupRelevanceRank(b))
})

// 站点页内联快捷条展示的高频适用规则组（最多 4 项，避免拥挤）
const quickRuleGroups = computed(() => {
  return sortedRuleGroups.value.filter(group => !isRuleGroupMismatched(group)).slice(0, 4)
})

// 规则筛选与选择操作
const filteredRuleGroups = computed(() => {
  const keyword = ruleFilter.value.trim().toLowerCase()
  if (!keyword) return sortedRuleGroups.value
  return sortedRuleGroups.value.filter(
    group =>
      group.name?.toLowerCase().includes(keyword) ||
      group.media_type?.toLowerCase().includes(keyword) ||
      group.category?.toLowerCase().includes(keyword),
  )
})

const filteredCustomRules = computed(() => {
  const keyword = ruleFilter.value.trim().toLowerCase()
  if (!keyword) return customRules.value
  return customRules.value.filter(
    rule => rule.name?.toLowerCase().includes(keyword) || rule.id?.toLowerCase().includes(keyword),
  )
})

const customSelectedCount = computed(() => selectedRuleGroups.value.length + selectedCustomRules.value.length)

// 按后端实际串行过滤顺序（规则组 → 单条自定义规则）计算 1-based 执行序号
const ruleOrderMap = computed(() => {
  const order = new Map<string, number>()
  let seq = 1
  selectedRuleGroups.value.forEach(name => {
    order.set(`group:${name}`, seq++)
  })
  selectedCustomRules.value.forEach(id => {
    order.set(`rule:${id}`, seq++)
  })
  return order
})

const applicableDefaultRuleGroups = computed(() => {
  const availableNames = new Set(ruleGroups.value.map(group => group.name))
  return defaultSearchRuleGroups.value.filter(name => availableNames.has(name))
})

const canLoadDefaultRules = computed(() => {
  if (applicableDefaultRuleGroups.value.length === 0) return false
  return applicableDefaultRuleGroups.value.some(name => !selectedRuleGroups.value.includes(name))
})

function setRuleMode(mode: SearchRuleMode) {
  ruleMode.value = mode
  if (mode === 'default') {
    rememberRules.value = false
  }
}

function toggleRuleGroup(groupName: string) {
  const index = selectedRuleGroups.value.indexOf(groupName)
  if (index === -1) {
    selectedRuleGroups.value.push(groupName)
  } else {
    selectedRuleGroups.value.splice(index, 1)
  }
}

function toggleQuickRuleGroup(groupName: string) {
  if (ruleMode.value !== 'custom') {
    ruleMode.value = 'custom'
    selectedRuleGroups.value = [groupName]
    selectedCustomRules.value = []
    return
  }
  toggleRuleGroup(groupName)
  if (selectedRuleGroups.value.length === 0 && selectedCustomRules.value.length === 0) {
    ruleMode.value = 'default'
    rememberRules.value = false
  }
}

function toggleCustomRule(ruleId: string) {
  const index = selectedCustomRules.value.indexOf(ruleId)
  if (index === -1) {
    selectedCustomRules.value.push(ruleId)
  } else {
    selectedCustomRules.value.splice(index, 1)
  }
}

function loadDefaultRulesIntoCustom() {
  ruleMode.value = 'custom'
  applicableDefaultRuleGroups.value.forEach(name => {
    if (!selectedRuleGroups.value.includes(name)) {
      selectedRuleGroups.value.push(name)
    }
  })
}

function clearCustomRuleSelection() {
  selectedRuleGroups.value = []
  selectedCustomRules.value = []
}

// 规则页标签徽标
const rulesTabBadge = computed(() => {
  if (ruleMode.value === 'none') return t('dialog.searchSite.summaryNoFilter')
  if (ruleMode.value === 'custom' && customSelectedCount.value > 0) {
    return `${customSelectedCount.value}`
  }
  return t('dialog.searchSite.summaryDefaultRule')
})

// 底栏极简摘要
const ruleSummaryText = computed(() => {
  if (ruleMode.value === 'none') return t('dialog.searchSite.summaryNoFilter')
  if (ruleMode.value === 'custom' && customSelectedCount.value > 0) {
    return t('dialog.searchSite.summaryCustomRules', { count: customSelectedCount.value })
  }
  return t('dialog.searchSite.summaryDefaultRule')
})

const showRememberToggle = computed(() => {
  return ruleMode.value === 'none' || (ruleMode.value === 'custom' && customSelectedCount.value > 0)
})

// 是否与系统默认状态有差异，决定是否展示「恢复默认」
const isCustomized = computed(() => {
  if (ruleMode.value !== 'default') return true
  if (storedSelection.value?.rememberRules && storedSelection.value.ruleMode !== 'default') return true
  const defaultSites = normalizeSelectedSites(props.selected || [])
  const currentSites = normalizeSelectedSites(selectedSites.value)
  if (defaultSites.length !== currentSites.length) return true
  return defaultSites.some(id => !currentSites.includes(id))
})

function restoreDefaults() {
  clearStoredSearchSelection()
  storedSelection.value = null
  selectedSites.value = normalizeSelectedSites(props.selected || [])
  ruleMode.value = 'default'
  selectedRuleGroups.value = []
  selectedCustomRules.value = []
  rememberRules.value = false
  ruleFilter.value = ''
}

function confirmSearch() {
  const normalizedSites = normalizeSelectedSites(selectedSites.value)
  const normalizedGroups = normalizeSelectedRuleGroups(selectedRuleGroups.value)
  const normalizedCustom = normalizeSelectedCustomRules(selectedCustomRules.value)
  const effectiveMode: SearchRuleMode =
    ruleMode.value === 'custom' && normalizedGroups.length + normalizedCustom.length === 0 ? 'default' : ruleMode.value

  // 仅当用户显式勾选「记住规则」或主动切回默认清除旧记忆时，才持久化规则偏好；否则仅本次覆盖，不污染日常默认。
  const shouldPersistRules = effectiveMode === 'default' || rememberRules.value

  saveStoredSearchSelection({
    sites: normalizedSites,
    ruleMode: effectiveMode,
    ruleGroups: normalizedGroups,
    customRules: normalizedCustom,
    rememberRules: shouldPersistRules,
  })

  const ruleGroupsParam = encodeSearchRuleGroupsParam({
    ruleMode: effectiveMode,
    ruleGroups: normalizedGroups,
    customRules: normalizedCustom,
  })

  emit('search', normalizedSites, ruleGroupsParam)
}
</script>

<template>
  <VDialog scrollable max-width="46rem" :fullscreen="!display.smAndUp.value">
    <VCard class="site-dialog mp-tabbed-dialog">
      <VCardItem class="mp-dialog-header">
        <template #prepend>
          <VIcon icon="mdi-tune-variant" size="20" class="me-2 text-primary" />
        </template>
        <VCardTitle>
          {{ t('dialog.searchSite.title') }}
        </VCardTitle>
      </VCardItem>
      <VDialogCloseBtn @click="emit('close')" />

      <!-- 固定顶部两页分段切换：站点 / 过滤规则 -->
      <div class="mp-tabbed-dialog__tabs">
        <VTabs v-model="activeTab" density="compact" class="mp-segmented-tabs mp-segmented-tabs--block">
          <VTab value="sites" :ripple="false">
            <VIcon icon="mdi-web-check" size="16" class="me-1.5" />
            <span>{{ t('dialog.searchSite.sitesTab') }}</span>
            <span v-if="sites.length > 0" class="mp-tab-badge ms-2">
              {{ selectedSites.length }}/{{ sites.length }}
            </span>
          </VTab>
          <VTab value="rules" :ripple="false">
            <VIcon icon="mdi-filter-variant" size="16" class="me-1.5" />
            <span>{{ t('dialog.searchSite.rulesTab') }}</span>
            <span class="mp-tab-badge ms-2" :class="{ 'mp-tab-badge--warning': ruleMode === 'none' }">
              {{ rulesTabBadge }}
            </span>
          </VTab>
        </VTabs>
      </div>
      <hr class="mp-hairline" />

      <VCardText class="site-dialog__content mp-dialog-body mp-tabbed-dialog__body">
        <!-- Tab 1: 站点选择 -->
        <div v-show="activeTab === 'sites'">
          <!-- 常驻无框规则快捷条：高频场景 1 次点击直达，无需切 Tab -->
          <div class="quick-rule-strip mp-well mb-4">
            <span class="quick-rule-strip__label text-caption text-medium-emphasis">
              {{ t('dialog.searchSite.quickRuleLabel') }}
            </span>
            <div class="mp-pill-strip flex-grow-1">
              <button
                type="button"
                class="quick-rule-pill"
                :class="{ 'is-active': ruleMode === 'default' }"
                :aria-pressed="ruleMode === 'default'"
                @click="setRuleMode('default')"
              >
                {{ t('dialog.searchSite.ruleModeDefault') }}
              </button>
              <button
                type="button"
                class="quick-rule-pill quick-rule-pill--warning"
                :class="{ 'is-active': ruleMode === 'none' }"
                :aria-pressed="ruleMode === 'none'"
                @click="setRuleMode('none')"
              >
                {{ t('dialog.searchSite.ruleModeNone') }}
              </button>
              <button
                v-for="group in quickRuleGroups"
                :key="`quick:${group.name}`"
                type="button"
                class="quick-rule-pill"
                :class="{ 'is-active': ruleMode === 'custom' && selectedRuleGroups.includes(group.name) }"
                :aria-pressed="ruleMode === 'custom' && selectedRuleGroups.includes(group.name)"
                @click="toggleQuickRuleGroup(group.name)"
              >
                {{ group.name }}
              </button>
            </div>
            <VBtn
              size="x-small"
              variant="text"
              color="primary"
              class="quick-rule-strip__more"
              append-icon="mdi-chevron-right"
              @click="activeTab = 'rules'"
            >
              {{ t('dialog.searchSite.moreRules') }}
            </VBtn>
          </div>

          <div v-if="sites.length > 0">
            <div class="d-flex align-center mb-3">
              <VBtn
                color="secondary"
                size="small"
                variant="tonal"
                class="me-3 site-bulk-btn"
                @click="checkAllSitesorNot"
              >
                <VIcon start size="small">
                  {{ selectedSites.length < sites.length ? 'mdi-check-all' : 'mdi-close-circle-outline' }}
                </VIcon>
                {{ checkAllText }}
              </VBtn>
              <div
                class="text-body-2 font-weight-medium site-count-label"
                :class="selectedSites.length > 0 ? 'text-high-emphasis' : 'text-medium-emphasis'"
              >
                {{ t('dialog.searchSite.searchAllSites', { selected: selectedSites.length, total: sites.length }) }}
              </div>
            </div>

            <div class="site-grid">
              <button
                v-for="site in sites"
                :key="site.id"
                type="button"
                :aria-pressed="selectedSites.includes(site.id)"
                :class="[
                  'site-checkbox-wrapper mp-selectable-tile d-flex align-center',
                  {
                    'is-selected': selectedSites.includes(site.id),
                  },
                ]"
                @click="toggleSiteSelection(site.id)"
              >
                <VIcon
                  :icon="selectedSites.includes(site.id) ? 'mdi-check-circle' : 'mdi-checkbox-blank-circle-outline'"
                  :color="selectedSites.includes(site.id) ? 'primary' : 'medium-emphasis'"
                  class="me-2 flex-shrink-0"
                  size="18"
                />
                <span :class="['text-body-2 site-name', { 'font-weight-medium': selectedSites.includes(site.id) }]">
                  {{ site.name }}
                </span>
              </button>
            </div>
          </div>
          <div v-else class="text-center py-8 empty-site-state">
            <div class="search-icon-wrapper mb-4 mx-auto warning">
              <VIcon icon="mdi-alert-circle-outline" size="large" color="warning" />
            </div>
            <div class="text-h6 font-weight-medium mb-2">{{ t('torrent.noMatchingResults') }}</div>
            <div class="text-subtitle-1 text-medium-emphasis mb-4">
              {{ t('site.sitesWillBeShownHere') }}
            </div>
            <VBtn
              color="primary"
              variant="flat"
              size="small"
              class="mt-3"
              prepend-icon="mdi-refresh"
              @click="emit('reload')"
            >
              {{ t('common.retry') }}
            </VBtn>
          </div>
        </div>

        <!-- Tab 2: 过滤规则 -->
        <div v-show="activeTab === 'rules'">
          <!-- 三态模式切换 -->
          <div class="d-flex align-center justify-space-between flex-wrap gap-2 mb-4">
            <div class="mp-segmented" role="radiogroup" :aria-label="t('dialog.searchSite.rulesTab')">
              <button
                type="button"
                class="mp-segmented__btn"
                :class="{ 'is-active': ruleMode === 'default' }"
                :aria-pressed="ruleMode === 'default'"
                @click="setRuleMode('default')"
              >
                {{ t('dialog.searchSite.ruleModeDefault') }}
              </button>
              <button
                type="button"
                class="mp-segmented__btn"
                :class="{ 'is-active': ruleMode === 'custom' }"
                :aria-pressed="ruleMode === 'custom'"
                @click="setRuleMode('custom')"
              >
                {{ t('dialog.searchSite.ruleModeCustom') }}
              </button>
              <button
                type="button"
                class="mp-segmented__btn"
                :class="{ 'is-active': ruleMode === 'none' }"
                :aria-pressed="ruleMode === 'none'"
                @click="setRuleMode('none')"
              >
                {{ t('dialog.searchSite.ruleModeNone') }}
              </button>
            </div>

            <div v-if="ruleMode === 'custom'" class="d-flex align-center gap-1">
              <VBtn
                v-if="canLoadDefaultRules"
                size="small"
                variant="tonal"
                color="primary"
                prepend-icon="mdi-playlist-plus"
                @click="loadDefaultRulesIntoCustom"
              >
                {{ t('dialog.searchSite.loadDefaultRules') }}
              </VBtn>
              <VBtn
                v-if="customSelectedCount > 0"
                size="small"
                variant="text"
                color="medium-emphasis"
                prepend-icon="mdi-close"
                @click="clearCustomRuleSelection"
              >
                {{ t('dialog.searchSite.clearRules') }}
              </VBtn>
            </div>
          </div>

          <!-- 加载态 -->
          <div v-if="rulesLoading" class="d-flex justify-center py-8">
            <VProgressCircular indeterminate size="26" width="2" color="primary" />
          </div>

          <!-- 模式一：默认规则（无边框轻底） -->
          <div v-else-if="ruleMode === 'default'" class="rule-mode-panel mp-well">
            <div class="d-flex align-center mb-2">
              <VIcon icon="mdi-shield-check-outline" size="18" color="primary" class="me-2" />
              <span class="text-body-2 font-weight-medium">{{ t('dialog.searchSite.defaultRuleTitle') }}</span>
            </div>
            <div v-if="defaultSearchRuleGroups.length > 0" class="d-flex flex-wrap gap-2 mt-3">
              <VChip
                v-for="groupName in defaultSearchRuleGroups"
                :key="groupName"
                size="small"
                variant="tonal"
                color="primary"
              >
                {{ groupName }}
              </VChip>
            </div>
            <div v-else class="text-body-2 text-medium-emphasis mt-1">
              {{ t('dialog.searchSite.defaultRuleEmpty') }}
            </div>
          </div>

          <!-- 模式二：不过滤（无边框轻底） -->
          <div v-else-if="ruleMode === 'none'" class="rule-mode-panel mp-well">
            <div class="d-flex align-center mb-2">
              <VIcon icon="mdi-filter-off-outline" size="18" color="warning" class="me-2" />
              <span class="text-body-2 font-weight-medium">{{ t('dialog.searchSite.noFilterTitle') }}</span>
            </div>
            <div class="text-body-2 text-medium-emphasis">
              {{ t('dialog.searchSite.noFilterDesc') }}
            </div>
          </div>

          <!-- 模式三：自定义（支持多选规则组 + 单条自定义规则，显示串行顺序编号） -->
          <div v-else>
            <VTextField
              v-if="ruleGroups.length > 0 || customRules.length > 0"
              v-model="ruleFilter"
              :placeholder="t('dialog.searchSite.ruleFilterPlaceholder')"
              :aria-label="t('dialog.searchSite.ruleFilterPlaceholder')"
              prepend-inner-icon="mdi-magnify"
              density="compact"
              variant="solo-filled"
              flat
              clearable
              hide-details
              class="mb-3 search-inline-field"
            />

            <template v-if="ruleGroups.length === 0 && customRules.length === 0">
              <div class="text-center py-8 text-body-2 text-medium-emphasis">
                {{ t('dialog.searchSite.noRulesConfigured') }}
              </div>
            </template>
            <template v-else-if="filteredRuleGroups.length === 0 && filteredCustomRules.length === 0">
              <div class="text-center py-8 text-body-2 text-medium-emphasis">
                {{ t('dialog.searchSite.noMatchingRules') }}
              </div>
            </template>
            <template v-else>
              <!-- 优先级规则组 -->
              <div v-if="filteredRuleGroups.length > 0" class="mp-section">
                <div class="d-flex align-center justify-space-between flex-wrap gap-2 mb-2">
                  <span class="rule-section-title text-caption font-weight-medium text-medium-emphasis">
                    {{ t('dialog.searchSite.ruleGroupsSection') }}
                  </span>
                  <span class="text-caption text-medium-emphasis">
                    {{ t('dialog.searchSite.ruleOrderHint') }}
                  </span>
                </div>
                <div class="site-grid">
                  <button
                    v-for="group in filteredRuleGroups"
                    :key="`group:${group.name}`"
                    type="button"
                    :title="group.name"
                    :aria-pressed="selectedRuleGroups.includes(group.name)"
                    :class="[
                      'site-checkbox-wrapper mp-selectable-tile d-flex align-center',
                      {
                        'is-selected': selectedRuleGroups.includes(group.name),
                        'is-muted': isRuleGroupMismatched(group),
                      },
                    ]"
                    @click="toggleRuleGroup(group.name)"
                  >
                    <span
                      v-if="ruleOrderMap.has(`group:${group.name}`)"
                      class="rule-order-badge me-2 flex-shrink-0"
                      aria-hidden="true"
                    >
                      {{ ruleOrderMap.get(`group:${group.name}`) }}
                    </span>
                    <VIcon
                      v-else
                      icon="mdi-checkbox-blank-circle-outline"
                      color="medium-emphasis"
                      class="me-2 flex-shrink-0"
                      size="18"
                    />
                    <span
                      :class="[
                        'text-body-2 site-name flex-grow-1',
                        { 'font-weight-medium': selectedRuleGroups.includes(group.name) },
                      ]"
                    >
                      {{ group.name }}
                    </span>
                    <span v-if="group.media_type" class="rule-meta-tag text-caption text-medium-emphasis ms-1">
                      {{
                        isRuleGroupMismatched(group)
                          ? t('dialog.searchSite.mediaTypeOnly', { type: group.media_type })
                          : group.media_type
                      }}
                    </span>
                  </button>
                </div>
              </div>

              <!-- 单条自定义规则 -->
              <div v-if="filteredCustomRules.length > 0" class="mp-section">
                <div class="rule-section-title text-caption font-weight-medium text-medium-emphasis mb-2">
                  {{ t('dialog.searchSite.customRulesSection') }}
                </div>
                <div class="site-grid">
                  <button
                    v-for="rule in filteredCustomRules"
                    :key="`rule:${rule.id}`"
                    type="button"
                    :title="rule.name ? `${rule.name} (${rule.id})` : rule.id"
                    :aria-pressed="selectedCustomRules.includes(rule.id)"
                    :class="[
                      'site-checkbox-wrapper mp-selectable-tile d-flex align-center',
                      {
                        'is-selected': selectedCustomRules.includes(rule.id),
                      },
                    ]"
                    @click="toggleCustomRule(rule.id)"
                  >
                    <span
                      v-if="ruleOrderMap.has(`rule:${rule.id}`)"
                      class="rule-order-badge me-2 flex-shrink-0"
                      aria-hidden="true"
                    >
                      {{ ruleOrderMap.get(`rule:${rule.id}`) }}
                    </span>
                    <VIcon
                      v-else
                      icon="mdi-checkbox-blank-circle-outline"
                      color="medium-emphasis"
                      class="me-2 flex-shrink-0"
                      size="18"
                    />
                    <span
                      :class="[
                        'text-body-2 site-name flex-grow-1',
                        { 'font-weight-medium': selectedCustomRules.includes(rule.id) },
                      ]"
                    >
                      {{ rule.name || rule.id }}
                    </span>
                  </button>
                </div>
              </div>

              <div v-if="customSelectedCount === 0" class="text-caption text-medium-emphasis mt-3">
                {{ t('dialog.searchSite.customRuleEmptyTip') }}
              </div>
            </template>
          </div>
        </div>
      </VCardText>

      <hr class="mp-hairline" />
      <VCardActions class="app-dialog-actions mp-dialog-footer">
        <div class="d-flex align-center flex-wrap gap-2 text-caption text-medium-emphasis search-summary-bar">
          <span>
            {{ t('dialog.searchSite.summarySites', { count: selectedSites.length }) }}
            ·
            {{ ruleSummaryText }}
          </span>
          <VTooltip v-if="showRememberToggle" location="top">
            <template #activator="{ props: tooltipProps }">
              <button
                v-bind="tooltipProps"
                type="button"
                role="switch"
                :aria-checked="rememberRules"
                :class="['mp-toggle-pill', { 'is-active': rememberRules }]"
                @click="rememberRules = !rememberRules"
              >
                <VIcon :icon="rememberRules ? 'mdi-bookmark-check' : 'mdi-bookmark-outline'" size="14" />
                <span>{{ t('dialog.searchSite.rememberRules') }}</span>
              </button>
            </template>
            <span>{{ t('dialog.searchSite.rememberRulesTip') }}</span>
          </VTooltip>
          <VBtn v-if="isCustomized" size="x-small" variant="text" color="primary" class="px-1" @click="restoreDefaults">
            {{ t('dialog.searchSite.restoreDefault') }}
          </VBtn>
        </div>
        <VSpacer />
        <VBtn color="default" variant="text" size="small" @click="emit('close')">
          {{ t('common.cancel') }}
        </VBtn>
        <VBtn
          color="primary"
          variant="flat"
          size="small"
          :disabled="selectedSites.length === 0"
          prepend-icon="mdi-magnify"
          class="d-flex align-center justify-center px-4"
          @click="confirmSearch"
        >
          {{ t('common.search') }}
        </VBtn>
      </VCardActions>
    </VCard>
  </VDialog>
</template>

<style scoped>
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

.quick-rule-strip {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
}

.quick-rule-strip__label {
  flex-shrink: 0;
  font-weight: 500;
}

.quick-rule-strip__more {
  flex-shrink: 0;
  margin-inline-start: auto;
  padding-inline: 6px;
}

.quick-rule-pill {
  border: 1px solid transparent;
  border-radius: 999px;
  background: transparent;
  color: rgba(var(--v-theme-on-surface), 0.72);
  cursor: pointer;
  font-size: 0.75rem;
  font-weight: 500;
  line-height: 1.2;
  padding: 5px 10px;
  transition:
    background-color 0.16s ease,
    border-color 0.16s ease,
    color 0.16s ease;
}

.quick-rule-pill:hover:not(.is-active) {
  background: var(--mp-tile-hover-bg, rgba(var(--v-theme-on-surface), 0.06));
  color: rgb(var(--v-theme-on-surface));
}

.quick-rule-pill.is-active {
  border-color: var(--mp-tile-selected-border, rgba(var(--v-theme-primary), 0.36));
  background: var(--mp-tile-selected-bg, rgba(var(--v-theme-primary), 0.11));
  color: rgb(var(--v-theme-primary));
}

.quick-rule-pill--warning.is-active {
  border-color: rgba(var(--v-theme-warning), 0.35);
  background: rgba(var(--v-theme-warning), 0.14);
  color: rgb(var(--v-theme-warning));
}

.search-inline-field :deep(.v-field) {
  border-radius: 10px;
  background-color: var(--mp-surface-recessed, rgba(var(--v-theme-on-surface), 0.035));
}

.site-bulk-btn {
  border-radius: 8px;
}

.site-count-label {
  font-variant-numeric: tabular-nums;
}

.site-grid {
  display: grid;
  gap: 10px;
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.site-checkbox-wrapper {
  color: inherit;
  min-block-size: 42px;
  padding: 9px 13px;
  text-align: start;
}

.rule-mode-panel {
  padding: 18px 20px;
}

.rule-order-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 999px;
  background-color: rgb(var(--v-theme-primary));
  block-size: 18px;
  color: rgb(var(--v-theme-on-primary));
  font-size: 0.7rem;
  font-variant-numeric: tabular-nums;
  font-weight: 700;
  inline-size: 18px;
}

.rule-meta-tag {
  flex-shrink: 0;
  font-size: 0.72rem;
}

.search-summary-bar {
  min-inline-size: 0;
}

@media (max-width: 759.98px) {
  .site-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .quick-rule-strip {
    flex-wrap: wrap;
  }
}

.site-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
