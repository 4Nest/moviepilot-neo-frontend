<script setup lang="ts">
import WorkflowListView from '@/views/workflow/WorkflowListView.vue'
import WorkflowShareView from '@/views/workflow/WorkflowShareView.vue'
import { useI18n } from '@/composables/useChineseText'
import { useDynamicHeaderTab } from '@/composables/useDynamicHeaderTab'
import { useTabWindowMotion } from '@/composables/useTabWindowMotion'
import { getWorkflowTabs } from '@/router/i18n-menu'

// 国际化
const { t } = useI18n()

const route = useRoute()
const ownerRoutePath = route.path || '/workflow'
const isPageActive = ref(true)

const activeTab = ref((route.query.tab as string) || 'list')
const workflowListViewRef = ref<InstanceType<typeof WorkflowListView> | null>(null)

function isCurrentWorkflowRoute() {
  return isPageActive.value && route.path === ownerRoutePath
}

// 获取标签页
const workflowTabs = computed(() => {
  return getWorkflowTabs(t)
})
const { windowMotionClasses } = useTabWindowMotion(
  activeTab,
  computed(() => workflowTabs.value.map(item => item.tab)),
)

function refreshWorkflowList() {
  workflowListViewRef.value?.refresh()
}

function syncTabFromRouteQuery() {
  const nextTab = route.query.tab
  if (typeof nextTab === 'string' && workflowTabs.value.some(item => item.tab === nextTab)) {
    activeTab.value = nextTab
  }
}

onActivated(() => {
  isPageActive.value = true
  if (isCurrentWorkflowRoute()) {
    syncTabFromRouteQuery()
  }
})

onDeactivated(() => {
  isPageActive.value = false
})

watch(
  () => route.query.tab,
  () => {
    // KeepAlive 后台缓存实例不响应他页的同名 ?tab=（如 /subscribe/tv?tab=share），防止后台误切页签
    if (!isCurrentWorkflowRoute()) return
    syncTabFromRouteQuery()
  },
)

// 使用动态标签页
const { registerHeaderTab } = useDynamicHeaderTab()

// 注册动态标签页
registerHeaderTab({
  items: workflowTabs,
  modelValue: activeTab,
  appendButtons: [
    {
      title: t('workflow.quickActions.refresh'),
      icon: 'mdi-refresh',
      variant: 'text',
      class: 'settings-icon-button',
      testId: 'workflow-refresh-btn',
      loading: computed(() => Boolean(workflowListViewRef.value?.isRefreshing)),
      action: () => {
        workflowListViewRef.value?.refresh()
      },
      show: computed(() => activeTab.value === 'list'),
    },
    {
      title: t('workflow.quickActions.importJsonCreate'),
      label: t('workflow.quickActions.importJsonCreate'),
      icon: 'mdi-code-json',
      variant: 'outlined',
      testId: 'workflow-import-json-btn',
      action: () => {
        workflowListViewRef.value?.openImportJsonDialog()
      },
      show: computed(() => activeTab.value === 'list'),
    },
    {
      title: t('workflow.quickActions.createFromTemplate'),
      label: t('workflow.quickActions.createFromTemplate'),
      icon: 'mdi-auto-fix',
      variant: 'outlined',
      testId: 'workflow-template-btn',
      action: () => {
        workflowListViewRef.value?.openTemplateDialog()
      },
      show: computed(() => activeTab.value === 'list'),
    },
    {
      title: t('workflow.quickActions.createWorkflow'),
      label: t('workflow.quickActions.createWorkflow'),
      icon: 'mdi-plus',
      color: 'primary',
      variant: 'flat',
      testId: 'workflow-create-btn',
      action: () => {
        workflowListViewRef.value?.openAddDialog()
      },
      show: computed(() => activeTab.value === 'list'),
    },
  ],
})

// 注册动态标签页
onMounted(() => {
  // 设置初始activeTab值
  if (!activeTab.value && workflowTabs.value.length > 0) {
    activeTab.value = workflowTabs.value[0].tab
  }
})
</script>

<template>
  <div>
    <VWindow
      v-model="activeTab"
      class="disable-tab-transition content-window"
      :class="windowMotionClasses"
      :touch="false"
    >
      <VWindowItem value="list" :transition="false" :reverse-transition="false">
        <div>
          <WorkflowListView ref="workflowListViewRef" />
        </div>
      </VWindowItem>
      <VWindowItem value="share" :transition="false" :reverse-transition="false">
        <div>
          <WorkflowShareView @update="refreshWorkflowList" />
        </div>
      </VWindowItem>
    </VWindow>
  </div>
</template>

<style scoped>
.content-window {
  margin-block-start: 0;
}
</style>
