<script lang="ts" setup>
import { useToast } from 'vue-toastification'
import api, { getApiErrorMessage } from '@/api'
import { useAutoSaveQueue } from '@/composables/useAutoSaveQueue'
import { useI18n } from '@/composables/useChineseText'
import { useSilentSettingRefresh } from '@/composables/useSilentSettingRefresh'
import { invalidateSubscribeFormOptionsCache, useSubscribeFormOptions } from '@/composables/useSubscribeFormOptions'
import SubscribeAutoFillSetting from './SubscribeAutoFillSetting.vue'

// 国际化
const { t } = useI18n()

const props = defineProps({
  active: {
    type: Boolean,
    default: true,
  },
})

// 提示框
const $toast = useToast()

// 共享订阅选项源（全站点 + 优先级规则组）
const {
  activeSites: allSites,
  filterRuleGroupOptions,
  loadFilterRuleGroups,
  loadSites,
  sitesLoaded,
} = useSubscribeFormOptions({ siteSource: 'all' })

// 选中订阅站点
const selectedRssSites = ref<number[]>([])

// 选中的订阅规则组
const selectedFilterRuleGroup = ref<string[]>([])

// 选中的洗版规则组
const selectedBestVersionRuleGroup = ref<string[]>([])

// 各卡片独立的保存加载锁
const savingSubscribeSetting = ref(false)

// RSS 订阅站点即时串行保存器，点选/全选/清空立即落库、失败自动回滚
const rssSitesAutoSave = useAutoSaveQueue<number[]>({
  getSnapshot: () => {
    sanitizeSelectedRssSites()
    return Array.isArray(selectedRssSites.value) ? selectedRssSites.value : []
  },
  applySnapshot: snapshot => {
    selectedRssSites.value = snapshot
  },
  persist: async snapshot => {
    try {
      const result1: { [key: string]: any } = await api.post('system/setting/RssSites', snapshot)
      if (result1?.success) return true
      $toast.error(result1?.message || t('setting.subscribe.saveFailed'))
      return false
    } catch (error) {
      console.log(error)
      $toast.error(getApiErrorMessage(error) || t('setting.subscribe.saveFailed'))
      return false
    }
  },
  onSaved: () => {
    markSubscribeClean()
    invalidateSubscribeFormOptionsCache('sites')
    void autoFillSettingRef.value?.loadOptions?.()
  },
})
const savingRssSites = rssSitesAutoSave.saving

// 加载状态守卫：基础系统设置、规则组或订阅站点未成功加载时禁止保存，防止用默认假值或空数组覆盖配置
const systemSettingsLoaded = ref(false)
const systemSettingsLoadError = ref('')
const subscribeRulesLoaded = ref(false)
const rssSitesLoaded = ref(false)
const autoFillSettingRef = ref<InstanceType<typeof SubscribeAutoFillSetting> | null>(null)

// 已保存快照，用于脏态跳过静默刷新
const savedSubscribeSnapshot = ref('')

function computeSubscribeSnapshot() {
  return JSON.stringify({
    systemSettings: SystemSettings.value,
    selectedFilterRuleGroup: selectedFilterRuleGroup.value,
    selectedBestVersionRuleGroup: selectedBestVersionRuleGroup.value,
    selectedRssSites: selectedRssSites.value,
  })
}

function markSubscribeClean() {
  savedSubscribeSnapshot.value = computeSubscribeSnapshot()
}

const isSubscribeDirty = computed(
  () => Boolean(savedSubscribeSnapshot.value) && computeSubscribeSnapshot() !== savedSubscribeSnapshot.value,
)

// 订阅模式选择项
const subscribeModeItems = [
  { title: t('setting.subscribe.modes.auto'), value: 'spider' },
  { title: t('setting.subscribe.modes.rss'), value: 'rss' },
]

// RSS运行周期选择项
const rssIntervalItems = [
  { title: t('setting.subscribe.intervals.min5'), value: 5 },
  { title: t('setting.subscribe.intervals.min10'), value: 10 },
  { title: t('setting.subscribe.intervals.min20'), value: 20 },
  { title: t('setting.subscribe.intervals.min30'), value: 30 },
  { title: t('setting.subscribe.intervals.hour1'), value: 60 },
  { title: t('setting.subscribe.intervals.hour12'), value: 720 },
  { title: t('setting.subscribe.intervals.day1'), value: 1440 },
]

