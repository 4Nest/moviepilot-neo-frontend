<script lang="ts" setup>
import api from '@/api'
import type { Person } from '@/api/types'
import PersonCard from '@/components/cards/PersonCard.vue'
import ProgressiveCardGrid from '@/components/misc/ProgressiveCardGrid.vue'
import NoDataFound from '@/components/states/NoDataFound.vue'
import { useI18n } from '@/composables/useChineseText'
import { usePosterCardLayout } from '@/composables/usePosterCardLayout'

const { t } = useI18n()
const { minItemWidth: gridMinItemWidth, gap: gridGap } = usePosterCardLayout()

// 输入参数
const props = defineProps({
  apipath: String,
  params: Object as PropType<Record<string, unknown>>,
  type: String,
})

// 判断是否有滚动条
function hasScroll() {
  return document.body.scrollHeight - (window.innerHeight || document.documentElement.clientHeight) > 2
}

// 当前页码
const page = ref(1)

// 是否加载中
const loading = ref(false)

// 是否加载完成
const isRefreshed = ref(false)

// 首次成功响应前，请求失败只展示错误和重试入口。
const loadFailed = ref(false)

// 使用 shallowRef 避免长列表中的深层代理开销
const dataList = shallowRef<Person[]>([])

// 防止重复人物项和相同分页反复触发无限请求
const seenKeys = new Set<string>()
const seenPageSignatures = new Set<string>()
const MAX_AUTO_FILL_PAGES = 20
let isUnmounted = false

function getPersonIdentity(item: Person) {
  return JSON.stringify([item?.source ?? null, item?.id ?? null, item?.name ?? null])
}

function deduplicate(items: Person[]): Person[] {
  return items.filter(item => {
    const key = getPersonIdentity(item)
    if (seenKeys.has(key)) {
      return false
    }
    seenKeys.add(key)
    return true
  })
}

function appendData(items: Person[]) {
  if (!items.length) return
  dataList.value = dataList.value.concat(items)
}

async function loadPageData() {
  const res = await api.get(props.apipath!, {
    params: getParams(),
  })
  const rawData = Array.isArray(res) ? (res as Person[]).filter(Boolean) : []
  const pageSignature = [...new Set(rawData.map(getPersonIdentity))].sort().join('\n')
  const isTerminal = rawData.length === 0 || seenPageSignatures.has(pageSignature)

  if (!isTerminal) seenPageSignatures.add(pageSignature)

  return {
    isTerminal,
    uniqueData: isTerminal ? [] : deduplicate(rawData),
  }
}

// 拼装参数：组件自维护递增 page 始终优先于透传的 route query.page
function getParams() {
  return {
    ...props.params,
    page: page.value,
  }
}

// 获取列表数据
async function fetchData({ done }: { done: (status: 'empty' | 'error' | 'loading' | 'ok') => void }) {
  if (!props.apipath) {
    done('empty')
    return
  }

  // 如果正在加载中，直接返回
  if (loading.value) {
    done('ok')
    return
  }

  loading.value = true
  loadFailed.value = false
  try {
    // 加载到满屏或者加载出错
    if (!hasScroll()) {
      let autoFillCount = 0
      while (!hasScroll() && !isUnmounted && autoFillCount < MAX_AUTO_FILL_PAGES) {
        autoFillCount += 1
        const { isTerminal, uniqueData } = await loadPageData()
        if (isUnmounted) return
        isRefreshed.value = true
        if (isTerminal) {
          done('empty')
          return
        }
        appendData(uniqueData)
        page.value++
        await nextTick()
      }
    } else {
      const { isTerminal, uniqueData } = await loadPageData()
      if (isUnmounted) return
      isRefreshed.value = true
      if (isTerminal) {
        done('empty')
        return
      }
      appendData(uniqueData)
      page.value++
    }
    done('ok')
  } catch (error) {
    if (isUnmounted) return
    console.error(error)
    loadFailed.value = true
    // 返回加载失败
    done('error')
  } finally {
    loading.value = false
  }
}

onUnmounted(() => {
  isUnmounted = true
})
</script>

<template>
  <LoadingBanner v-if="!isRefreshed && !loadFailed" class="mt-12" />
  <VInfiniteScroll
    mode="intersect"
    side="end"
    :items="dataList"
    :margin="dataList.length > 0 ? 600 : 0"
    class="overflow-visible pt-3"
    @load="fetchData"
  >
    <template #loading />
    <template #empty />
    <template #error="{ props: retryProps }">
      <div class="d-flex flex-column align-center ga-2 py-4" role="alert">
        <span class="text-body-2 text-medium-emphasis">{{ t('error.networkError') }}</span>
        <VBtn v-bind="retryProps" prepend-icon="mdi-refresh" size="small" variant="tonal">
          {{ t('common.retry') }}
        </VBtn>
      </div>
    </template>
    <ProgressiveCardGrid
      v-if="dataList.length > 0"
      :items="dataList"
      :min-item-width="gridMinItemWidth"
      :gap="gridGap"
      :item-aspect-ratio="1.5"
      :get-item-key="getPersonIdentity"
      tabindex="0"
    >
      <template #default="{ item }">
        <PersonCard :person="item" />
      </template>
    </ProgressiveCardGrid>
    <NoDataFound
      v-if="dataList.length === 0 && isRefreshed"
      error-code="404"
      :error-title="t('common.noData')"
      :error-description="t('common.noContent')"
    />
  </VInfiniteScroll>
</template>
