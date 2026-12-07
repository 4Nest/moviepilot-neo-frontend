<script lang="ts" setup>
import { innerFilterRules } from '@/api/constants'
import type { CustomRule } from '@/api/types'
import { useI18n } from '@/composables/useChineseText'

type RuleMode = 'include' | 'exclude' | 'none'

interface FilterRuleOption {
  baseId: string
  title: string
  excludeTitle: string
  includeValue: string
  excludeValue: string
  isCustom: boolean
  searchText: string
}

interface RuleChipDisplay {
  token: string
  label: string
  excluded: boolean
}

// 获取i18n实例
const { t } = useI18n()

// 输入参数
const props = defineProps({
  pri: String,
  rules: Array as PropType<string[]>,
  custom_rules: Array as PropType<CustomRule[]>,
})

// 定义触发的自定义事件
const emit = defineEmits(['close', 'changed'])

/** 解析单个规则 token，拆出基础 ID 与是否为排除态。 */
function parseRuleToken(rawToken: string): { baseId: string; excluded: boolean } {
  const trimmed = String(rawToken ?? '').trim()
  if (trimmed.startsWith('!')) {
    return { baseId: trimmed.slice(1).trim(), excluded: true }
  }
  return { baseId: trimmed, excluded: false }
}

/** 去掉规则名称中的分类前缀（如 "效果: 杜比视界 P5" -> "杜比视界 P5"），供拼接排除标签使用。 */
function stripCategoryPrefix(label: string): string {
  const idx = label.indexOf(':')
  if (idx === -1) return label.trim()
  return label.slice(idx + 1).trim() || label.trim()
}

/** 关闭当前优先级规则卡片。 */
function onClose() {
  emit('close')
}

/** 将当前优先级的规则选择结果通知父组件。 */
function filtersChanged(value: string[]) {
  emit('changed', props.pri, value)
}

// 将内置规则的「包含/排除」成对选项归并为单行，同时支持自定义规则的包含/排除切换。
// 使用 computed 确保父组件异步加载或增删 custom_rules 后选项与已选 chip 自动刷新。
const selectFilterOptions = computed<FilterRuleOption[]>(() => {
  const builtinMap = new Map<string, FilterRuleOption>()
  const excludePrefix = t('filterRule.excludePrefix')

  innerFilterRules.forEach(item => {
    const { baseId, excluded } = parseRuleToken(item.value)
    if (!baseId) return
    const existing = builtinMap.get(baseId)
    if (!existing) {
      const displayTitle = excluded ? stripCategoryPrefix(item.title) : item.title
      const excludeTitle = excluded ? item.title : `${excludePrefix}${stripCategoryPrefix(displayTitle)}`
      builtinMap.set(baseId, {
        baseId,
        title: displayTitle,
        excludeTitle,
        includeValue: excluded ? ` ${baseId} ` : item.value,
        excludeValue: excluded ? item.value : ` !${baseId} `,
        isCustom: false,
        searchText: `${displayTitle} ${excludeTitle} ${baseId}`.toLowerCase(),
      })
      return
    }
    if (excluded) {
      existing.excludeValue = item.value
      existing.excludeTitle = item.title
    } else {
      existing.includeValue = item.value
      existing.title = item.title
    }
    existing.searchText = `${existing.title} ${existing.excludeTitle} ${existing.baseId}`.toLowerCase()
  })

  const options = Array.from(builtinMap.values())

  props.custom_rules?.forEach(rule => {
    const baseId = rule.id?.trim()
    if (!baseId || builtinMap.has(baseId)) return
    const title = rule.name?.trim() || baseId
    const excludeTitle = `${excludePrefix}${title}`
    options.push({
      baseId,
      title,
      excludeTitle,
      includeValue: baseId,
      excludeValue: `!${baseId}`,
      isCustom: true,
      searchText: `${title} ${excludeTitle} ${baseId}`.toLowerCase(),
    })
  })

  return options
})

const optionByBaseId = computed(() => {
  const map = new Map<string, FilterRuleOption>()
  selectFilterOptions.value.forEach(opt => {
    map.set(opt.baseId, opt)
  })
  return map
})

const selectedModeByBaseId = computed(() => {
  const map = new Map<string, Exclude<RuleMode, 'none'>>()
  ;(props.rules ?? []).forEach(token => {
    const { baseId, excluded } = parseRuleToken(token)
    if (baseId) {
      map.set(baseId, excluded ? 'exclude' : 'include')
    }
  })
  return map
})

