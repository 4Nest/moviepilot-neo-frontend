<script lang="ts" setup>
import { useToast } from 'vue-toastification'
import api, { getApiErrorMessage } from '@/api'
import type { FilterRuleGroup, Site } from '@/api/types'
import { useAutoSaveQueue } from '@/composables/useAutoSaveQueue'
import { useI18n } from '@/composables/useChineseText'
import { useSilentSettingRefresh } from '@/composables/useSilentSettingRefresh'
import { syncStableList } from '@/utils/stableListSync'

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

// 所有站点
const allSites = ref<Site[]>([])

// 选中订阅站点
const selectedSites = ref<number[]>([])

// 系统设置
const SystemSettings = ref<any>({
  Basic: {
    SEARCH_MULTIPLE_NAME: false,
    SEARCH_RESOURCE_PAGES: 3,
    TORRENT_TAG: 'MOVIEPILOT',
  },
})

// 媒体信息数据源字典
const mediaSourcesDict = [
  {
    title: 'TheMovieDb',
    value: 'themoviedb',
  },
  {
    title: '豆瓣',
    value: 'douban',
  },
  {
    title: 'Bangumi',
    value: 'bangumi',
  },
  {
    title: 'AniList',
    value: 'anilist',
  },
]

// 当前选中的媒体信息数据源
const selectedMediaSource = ref<string[]>([])

// 当前选中的过滤规则组
const selectedFilterGroup = ref<string[]>([])

// 独立的保存加载锁
const savingSearchSetting = ref(false)

// 默认搜索站点即时串行保存器，点选/全选/清空立即落库、失败自动回滚
const sitesAutoSave = useAutoSaveQueue<number[]>({
  getSnapshot: () => (Array.isArray(selectedSites.value) ? selectedSites.value : []),
  applySnapshot: snapshot => {
    selectedSites.value = snapshot
  },
  persist: async snapshot => {
    try {
      const result: { [key: string]: any } = await api.post('system/setting/IndexerSites', snapshot)
      if (result?.success) return true
      $toast.error(result?.message || '搜索站点保存失败！')
      return false
    } catch (error) {
      console.log(error)
      $toast.error(getApiErrorMessage(error) || '搜索站点保存失败！')
      return false
    }
  },
  onSaved: () => {
    markSearchClean()
  },
})
const savingSites = sitesAutoSave.saving

// 初始加载成功守卫，防止 GET 失败时用默认值或空数组覆写服务端配置
const searchSourceLoaded = ref(false)
const searchFilterGroupLoaded = ref(false)
const systemEnvLoaded = ref(false)
const selectedSitesLoaded = ref(false)
const searchSettingsReady = computed(
  () => searchSourceLoaded.value && searchFilterGroupLoaded.value && systemEnvLoaded.value,
)

// 已保存快照，用于在脏态时跳过静默刷新
const savedSearchSnapshot = ref('')

function computeSearchSnapshot() {
  return JSON.stringify({
    systemSettings: SystemSettings.value,
    selectedMediaSource: selectedMediaSource.value,
    selectedFilterGroup: selectedFilterGroup.value,
    selectedSites: selectedSites.value,
  })
}

function markSearchClean() {
  savedSearchSnapshot.value = computeSearchSnapshot()
}

const isSearchDirty = computed(
  () => Boolean(savedSearchSnapshot.value) && computeSearchSnapshot() !== savedSearchSnapshot.value,
)

// 过滤规则组选择项
const filterRuleGroupOptions = computed(() => {
  return filterRuleGroups.value.map(item => ({
    title: item.name,
    value: item.name,
  }))
})

// 所有规则组列表
const filterRuleGroups = ref<FilterRuleGroup[]>([])

// 查询所有站点
async function querySites() {
  try {
    const data: Site[] = await api.get('site/')

    // 过滤站点，只有启用的站点才显示
    syncStableList(
      allSites,
      (Array.isArray(data) ? data : []).filter(item => item.is_active),
    )
  } catch (error) {
    console.log(error)
  }
}

// 加载规则组
async function queryFilterRuleGroups() {
  try {
    const result: { [key: string]: any } = await api.get('system/setting/UserFilterRuleGroups')
    syncStableList(filterRuleGroups, Array.isArray(result.data?.value) ? result.data.value : [])
  } catch (error) {
    console.log(error)
  }
}

// 查询用户选中的站点
async function querySelectedSites() {
  try {
    const result: { [key: string]: any } = await api.get('system/setting/public/IndexerSites')
    if (result && result.success !== false && 'data' in result) {
      selectedSites.value = Array.isArray(result.data?.value) ? result.data.value : []
      selectedSitesLoaded.value = true
      sitesAutoSave.syncCommitted(selectedSites.value)
    } else {
      selectedSitesLoaded.value = false
    }
  } catch (error) {
    selectedSitesLoaded.value = false
    console.log(error)
  }
}

