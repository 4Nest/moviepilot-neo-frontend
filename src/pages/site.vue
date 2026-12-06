<script setup lang="ts">
import { useRoute, useRouter } from 'vue-router'
import SiteCardListView from '@/views/site/SiteCardListView.vue'
import { useI18n } from '@/composables/useChineseText'
import { useDynamicHeaderTab } from '@/composables/useDynamicHeaderTab'
import { useTabWindowMotion } from '@/composables/useTabWindowMotion'
import { getSiteTabs } from '@/router/i18n-menu'

const AccountSettingSite = defineAsyncComponent(() => import('@/views/setting/AccountSettingSite.vue'))

type SiteTabKey = 'list' | 'setting'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const ownerRoutePath = route.path || '/site'
const isPageActive = ref(true)

const siteTabs = computed(() => getSiteTabs(t))
const validTabs = new Set<SiteTabKey>(['list', 'setting'])

function isValidSiteTab(tab: unknown): tab is SiteTabKey {
  return typeof tab === 'string' && validTabs.has(tab as SiteTabKey)
}

function isCurrentSiteRoute() {
  return isPageActive.value && route.path === ownerRoutePath
}

const initialTab: SiteTabKey = isValidSiteTab(route.query.tab) ? route.query.tab : 'list'
const activeTab = ref<SiteTabKey>(initialTab)
const visitedTabs = ref(new Set<SiteTabKey>([initialTab]))
const siteListViewRef = ref<InstanceType<typeof SiteCardListView> | null>(null)

const { windowMotionClasses } = useTabWindowMotion(
  activeTab,
  computed(() => siteTabs.value.map(item => item.tab)),
)

let pulseDelayTimer: ReturnType<typeof setTimeout> | null = null
let pulseClearTimer: ReturnType<typeof setTimeout> | null = null
let pulsedElement: HTMLElement | null = null
let isUnmounted = false

function clearPulseTimers() {
  if (pulseDelayTimer !== null) {
    clearTimeout(pulseDelayTimer)
    pulseDelayTimer = null
  }
  if (pulseClearTimer !== null) {
    clearTimeout(pulseClearTimer)
    pulseClearTimer = null
  }
  if (pulsedElement) {
    pulsedElement.classList.remove('mp-setting-card--pulse')
    pulsedElement = null
  }
}

function markTabVisited(tab: SiteTabKey) {
  if (visitedTabs.value.has(tab)) return
  const next = new Set(visitedTabs.value)
  next.add(tab)
  visitedTabs.value = next
}

async function scrollAndPulseSection(sectionId: string) {
  clearPulseTimers()
  await nextTick()
  for (let attempt = 0; attempt < 15; attempt++) {
    if (isUnmounted || !isCurrentSiteRoute() || activeTab.value !== 'setting') return
    const target = document.getElementById(sectionId)
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' })
      target.classList.remove('mp-setting-card--pulse')
      void target.offsetWidth
      target.classList.add('mp-setting-card--pulse')
      pulsedElement = target
      pulseClearTimer = setTimeout(() => {
        target.classList.remove('mp-setting-card--pulse')
        if (pulsedElement === target) {
          pulsedElement = null
        }
        pulseClearTimer = null
      }, 1400)
      return
    }
    await new Promise<void>(resolve => {
      pulseDelayTimer = setTimeout(() => {
        pulseDelayTimer = null
        resolve()
      }, 50)
    })
  }
}

function syncFromRouteQuery() {
  const queryTab = route.query.tab
  const nextTab: SiteTabKey = isValidSiteTab(queryTab) ? queryTab : 'list'
  if (activeTab.value !== nextTab) {
    activeTab.value = nextTab
  }
  markTabVisited(nextTab)
  if (nextTab === 'setting' && typeof route.query.section === 'string' && route.query.section.trim()) {
    void scrollAndPulseSection(route.query.section.trim())
  }
}

function handleSitesChanged() {
  siteListViewRef.value?.refresh()
}

function handleStatsChanged() {
  siteListViewRef.value?.refreshStats()
}

const { registerHeaderTab } = useDynamicHeaderTab()
registerHeaderTab({
  items: siteTabs,
  modelValue: activeTab,
})

watch(activeTab, tab => {
  markTabVisited(tab)
  if (!isCurrentSiteRoute()) return
  const expectedQueryTab = tab === 'list' ? undefined : tab
  const currentQueryTab = typeof route.query.tab === 'string' ? route.query.tab : undefined
  if (currentQueryTab !== expectedQueryTab) {
    const nextQuery: Record<string, string | null | (string | null)[]> = { ...route.query }
    if (expectedQueryTab) {
      nextQuery.tab = expectedQueryTab
    } else {
      delete nextQuery.tab
      delete nextQuery.section
    }
    void router.replace({ path: ownerRoutePath, query: nextQuery })
  }
  if (typeof window !== 'undefined' && window.scrollY > 0 && !(tab === 'setting' && route.query.section)) {
    window.scrollTo({ top: 0, behavior: 'auto' })
  }
})

watch(
  () => [route.query.tab, route.query.section],
  () => {
    if (!isCurrentSiteRoute()) return
    syncFromRouteQuery()
  },
)

onMounted(() => {
  syncFromRouteQuery()
})

onActivated(() => {
  isPageActive.value = true
  if (isCurrentSiteRoute()) {
    syncFromRouteQuery()
  }
})

onDeactivated(() => {
  isPageActive.value = false
  clearPulseTimers()
})

onUnmounted(() => {
  isUnmounted = true
  clearPulseTimers()
})
</script>

<template>
  <div class="site-page">
    <VWindow
      v-model="activeTab"
      class="disable-tab-transition site-content-window"
      :class="windowMotionClasses"
      :touch="false"
    >
      <VWindowItem value="list" :transition="false" :reverse-transition="false">
        <SiteCardListView ref="siteListViewRef" hide-title />
      </VWindowItem>
      <VWindowItem value="setting" :transition="false" :reverse-transition="false">
        <AccountSettingSite
          v-if="visitedTabs.has('setting')"
          :active="isPageActive && activeTab === 'setting'"
          @sites-changed="handleSitesChanged"
          @stats-changed="handleStatsChanged"
        />
      </VWindowItem>
    </VWindow>
  </div>
</template>

<style scoped>
.site-page {
  min-inline-size: 0;
}

.site-content-window {
  margin-block-start: 0;
}
</style>