// 订阅搜索时间间隔选择项（小时）
const subscribeSearchIntervalItems = [
  { title: t('setting.subscribe.intervals.day1'), value: 24 },
  { title: t('setting.subscribe.intervals.day3'), value: 72 },
  { title: t('setting.subscribe.intervals.week1'), value: 168 },
]

// 系统设置项（默认值与后端 config.py 保持一致）
const SystemSettings = ref<any>({
  // 基础设置
  Basic: {
    SUBSCRIBE_MODE: 'spider',
    SUBSCRIBE_SEARCH: false,
    SUBSCRIBE_SEARCH_INTERVAL: 24,
    SUBSCRIBE_RSS_INTERVAL: 30,
    LOCAL_EXISTS_SEARCH: true,
  },
})

// 过滤已停用或已删除站点 ID，确保计数与写回值始终落在启用站点范围内
function sanitizeSelectedRssSites() {
  if (!sitesLoaded.value) return
  const activeSiteIds = new Set(allSites.value.map(site => site.id))
  const filtered = selectedRssSites.value.filter(id => activeSiteIds.has(id))
  if (filtered.length !== selectedRssSites.value.length) {
    selectedRssSites.value = filtered
  }
}

// 查询所有站点
async function querySites() {
  await loadSites({ source: 'all', force: true })
  sanitizeSelectedRssSites()
  if (rssSitesLoaded.value) {
    rssSitesAutoSave.syncCommitted(selectedRssSites.value)
  }
}

// 加载规则组
async function queryFilterRuleGroups() {
  await loadFilterRuleGroups({ force: true })
}

// 查询用户选中的订阅站点
async function querySelectedRssSites() {
  try {
    const result: { [key: string]: any } = await api.get('system/setting/RssSites')

    if (result && result.success !== false && 'data' in result) {
      selectedRssSites.value = Array.isArray(result.data?.value) ? result.data.value : []
      sanitizeSelectedRssSites()
      rssSitesLoaded.value = true
      rssSitesAutoSave.syncCommitted(selectedRssSites.value)
    } else {
      rssSitesLoaded.value = false
    }
  } catch (error) {
    rssSitesLoaded.value = false
    console.log(error)
  }
}

// 切换单个订阅站点的勾选态并立即落库
function toggleRssSite(siteId: number) {
  if (!rssSitesLoaded.value) return
  if (selectedRssSites.value.includes(siteId)) {
    selectedRssSites.value = selectedRssSites.value.filter(id => id !== siteId)
  } else {
    selectedRssSites.value = [...selectedRssSites.value, siteId]
  }
  void rssSitesAutoSave.enqueue()
}

// 全选订阅站点并立即落库
function selectAllRssSites() {
  if (!rssSitesLoaded.value) return
  const next = allSites.value.map(s => s.id)
  if (next.length === selectedRssSites.value.length && next.every(id => selectedRssSites.value.includes(id))) return
  selectedRssSites.value = next
  void rssSitesAutoSave.enqueue()
}

// 清空订阅站点并立即落库
function clearRssSites() {
  if (!rssSitesLoaded.value || selectedRssSites.value.length === 0) return
  selectedRssSites.value = []
  void rssSitesAutoSave.enqueue()
}