// 切换单个站点的默认搜索勾选态并立即落库
function toggleSelectedSite(siteId: number) {
  if (!selectedSitesLoaded.value) return
  if (selectedSites.value.includes(siteId)) {
    selectedSites.value = selectedSites.value.filter(id => id !== siteId)
  } else {
    selectedSites.value = [...selectedSites.value, siteId]
  }
  void sitesAutoSave.enqueue()
}

// 全选默认搜索站点并立即落库
function selectAllSites() {
  if (!selectedSitesLoaded.value) return
  const next = allSites.value.map(s => s.id)
  if (next.length === selectedSites.value.length && next.every(id => selectedSites.value.includes(id))) return
  selectedSites.value = next
  void sitesAutoSave.enqueue()
}

// 清空默认搜索站点并立即落库
function clearSelectedSites() {
  if (!selectedSitesLoaded.value || selectedSites.value.length === 0) return
  selectedSites.value = []
  void sitesAutoSave.enqueue()
}

// 调用API查询设置
async function loadSearchSetting() {
  try {
    const result1: { [key: string]: any } = await api.get('system/setting/SEARCH_SOURCE')
    if (result1?.success) {
      const rawSource = result1.data?.value
      selectedMediaSource.value =
        typeof rawSource === 'string'
          ? rawSource
              .split(',')
              .map(s => s.trim())
              .filter(Boolean)
          : Array.isArray(rawSource)
            ? rawSource.filter(Boolean)
            : []
      searchSourceLoaded.value = true
    } else {
      searchSourceLoaded.value = false
    }
  } catch (error) {
    searchSourceLoaded.value = false
    console.log(error)
  }

  try {
    const result2: { [key: string]: any } = await api.get('system/setting/SearchFilterRuleGroups')
    if (result2?.success) {
      selectedFilterGroup.value = Array.isArray(result2.data?.value) ? result2.data.value : []
      searchFilterGroupLoaded.value = true
    } else {
      searchFilterGroupLoaded.value = false
    }
  } catch (error) {
    searchFilterGroupLoaded.value = false
    console.log(error)
  }
}

// 调用API保存设置
async function saveSystemSetting(value: { [key: string]: any }) {
  try {
    const result: { [key: string]: any } = await api.post('system/env', value)

    if (result.success) {
      return true
    }
  } catch (error) {
    console.log(error)
  }
  return false
}

// 调用API保存设置
async function saveSearchSetting() {
  if (savingSearchSetting.value) return
  if (!searchSettingsReady.value) {
    $toast.error('搜索配置尚未加载成功，请刷新后重试')
    return
  }
  savingSearchSetting.value = true
  try {
    const mediaSourceStr = (Array.isArray(selectedMediaSource.value) ? selectedMediaSource.value : [])
      .filter(Boolean)
      .join(',')
    const result1: { [key: string]: any } = await api.post('system/setting/SEARCH_SOURCE', mediaSourceStr)

    if (!result1 || !result1.success) {
      $toast.error(`媒体搜索数据源保存失败：${result1?.message ?? ''}！`)
      return
    }

    const filterGroupPayload = Array.isArray(selectedFilterGroup.value) ? selectedFilterGroup.value : []
    const result2: { [key: string]: any } = await api.post('system/setting/SearchFilterRuleGroups', filterGroupPayload)

    const parsedPages = Number(SystemSettings.value.Basic.SEARCH_RESOURCE_PAGES)
    SystemSettings.value.Basic.SEARCH_RESOURCE_PAGES =
      Number.isFinite(parsedPages) && parsedPages >= 1 ? Math.floor(parsedPages) : 3

    const result3 = await saveSystemSetting(SystemSettings.value.Basic)

    if (result2?.success && result3) {
      markSearchClean()
      $toast.success('搜索基础设置保存成功')
    } else {
      $toast.error('搜索基础设置保存失败！')
    }
  } catch (error) {
    console.log(error)
    $toast.error(getApiErrorMessage(error) || t('setting.search.saveFailed'))
  } finally {
    savingSearchSetting.value = false
  }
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
      systemEnvLoaded.value = true
    } else {
      systemEnvLoaded.value = false
    }
  } catch (error) {
    systemEnvLoaded.value = false
    console.log(error)
  }
}

async function loadPageData() {
  await Promise.all([
    querySites(),
    queryFilterRuleGroups(),
    querySelectedSites(),
    loadSearchSetting(),
    loadSystemSettings(),
  ])
  markSearchClean()
}

onMounted(() => {
  loadPageData()
})

useSilentSettingRefresh(
  async () => {
    if (savingSearchSetting.value || savingSites.value) return
    await loadPageData()
  },
  {
    active: computed(() => props.active),
    isDirty: isSearchDirty,
  },
)
</script>

