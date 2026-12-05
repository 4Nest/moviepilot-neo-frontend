<script lang="ts" setup>
import api from '@/api'
import type { DownloadingInfo } from '@/api/types'
import NoDataFound from '@/components/states/NoDataFound.vue'
import DownloadingCard from '@/components/cards/DownloadingCard.vue'
import ProgressiveCardGrid from '@/components/misc/ProgressiveCardGrid.vue'
import { useI18n } from '@/composables/useChineseText'
import { useBackground } from '@/composables/useBackground'
import { useKeepAliveRefresh } from '@/composables/useKeepAliveRefresh'

// 国际化
const { t } = useI18n()
const { useConditionalDataRefresh } = useBackground()

// 定义输入参数
const props = defineProps<{
  name: string
  active?: boolean
}>()

// 数据列表
const dataList = ref<DownloadingInfo[]>([])

// 是否刷新过
const isRefreshed = ref(false)

// 首请求或空列表请求失败时的错误状态（避免永久转圈或误判为空状态）
const loadError = ref(false)

// 请求序号与乐观删除状态，避免在途 3s 轮询把已删除任务回写造成“回弹”
let fetchRequestSeed = 0
let mutationVersion = 0
const pendingRemovedHashes = new Set<string>()

// 获取当前下载器的任务快照
async function fetchData() {
  const requestSeed = ++fetchRequestSeed
  const startMutationVersion = mutationVersion
  try {
    const response = await api.get('download/', { params: { name: props.name } })
    if (requestSeed !== fetchRequestSeed) return

    const nextList = Array.isArray(response) ? (response as DownloadingInfo[]) : []
    if (startMutationVersion !== mutationVersion) {
      // 请求在途期间发生了本地乐观删，过滤掉待删项防止旧快照回写造成“回弹”
      dataList.value = nextList.filter(item => !item.hash || !pendingRemovedHashes.has(item.hash))
    } else {
      // 本轮请求发起于最近一次删除之后，以服务端最新权威快照为准并清空待删集，
      // 防止删除实际未生效或用户重下同一 hash 种子时任务被永久隐藏
      pendingRemovedHashes.clear()
      dataList.value = nextList
    }
    loadError.value = false
    isRefreshed.value = true
  } catch (error) {
    if (requestSeed !== fetchRequestSeed) return
    console.error(error)
    isRefreshed.value = true
    if (dataList.value.length === 0) {
      loadError.value = true
    }
  }
}

// 立即从本地列表剔除已删除任务，释放网格单元并触发后方卡片弹性补位
function removeDownloadItem(hash?: string) {
  if (!hash) return
  mutationVersion += 1
  pendingRemovedHashes.add(hash)
  dataList.value = dataList.value.filter(item => item.hash !== hash)
}

// 每个下载器独立持有刷新身份，非活动标签不占用轮询资源。
useConditionalDataRefresh(
  `downloading-list-${props.name}`,
  fetchData,
  computed(() => props.active !== false),
  3000, // 3秒间隔
  false, // 初始加载交给 keep-alive 页面自身，避免同时发起两次请求
)

onMounted(fetchData)

useKeepAliveRefresh(fetchData, {
  active: computed(() => props.active !== false),
})

defineExpose({ fetchData })
</script>

<template>
  <LoadingBanner v-if="!isRefreshed" class="mt-10" />
  <div v-else-if="dataList.length > 0" class="downloading-list-view">
    <ProgressiveCardGrid
      :items="dataList"
      :get-item-key="item => item.hash || item.name"
      :min-item-width="340"
      :gap="14"
      :estimated-item-height="215"
    >
      <template #default="{ item }">
        <DownloadingCard :info="item" :downloader-name="props.name" @remove="removeDownloadItem" />
      </template>
    </ProgressiveCardGrid>
  </div>
  <div v-else-if="loadError" class="downloading-list-error" data-testid="downloading-load-error">
    <VIcon icon="mdi-alert-circle-outline" size="32" color="error" class="mb-2" />
    <div class="text-body-1 mb-3">{{ t('common.serverConnectionFailed') }}</div>
    <VBtn color="primary" variant="tonal" size="small" @click="fetchData">
      {{ t('common.retry') }}
    </VBtn>
  </div>
  <NoDataFound
    v-else
    error-code="404"
    :error-title="t('downloading.noTask')"
    :error-description="t('downloading.noTaskDescription')"
  />
</template>

<style scoped>
.downloading-list-view {
  min-inline-size: 0;
}

.downloading-list-error {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding-block: 48px;
  text-align: center;
}

@media (width <= 600px) {
  .downloading-list-view :deep(.progressive-card-grid__track) {
    gap: 10px !important;
  }
}
</style>