/** 获取指定基础规则当前的选中模式。 */
function getRuleMode(baseId: string): RuleMode {
  return selectedModeByBaseId.value.get(baseId) ?? 'none'
}

/** 按指定模式写入/更新/移除某条规则，并保证同基础规则包含与排除天然互斥。 */
function setRuleMode(option: FilterRuleOption, mode: RuleMode) {
  const current = Array.isArray(props.rules) ? [...props.rules] : []
  const existingIdx = current.findIndex(token => parseRuleToken(token).baseId === option.baseId)
  const filtered = current.filter(token => parseRuleToken(token).baseId !== option.baseId)
  if (mode === 'none') {
    filtersChanged(filtered)
    return
  }
  const targetValue = mode === 'include' ? option.includeValue : option.excludeValue
  if (existingIdx >= 0 && existingIdx <= filtered.length) {
    filtered.splice(existingIdx, 0, targetValue)
  } else {
    filtered.push(targetValue)
  }
  filtersChanged(filtered)
}

/** 点击「包含」或「排除」按钮：命中当前模式则取消，否则切换至目标模式。 */
function toggleRuleMode(option: FilterRuleOption, targetMode: Exclude<RuleMode, 'none'>) {
  const currentMode = getRuleMode(option.baseId)
  setRuleMode(option, currentMode === targetMode ? 'none' : targetMode)
}

/** 点击下拉行主体：未选时设为包含，已选任意模式时取消选中。 */
function toggleRowDefault(option: FilterRuleOption) {
  const currentMode = getRuleMode(option.baseId)
  setRuleMode(option, currentMode === 'none' ? 'include' : 'none')
}

/** 移除已选的单个规则 token。 */
function removeRuleToken(rawToken: string) {
  const { baseId } = parseRuleToken(rawToken)
  const current = Array.isArray(props.rules) ? props.rules : []
  const next = current.filter(token => (baseId ? parseRuleToken(token).baseId !== baseId : token !== rawToken))
  filtersChanged(next)
}

/** 原地翻转已选 chip 的包含/排除态。 */
function flipRuleToken(rawToken: string) {
  const { baseId, excluded } = parseRuleToken(rawToken)
  if (!baseId) return
  const option = optionByBaseId.value.get(baseId)
  if (option) {
    setRuleMode(option, excluded ? 'include' : 'exclude')
    return
  }
  const current = Array.isArray(props.rules) ? [...props.rules] : []
  const idx = current.findIndex(token => parseRuleToken(token).baseId === baseId)
  const flipped = excluded ? baseId : `!${baseId}`
  if (idx >= 0) {
    current.splice(idx, 1, flipped)
    filtersChanged(current)
  }
}

/** 将 VAutocomplete chip 槽位值解析为可读展示文案与包含/排除状态。 */
function resolveChipDisplay(rawItem: unknown): RuleChipDisplay {
  const token =
    typeof rawItem === 'string'
      ? rawItem
      : typeof (rawItem as { includeValue?: string })?.includeValue === 'string'
        ? (rawItem as { includeValue: string }).includeValue
        : String(rawItem ?? '')
  const { baseId, excluded } = parseRuleToken(token)
  const option = optionByBaseId.value.get(baseId)
  if (option) {
    return {
      token,
      label: excluded ? option.excludeTitle : option.title,
      excluded,
    }
  }
  const fallbackName = baseId || token.trim()
  return {
    token,
    label: excluded ? `${t('filterRule.excludePrefix')}${fallbackName}` : fallbackName,
    excluded,
  }
}

/** 处理 VAutocomplete 键盘回车、Backspace 与一键清空事件，并保持同规则互斥去重。 */
function handleModelUpdate(rawValues: unknown) {
  if (!Array.isArray(rawValues)) {
    filtersChanged([])
    return
  }
  const normalized: string[] = []
  const indexByBaseId = new Map<string, number>()
  rawValues.forEach(entry => {
    const token =
      typeof entry === 'string'
        ? entry
        : typeof (entry as { includeValue?: string })?.includeValue === 'string'
          ? (entry as { includeValue: string }).includeValue
          : ''
    if (!token || !token.trim()) return
    const { baseId } = parseRuleToken(token)
    if (!baseId) return
    const prevIdx = indexByBaseId.get(baseId)
    if (prevIdx !== undefined) {
      normalized[prevIdx] = token
    } else {
      indexByBaseId.set(baseId, normalized.length)
      normalized.push(token)
    }
  })
  filtersChanged(normalized)
}