<template>
  <div class="mp-setting-stack">
    <VCard id="sec-search-basic" class="mp-setting-card">
      <VCardItem>
        <template #prepend>
          <div class="mp-setting-card__icon mp-setting-card__icon--primary">
            <VIcon icon="mdi-magnify-expand" size="18" />
          </div>
        </template>
        <VCardTitle>{{ t('setting.search.basicSettings') }}</VCardTitle>
        <VCardSubtitle>{{ t('setting.search.basicSettingsDesc') }}</VCardSubtitle>
        <template #append>
          <VBtn
            type="button"
            size="small"
            color="primary"
            variant="tonal"
            rounded="lg"
            prepend-icon="mdi-content-save-outline"
            :loading="savingSearchSetting"
            :disabled="savingSearchSetting || !searchSettingsReady"
            class="px-4 text-no-wrap"
            @click="saveSearchSetting"
          >
            {{ t('common.save') }}
          </VBtn>
        </template>
      </VCardItem>
      <VCardText>
        <VForm @submit.prevent="saveSearchSetting">
          <VRow>
            <VCol cols="12" md="6">
              <VSelect
                v-model="selectedMediaSource"
                multiple
                clearable
                chips
                :items="mediaSourcesDict"
                :label="t('setting.search.mediaSource')"
                :hint="t('setting.search.mediaSourceHint')"
                prepend-inner-icon="mdi-database-search"
              />
            </VCol>
            <VCol cols="12" md="6">
              <VAutocomplete
                v-model="selectedFilterGroup"
                multiple
                clearable
                chips
                :items="filterRuleGroupOptions"
                :label="t('setting.search.filterRuleGroup')"
                :hint="t('setting.search.filterRuleGroupHint')"
                prepend-inner-icon="mdi-filter"
              />
            </VCol>
          </VRow>
          <VRow>
            <VCol cols="12" md="6">
              <VTextField
                v-model="SystemSettings.Basic.TORRENT_TAG"
                :label="t('setting.search.downloadLabel')"
                placeholder="MOVIEPILOT"
                :hint="t('setting.search.downloadLabelHint')"
                prepend-inner-icon="mdi-tag"
              />
            </VCol>
            <VCol cols="12" md="6">
              <VTextField
                v-model.number="SystemSettings.Basic.SEARCH_RESOURCE_PAGES"
                type="number"
                min="1"
                step="1"
                :label="t('setting.search.searchResourcePages')"
                :hint="t('setting.search.searchResourcePagesHint')"
                prepend-inner-icon="mdi-file-search"
              />
            </VCol>
            <VCol cols="12" md="6">
              <div class="mp-switch-card" :title="t('setting.search.multipleNameSearchHint')">
                <VSwitch
                  v-model="SystemSettings.Basic.SEARCH_MULTIPLE_NAME"
                  :label="t('setting.search.multipleNameSearch')"
                  :hint="t('setting.search.multipleNameSearchHint')"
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

    <VCard id="sec-search-sites" class="mp-setting-card">
      <VCardItem>
        <template #prepend>
          <div class="mp-setting-card__icon mp-setting-card__icon--info">
            <VIcon icon="mdi-radar" size="18" />
          </div>
        </template>
        <VCardTitle>{{ t('setting.search.downloadSite') }}</VCardTitle>
        <VCardSubtitle>{{ t('setting.search.downloadSiteDesc') }}</VCardSubtitle>
        <template v-if="allSites.length > 0" #append>
          <div class="d-flex flex-wrap align-center justify-end gap-2">
            <span v-if="savingSites" class="text-caption text-medium-emphasis">{{ t('common.saving') }}...</span>
            <span class="mp-count-pill">已选 {{ selectedSites.length }} / {{ allSites.length }}</span>
            <button type="button" class="mp-inline-action" :disabled="!selectedSitesLoaded" @click="selectAllSites">
              全选
            </button>
            <button type="button" class="mp-inline-action" :disabled="!selectedSitesLoaded" @click="clearSelectedSites">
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
          :aria-label="t('setting.search.downloadSite')"
        >
          <button
            v-for="site in allSites"
            :key="site.id"
            type="button"
            class="mp-selectable-tile mp-site-tile"
            :class="{ 'is-selected': selectedSites.includes(site.id) }"
            :aria-pressed="selectedSites.includes(site.id)"
            :disabled="!selectedSitesLoaded"
            @click="toggleSelectedSite(site.id)"
          >
            <VIcon v-if="selectedSites.includes(site.id)" icon="mdi-check" size="14" class="mp-site-tile__check" />
            <span>{{ site.name }}</span>
          </button>
        </div>
        <div v-else class="mp-empty-hint">
          <VIcon icon="mdi-radar" size="16" class="mp-empty-hint__icon" />
          <span>暂无可用站点，请先在「站点管理」中添加并启用站点</span>
        </div>
      </VCardText>
    </VCard>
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