// 加载系统设置
async function loadSystemSettings() {
  try {
    const result: { [key: string]: any } = await api.get('system/env')
    if (result?.success && result.data && typeof result.data === 'object') {
      // 将API返回的值赋值给SystemSettings
      for (const sectionKey of Object.keys(SystemSettings.value) as Array<keyof typeof SystemSettings.value>) {
        Object.keys(SystemSettings.value[sectionKey]).forEach((key: string) => {
          if (Object.prototype.hasOwnProperty.call(result.data, key))
            (SystemSettings.value[sectionKey] as any)[key] = result.data[key]
        })
      }
      if (!SystemSettings.value.Basic.SUBSCRIBE_MODE || SystemSettings.value.Basic.SUBSCRIBE_MODE === 'auto') {
        SystemSettings.value.Basic.SUBSCRIBE_MODE = 'spider'
      }
      systemSettingsLoaded.value = true
      systemSettingsLoadError.value = ''
    } else {
      systemSettingsLoaded.value = false
      systemSettingsLoadError.value = result?.message || t('setting.subscribe.settingsLoadFailed')
      $toast.error(systemSettingsLoadError.value)
    }
  } catch (error) {
    console.log(error)
    systemSettingsLoaded.value = false
    systemSettingsLoadError.value = getApiErrorMessage(error) || t('setting.subscribe.settingsLoadFailed')
    $toast.error(systemSettingsLoadError.value)
  }
}

// 调用API保存设置并透传后端报错详情
async function saveSystemSetting(value: { [key: string]: any }): Promise<{ success: boolean; message?: string }> {
  try {
    const result: { [key: string]: any } = await api.post('system/env', value)

    if (result?.success) {
      return { success: true }
    }
    return { success: false, message: typeof result?.message === 'string' ? result.message : undefined }
  } catch (error) {
    console.log(error)
    return { success: false, message: getApiErrorMessage(error) || undefined }
  }
}

// 查询订阅设置
async function querySubscribeRules() {
  let subLoaded = false
  let bestLoaded = false
  try {
    // 查询订阅规则组
    const result1: { [key: string]: any } = await api.get('system/setting/SubscribeFilterRuleGroups')
    if (result1?.success) {
      selectedFilterRuleGroup.value = Array.isArray(result1.data?.value) ? result1.data.value : []
      subLoaded = true
    }
  } catch (error) {
    console.log(error)
  }

  try {
    // 查询洗版规则组
    const result2: { [key: string]: any } = await api.get('system/setting/BestVersionFilterRuleGroups')
    if (result2?.success) {
      selectedBestVersionRuleGroup.value = Array.isArray(result2.data?.value) ? result2.data.value : []
      bestLoaded = true
    }
  } catch (error) {
    console.log(error)
  }

  subscribeRulesLoaded.value = subLoaded && bestLoaded
}

// 保存订阅设置
async function saveSubscribeSetting() {
  if (
    savingSubscribeSetting.value ||
    !systemSettingsLoaded.value ||
    !subscribeRulesLoaded.value ||
    systemSettingsLoadError.value
  )
    return
  savingSubscribeSetting.value = true
  try {
    const filterGroupPayload = Array.isArray(selectedFilterRuleGroup.value) ? selectedFilterRuleGroup.value : []
    const bestVersionPayload = Array.isArray(selectedBestVersionRuleGroup.value)
      ? selectedBestVersionRuleGroup.value
      : []

    const result1: { [key: string]: any } = await api.post(
      'system/setting/SubscribeFilterRuleGroups',
      filterGroupPayload,
    )

    const result2: { [key: string]: any } = await api.post(
      'system/setting/BestVersionFilterRuleGroups',
      bestVersionPayload,
    )

    const result3 = await saveSystemSetting(SystemSettings.value.Basic)

    if (result1?.success && result2?.success && result3.success) {
      markSubscribeClean()
      $toast.success(t('setting.subscribe.settingsSaveSuccess'))
    } else {
      const errorDetail =
        (!result1?.success && result1?.message) ||
        (!result2?.success && result2?.message) ||
        (!result3.success && result3.message) ||
        ''
      $toast.error(errorDetail || t('setting.subscribe.settingsSaveFailed'))
    }
  } catch (error) {
    console.log(error)
    $toast.error(getApiErrorMessage(error) || t('setting.subscribe.settingsSaveFailed'))
  } finally {
    savingSubscribeSetting.value = false
  }
}

async function loadPageData() {
  await Promise.all([
    querySites(),
    queryFilterRuleGroups(),
    querySelectedRssSites(),
    querySubscribeRules(),
    loadSystemSettings(),
  ])
  markSubscribeClean()
}

onMounted(() => {
  loadPageData()
})

useSilentSettingRefresh(
  async () => {
    if (savingSubscribeSetting.value || savingRssSites.value) return
    await loadPageData()
  },
  {
    active: computed(() => props.active),
    isDirty: isSubscribeDirty,
  },
)
</script>

