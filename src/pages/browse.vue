<script setup lang="ts">
import type { LocationQuery } from 'vue-router'
import MediaCardListView from '@/views/discover/MediaCardListView.vue'
import PersonCardListView from '@/views/discover/PersonCardListView.vue'
import { useI18n } from '@/composables/useChineseText'

const { t } = useI18n()

const props = defineProps({
  // `/browse/:paths+` 捕获的 API 路径段。
  paths: {
    type: Array as PropType<string[]>,
    required: true,
  },
})

const route = useRoute()

// keepAliveByFullPath 下每个 /browse/* 实例归属固定路由，挂载时快照参数，防止跨页路由变更污染失活实例。
const ownerFullPath = route.fullPath
const ownerApiPath = props.paths.join('/')
const ownerQuery: LocationQuery = { ...route.query }
const isActive = ref(true)

onActivated(() => {
  isActive.value = true
})

onDeactivated(() => {
  isActive.value = false
})

const type = computed(() => ownerQuery.type?.toString())

const title = computed(() => {
  const rawTitle = ownerQuery.title?.toString()
  if (type.value === 'person') return `${t('browse.actor')}: ${rawTitle ?? ''}`
  return rawTitle
})

const showScrollToTop = computed(
  () =>
    isActive.value &&
    route.fullPath === ownerFullPath &&
    (route.path === '/browse' || route.path.startsWith('/browse/')),
)
</script>

<template>
  <div>
    <VPageContentTitle :title="title" />
    <PersonCardListView v-if="type === 'person'" :apipath="ownerApiPath" :params="ownerQuery" />
    <MediaCardListView v-else :apipath="ownerApiPath" :params="ownerQuery" />
    <Teleport v-if="showScrollToTop" to="body">
      <VScrollToTopBtn />
    </Teleport>
  </div>
</template>