/** 支持按中文名称、排除标签与英文规则 ID（如 DVP5 / HDR / BLU）实时检索。 */
function filterRuleOption(_value: string, query: string, item?: { raw?: FilterRuleOption }): boolean {
  const keyword = query.trim().toLowerCase()
  if (!keyword) return true
  const raw = item?.raw
  if (!raw) return false
  return raw.searchText.includes(keyword)
}
</script>

<template>
  <VCard v-bind="$attrs" variant="flat" class="app-surface-borderless app-surface-flat mp-well filter-rule-card">
    <div class="filter-rule-card__head">
      <span class="filter-rule-card__title">{{ t('filterRule.priority') }} {{ props.pri }}</span>
      <div class="filter-rule-card__actions" @click.stop>
        <VBtn variant="text" icon class="filter-rule-card__action-btn" @click.stop>
          <VIcon class="cursor-move" icon="mdi-drag" size="17" />
        </VBtn>
        <VBtn
          variant="text"
          icon
          class="filter-rule-card__action-btn"
          :aria-label="t('common.delete')"
          @click.stop="onClose"
        >
          <VIcon icon="mdi-close" size="17" />
        </VBtn>
      </div>
    </div>
    <div class="filter-rule-card__body">
      <VAutocomplete
        :model-value="props.rules"
        variant="solo-filled"
        flat
        density="compact"
        hide-details
        :items="selectFilterOptions"
        item-title="title"
        item-value="includeValue"
        :custom-filter="filterRuleOption"
        :menu-props="{ maxHeight: 360 }"
        chips
        :label="t('filterRule.rules')"
        mobile-control-width="80%"
        multiple
        clearable
        @update:model-value="handleModelUpdate"
      >
        <template #chip="{ item }">
          <VChip
            :color="resolveChipDisplay(item.raw ?? item.value).excluded ? 'error' : 'primary'"
            variant="tonal"
            size="small"
            closable
            class="filter-rule-chip"
            @click:close.stop="removeRuleToken(resolveChipDisplay(item.raw ?? item.value).token)"
          >
            <template #prepend>
              <button
                type="button"
                class="filter-rule-chip__mode-btn"
                :aria-label="t('filterRule.toggleMode')"
                :title="t('filterRule.toggleMode')"
                @mousedown.stop.prevent
                @click.stop.prevent="flipRuleToken(resolveChipDisplay(item.raw ?? item.value).token)"
              >
                <VIcon
                  :icon="resolveChipDisplay(item.raw ?? item.value).excluded ? 'mdi-minus' : 'mdi-plus'"
                  size="13"
                />
              </button>
            </template>
            <span>{{ resolveChipDisplay(item.raw ?? item.value).label }}</span>
          </VChip>
        </template>

        <template #item="{ item }">
          <VListItem
            :active="false"
            density="compact"
            role="option"
            :aria-selected="getRuleMode(item.raw.baseId) !== 'none'"
            class="filter-rule-option"
            :class="{
              'is-include': getRuleMode(item.raw.baseId) === 'include',
              'is-exclude': getRuleMode(item.raw.baseId) === 'exclude',
            }"
            @click.stop.prevent="toggleRowDefault(item.raw)"
          >
            <div class="filter-rule-option__row">
              <div class="filter-rule-option__meta">
                <span class="filter-rule-option__label">{{ item.raw.title }}</span>
                <span v-if="item.raw.isCustom" class="filter-rule-option__badge">
                  {{ t('filterRule.customTag') }}
                </span>
              </div>
              <div class="filter-rule-option__toggle" @click.stop>
                <button
                  type="button"
                  class="filter-rule-option__mode-btn"
                  :class="{ 'is-active is-include': getRuleMode(item.raw.baseId) === 'include' }"
                  :aria-pressed="getRuleMode(item.raw.baseId) === 'include'"
                  :aria-label="`${t('filterRule.include')} ${item.raw.title}`"
                  @mousedown.stop.prevent
                  @click.stop.prevent="toggleRuleMode(item.raw, 'include')"
                >
                  {{ t('filterRule.include') }}
                </button>
                <button
                  type="button"
                  class="filter-rule-option__mode-btn"
                  :class="{ 'is-active is-exclude': getRuleMode(item.raw.baseId) === 'exclude' }"
                  :aria-pressed="getRuleMode(item.raw.baseId) === 'exclude'"
                  :aria-label="`${t('filterRule.exclude')} ${item.raw.title}`"
                  @mousedown.stop.prevent
                  @click.stop.prevent="toggleRuleMode(item.raw, 'exclude')"
                >
                  {{ t('filterRule.exclude') }}
                </button>
              </div>
            </div>
          </VListItem>
        </template>
      </VAutocomplete>
    </div>
  </VCard>