<template>
  <div class="mp-setting-stack">
    <VCard id="sec-sub-basic" class="mp-setting-card">
      <VCardItem>
        <template #prepend>
          <div class="mp-setting-card__icon mp-setting-card__icon--primary">
            <VIcon icon="mdi-rss-box" size="18" />
          </div>
        </template>
        <VCardTitle>{{ t('setting.subscribe.basicSettings') }}</VCardTitle>
        <VCardSubtitle>{{ t('setting.subscribe.basicSettingsDesc') }}</VCardSubtitle>
        <template #append>
          <VBtn
            type="button"
            size="small"
            color="primary"
            variant="tonal"
            rounded="lg"
            prepend-icon="mdi-content-save-outline"
            :loading="savingSubscribeSetting"
            :disabled="
              savingSubscribeSetting ||
              !systemSettingsLoaded ||
              !subscribeRulesLoaded ||
              Boolean(systemSettingsLoadError)
            "
            class="px-4 text-no-wrap"
            @click="saveSubscribeSetting"
          >
            {{ t('common.save') }}
          </VBtn>
        </template>
      </VCardItem>
      <VCardText>
        <VAlert
          v-if="systemSettingsLoadError"
          type="error"
          variant="tonal"
          density="compact"
          class="mb-4"
          data-testid="subscribe-setting-load-error"
        >
          {{ systemSettingsLoadError }}
        </VAlert>
        <VForm
          autocomplete="off"
          data-1p-ignore
          data-lpignore="true"
          data-bwignore="true"
          data-form-type="other"
          @submit.prevent="saveSubscribeSetting"
        >
          <VRow>
            <VCol cols="12" md="6">
              <VSelect
                v-model="SystemSettings.Basic.SUBSCRIBE_MODE"
                name="mp-subscribe-setting-mode"
                autocomplete="off"
                data-1p-ignore
                data-lpignore="true"
                data-bwignore="true"
                data-form-type="other"
                :items="subscribeModeItems"
                :label="t('setting.subscribe.mode')"
                :hint="t('setting.subscribe.modeHint')"
                prepend-inner-icon="mdi-cog"
              />
            </VCol>
            <VCol cols="12" md="6">
              <VSelect
                v-model="SystemSettings.Basic.SUBSCRIBE_RSS_INTERVAL"
                name="mp-subscribe-setting-rss-interval"
                autocomplete="off"
                data-1p-ignore
                data-lpignore="true"
                data-bwignore="true"
                data-form-type="other"
                :items="rssIntervalItems"
                :label="t('setting.subscribe.rssInterval')"
                :hint="t('setting.subscribe.rssIntervalHint')"
                prepend-inner-icon="mdi-timer"
              />
            </VCol>
            <VCol cols="12" md="6">
              <VAutocomplete
                v-model="selectedFilterRuleGroup"
                name="mp-subscribe-setting-filter-groups"
                autocomplete="off"
                data-1p-ignore
                data-lpignore="true"
                data-bwignore="true"
                data-form-type="other"
                :items="filterRuleGroupOptions"
                chips
                multiple
                clearable
                :label="t('setting.subscribe.filterRuleGroup')"
                :hint="t('setting.subscribe.filterRuleGroupHint')"
                prepend-inner-icon="mdi-filter"
              />
            </VCol>
            <VCol cols="12" md="6">
              <VAutocomplete
                v-model="selectedBestVersionRuleGroup"
                name="mp-subscribe-setting-best-version-groups"
                autocomplete="off"
                data-1p-ignore
                data-lpignore="true"
                data-bwignore="true"
                data-form-type="other"
                :items="filterRuleGroupOptions"
                chips
                multiple
                clearable
                :label="t('setting.subscribe.bestVersionRuleGroup')"
                :hint="t('setting.subscribe.bestVersionRuleGroupHint')"
                prepend-inner-icon="mdi-star"
              />
            </VCol>
          </VRow>
          <VRow>
            <VCol cols="12" md="6">
              <div class="mp-switch-card" :title="t('setting.subscribe.timedSearchHint')">
                <VSwitch
                  v-model="SystemSettings.Basic.SUBSCRIBE_SEARCH"
                  :label="t('setting.subscribe.timedSearch')"
                  :hint="t('setting.subscribe.timedSearchHint')"
                  color="primary"
                  density="compact"
                  inset
                />
              </div>
            </VCol>
            <VCol v-if="SystemSettings.Basic.SUBSCRIBE_SEARCH" cols="12" md="6">
              <VSelect
                v-model="SystemSettings.Basic.SUBSCRIBE_SEARCH_INTERVAL"
                name="mp-subscribe-setting-search-interval"
                autocomplete="off"
                data-1p-ignore
                data-lpignore="true"
                data-bwignore="true"
                data-form-type="other"
                :items="subscribeSearchIntervalItems"
                :label="t('setting.subscribe.searchInterval')"
                :hint="t('setting.subscribe.searchIntervalHint')"
                prepend-inner-icon="mdi-timer"
              />
            </VCol>
            <VCol cols="12" md="6">
              <div class="mp-switch-card" :title="t('setting.subscribe.checkLocalMediaHint')">
                <VSwitch
                  v-model="SystemSettings.Basic.LOCAL_EXISTS_SEARCH"
                  :label="t('setting.subscribe.checkLocalMedia')"
                  :hint="t('setting.subscribe.checkLocalMediaHint')"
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

    <VCard id="sec-sub-sites" class="mp-setting-card">
      <VCardItem>
        <template #prepend>
          <div class="mp-setting-card__icon mp-setting-card__icon--info">
            <VIcon icon="mdi-access-point-network" size="18" />
          </div>
        </template>
        <VCardTitle>{{ t('setting.subscribe.subscribeSites') }}</VCardTitle>
        <VCardSubtitle>{{ t('setting.subscribe.subscribeSitesDesc') }}</VCardSubtitle>
        <template v-if="allSites.length > 0" #append>
          <div class="d-flex flex-wrap align-center justify-end gap-2">
            <span v-if="savingRssSites" class="text-caption text-medium-emphasis">{{ t('common.saving') }}...</span>
            <span class="mp-count-pill">已选 {{ selectedRssSites.length }} / {{ allSites.length }}</span>
            <button type="button" class="mp-inline-action" :disabled="!rssSitesLoaded" @click="selectAllRssSites">
              全选
            </button>
            <button type="button" class="mp-inline-action" :disabled="!rssSitesLoaded" @click="clearRssSites">
              清空
            </button>
          </div>
        </template>
      </VCardItem>
      <VCardText>
        <div
          v-if="allSites.length > 0"
          class="mp-site-tile-grid"
          role="group"
          :aria-label="t('setting.subscribe.subscribeSites')"
        >
          <button
            v-for="site in allSites"
            :key="site.id"
            type="button"
            class="mp-selectable-tile mp-site-tile"
            :class="{ 'is-selected': selectedRssSites.includes(site.id) }"
            :aria-pressed="selectedRssSites.includes(site.id)"
            :disabled="!rssSitesLoaded"
            @click="toggleRssSite(site.id)"
          >
            <VIcon v-if="selectedRssSites.includes(site.id)" icon="mdi-check" size="14" class="mp-site-tile__check" />
            <span>{{ site.name }}</span>
          </button>
        </div>
        <div v-else class="mp-empty-hint">
          <VIcon icon="mdi-access-point-network-off" size="16" class="mp-empty-hint__icon" />
          <span>暂无可用站点，请先在「站点管理」中添加并启用站点</span>
        </div>
      </VCardText>
    </VCard>

    <div id="sec-sub-autofill" class="mp-setting-anchor">
      <SubscribeAutoFillSetting ref="autoFillSettingRef" :active="props.active" />
    </div>
  </div>
</template>

<style scoped>
.mp-site-tile-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.mp-site-tile {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 6px 12px;
  color: rgba(var(--v-theme-on-surface), 0.8);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.3;
}

.mp-site-tile.is-selected {
  color: rgb(var(--v-theme-primary));
}

.mp-site-tile__check {
  flex-shrink: 0;
}
</style>