</template>

<style scoped>
.filter-rule-card {
  border: 0 !important;
  border-radius: 10px !important;
  background-color: var(--mp-surface-recessed) !important;
  padding: 12px 14px 14px;
}

.filter-rule-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-block-end: 10px;
}

.filter-rule-card__title {
  color: rgb(var(--v-theme-on-surface));
  font-size: 13px;
  font-weight: 600;
}

.filter-rule-card__actions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.filter-rule-card__action-btn {
  border-radius: 6px !important;
  block-size: 28px !important;
  color: rgba(var(--v-theme-on-surface), 0.56);
  inline-size: 28px !important;
  min-inline-size: 28px !important;
  padding: 0 !important;
}

.filter-rule-card__action-btn:hover {
  color: rgb(var(--v-theme-on-surface));
}

.filter-rule-card :deep(.v-field) {
  border: 1px solid transparent;
  border-radius: var(--app-field-radius);
  background-color: var(--mp-field-bg);
  box-shadow: none;
  transition:
    border-color 0.16s var(--mp-motion-ease-standard),
    background-color 0.16s var(--mp-motion-ease-standard);
}

.filter-rule-card :deep(.v-field:hover) {
  background-color: var(--mp-field-hover-bg);
}

.filter-rule-card :deep(.v-field--focused) {
  border-color: rgba(var(--v-theme-primary), 0.55);
  background-color: rgb(var(--v-theme-surface));
}

.filter-rule-card :deep(.v-field__outline) {
  display: none;
}

.filter-rule-chip {
  font-weight: 500;
}

.filter-rule-chip__mode-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 999px;
  background: transparent;
  block-size: 18px;
  color: inherit;
  cursor: pointer;
  inline-size: 18px;
  margin-inline-end: 2px;
  padding: 0;
  transition: background-color 0.14s var(--mp-motion-ease-standard);
}

.filter-rule-chip__mode-btn:hover {
  background-color: rgba(var(--v-theme-on-surface), 0.1);
}

.filter-rule-option {
  min-block-size: 38px !important;
  padding-inline: 12px 10px !important;
  transition: background-color 0.14s var(--mp-motion-ease-standard);
}

.filter-rule-option.is-include {
  background-color: rgba(var(--v-theme-primary), 0.06);
}

.filter-rule-option.is-exclude {
  background-color: rgba(var(--v-theme-error), 0.06);
}

.filter-rule-option__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  inline-size: 100%;
}

.filter-rule-option__meta {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-inline-size: 0;
}

.filter-rule-option__label {
  color: rgb(var(--v-theme-on-surface));
  font-size: 13.5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.filter-rule-option.is-include .filter-rule-option__label {
  color: rgb(var(--v-theme-primary));
  font-weight: 500;
}

.filter-rule-option.is-exclude .filter-rule-option__label {
  color: rgb(var(--v-theme-error));
  font-weight: 500;
}

.filter-rule-option__badge {
  flex-shrink: 0;
  border-radius: 4px;
  background-color: rgba(var(--v-theme-on-surface), 0.08);
  color: rgba(var(--v-theme-on-surface), 0.62);
  font-size: 11px;
  line-height: 1.4;
  padding: 1px 5px;
}

.filter-rule-option__toggle {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 2px;
  border-radius: 7px;
  background-color: var(--mp-surface-recessed);
  padding: 2px;
}

.filter-rule-option__mode-btn {
  border: 0;
  border-radius: 5px;
  background: transparent;
  block-size: 24px;
  color: rgba(var(--v-theme-on-surface), 0.62);
  cursor: pointer;
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  padding-inline: 9px;
  transition:
    background-color 0.14s var(--mp-motion-ease-standard),
    color 0.14s var(--mp-motion-ease-standard);
}

.filter-rule-option__mode-btn:hover {
  background-color: rgba(var(--v-theme-on-surface), 0.06);
  color: rgb(var(--v-theme-on-surface));
}

.filter-rule-option__mode-btn.is-active.is-include {
  background-color: rgba(var(--v-theme-primary), 0.16);
  color: rgb(var(--v-theme-primary));
  font-weight: 600;
}

.filter-rule-option__mode-btn.is-active.is-exclude {
  background-color: rgba(var(--v-theme-error), 0.14);
  color: rgb(var(--v-theme-error));
  font-weight: 600;
}
</style>
