<script setup lang="ts">
import { useDisplay } from 'vuetify'
import type { Plugin, RenderProps } from '@/api/types'
import { isNullOrEmptyObject } from '@/@core/utils'
import api from '@/api'
import { useToast } from 'vue-toastification'
import FormRender from '../render/FormRender.vue'
import ProgressDialog from '../dialog/ProgressDialog.vue'
import { useI18n } from '@/composables/useChineseText'
import { loadRemoteComponent } from '@/utils/federationLoader'
import { usePluginNativeSubscribe } from '@/composables/usePluginNativeSubscribe'
import { usePluginStyleLease } from '@/composables/usePluginStyleLease'
import { usePluginSidebarNavStore } from '@/stores/pluginSidebarNav'
import { useRetryableRemoteComponent } from '@/composables/useRetryableRemoteComponent'

// 国际化
const { t } = useI18n()

// 输入参数
const props = defineProps({
  plugin: {
    type: Object as PropType<Plugin>,
  },
})

// 定义事件
const emit = defineEmits(['close', 'save', 'switch'])

// 显示器宽度
const display = useDisplay()

// 插件配置表单数据
const pluginConfigForm = ref<Record<string, unknown>>({})

// 插件表单配置项
const pluginFormItems = ref<RenderProps[]>([])

// 进度框与保存锁
const progressDialog = ref(false)
const saving = ref(false)

// 进度文字
const progressText = ref('')

// 提示框
const $toast = useToast()

// 向联邦插件提供主应用 Toast，避免远程组件自行创建通知容器。
provide('moviepilot:toast', $toast)

// 配置联邦组件沿用与其它插件宿主一致的原生订阅能力。
const nativeSubscribe = usePluginNativeSubscribe()
provide('moviepilot:nativeSubscribe', nativeSubscribe)

const pluginSidebarNavStore = usePluginSidebarNavStore()

// 是否刷新
const isRefreshed = ref(false)

// 只有成功取得合法表单响应时才允许展示空配置状态。
const loadError = ref(false)
// 联邦远程组件运行期渲染错误边界状态与重挂 key
const remoteRenderError = ref<string | null>(null)
const remoteRenderKey = ref(0)

// 渲染模式: 'vuetify' 或 'vue'
type PluginRenderMode = 'vue' | 'vuetify'
const renderMode = ref<PluginRenderMode>('vuetify')

// Vue 联邦配置页挂载期间保持样式租约，关闭弹窗后立即停用对应样式表。
usePluginStyleLease(() => (renderMode.value === 'vue' && props.plugin?.id ? [props.plugin.id] : []))

// 插件未声明布局偏好时沿用标准配置弹窗宽度。
const dialogMaxWidth = ref('60rem')

interface PluginConfigLayout {
  /** 插件配置界面期望的最大宽度，使用合法 CSS 尺寸。 */
  maxWidth?: string
}

function isPluginRenderMode(value: unknown): value is PluginRenderMode {
  return value === 'vue' || value === 'vuetify'
}

// 记录异步加载阶段已由 useRetryableRemoteComponent 接管的错误，避免覆盖其内置重试 UI
const asyncLoadErrors = new WeakSet<object>()

// Vue 模式：动态加载的组件
const dynamicComponent = useRetryableRemoteComponent(async () => {
  try {
    if (!props.plugin?.id) {
      throw new Error('插件ID不存在')
    }

    // 动态加载远程组件
    const module = await loadRemoteComponent(props.plugin.id, 'Config')

    // 直接返回加载的组件，无需再获取default
    return module
  } catch (error) {
    if (error && typeof error === 'object') {
      asyncLoadErrors.add(error)
    }
    console.error('加载远程组件失败:', error)
    throw error
  }
})

// 捕获 Vue 联邦远程组件运行期错误，降级为可重试错误卡片而非弹窗白屏崩溃
onErrorCaptured((error, _instance, info) => {
  if (renderMode.value !== 'vue') return true
  if (info === 'async component loader' || (error && typeof error === 'object' && asyncLoadErrors.has(error))) {
    return false
  }
  console.error('插件配置远程组件渲染异常:', error)
  remoteRenderError.value = error instanceof Error && error.message ? error.message : '插件配置界面渲染失败，请稍后重试'
  return false
})

function retryRemoteComponent() {
  remoteRenderError.value = null
  remoteRenderKey.value += 1
}

//调用API读取UI和配置数据
async function loadPluginUIData() {
  // 重置
  isRefreshed.value = false
  loadError.value = false
  remoteRenderError.value = null
  pluginFormItems.value = []
  pluginConfigForm.value = {}
  renderMode.value = 'vuetify'
  dialogMaxWidth.value = '60rem'

  try {
    // 获取UI定义
    const result = (await api.get(`plugin/form/${props.plugin?.id}`)) as {
      conf?: RenderProps[]
      model?: Record<string, unknown>
      render_mode?: string
    }
    if (!result || !isPluginRenderMode(result.render_mode)) {
      console.error(`插件 ${props.plugin?.plugin_name} UI数据加载失败：无效的响应`)
      loadError.value = true
      return
    }
    renderMode.value = result.render_mode
    if (renderMode.value === 'vue') {
      // Vue模式下，初始配置在同一个API返回
      if (result.model && !isNullOrEmptyObject(result.model)) {
        pluginConfigForm.value = result.model
      }
    } else {
      // Vuetify模式
      pluginFormItems.value = result.conf || []
      if (result.model) {
        pluginConfigForm.value = result.model
      }
    }
  } catch (error) {
    console.error(error)
    loadError.value = true
  } finally {
    isRefreshed.value = true
  }
}

// 处理 Vue 组件触发的保存事件
function handleVueComponentSave(newConfig: Record<string, unknown>) {
  pluginConfigForm.value = newConfig
  savePluginConf()
}

// 联邦配置组件可按自身布局密度覆盖宿主弹窗宽度。
function handleVueComponentLayout(layout?: PluginConfigLayout | null) {
  const maxWidth = typeof layout?.maxWidth === 'string' ? layout.maxWidth.trim() : ''
  dialogMaxWidth.value = maxWidth || '60rem'
}

// 调用API保存配置数据
async function savePluginConf() {
  if (saving.value) return
  saving.value = true
  // 显示等待提示框
  progressDialog.value = true
  progressText.value = t('dialog.pluginConfig.saving', { name: props.plugin?.plugin_name })
  try {
    const result = (await api.put(`plugin/${props.plugin?.id}`, pluginConfigForm.value)) as {
      message?: string
      success: boolean
    }
    if (result.success) {
      $toast.success(t('dialog.pluginConfig.saveSuccess', { name: props.plugin?.plugin_name }))
      // 通知父组件刷新
      emit('save')
      // 导航声明可能由插件配置控制；刷新失败不改变已经成功的配置保存结果。
      void pluginSidebarNavStore.ensureSidebarNav(true).catch(error => console.error(error))
    } else {
      $toast.error(t('dialog.pluginConfig.saveFailed', { name: props.plugin?.plugin_name, message: result.message }))
    }
  } catch (error) {
    console.error(error)
    const message = error instanceof Error ? error.message : String(error)
    $toast.error(t('dialog.pluginConfig.saveFailed', { name: props.plugin?.plugin_name, message }))
  } finally {
    saving.value = false
    progressDialog.value = false
  }
}

onBeforeMount(async () => {
  await loadPluginUIData()
})
</script>
<template>
  <VDialog scrollable :persistent="saving" :max-width="dialogMaxWidth" :fullscreen="!display.mdAndUp.value">
    <!-- Vuetify 渲染模式 -->
    <VCard v-if="renderMode === 'vuetify'" class="mp-dialog-card">
      <VCardItem class="mp-dialog-header">
        <template #prepend>
          <VIcon icon="mdi-puzzle-edit-outline" size="20" class="me-2 text-primary" />
        </template>
        <VCardTitle>{{ t('dialog.pluginConfig.title') }}</VCardTitle>
        <VCardSubtitle v-if="props.plugin?.plugin_name">{{ props.plugin.plugin_name }}</VCardSubtitle>
      </VCardItem>
      <VDialogCloseBtn :disabled="saving" @click="emit('close')" />
      <VDivider />
      <LoadingBanner v-if="!isRefreshed" class="my-6" />
      <VCardText v-else-if="loadError" class="mp-dialog-body">
        <VAlert type="error" variant="tonal" title="配置加载失败">
          <div>插件配置加载失败，请稍后重试</div>
          <VBtn class="mt-3" color="error" variant="tonal" size="small" @click="loadPluginUIData">重试</VBtn>
        </VAlert>
      </VCardText>
      <VCardText v-else class="mp-dialog-body">
        <div class="plugin-vuetify-form">
          <FormRender v-for="(item, index) in pluginFormItems" :key="index" :config="item" :model="pluginConfigForm" />
          <div v-if="!pluginFormItems || pluginFormItems.length === 0" class="text-medium-emphasis text-center py-6">
            此插件没有可配置项
          </div>
        </div>
      </VCardText>
      <VDivider />
      <VCardActions class="app-dialog-actions mp-dialog-footer">
        <VBtn
          v-if="props.plugin?.has_page"
          color="default"
          variant="outlined"
          size="small"
          prepend-icon="mdi-database-eye-outline"
          :disabled="saving"
          @click="emit('switch')"
        >
          {{ t('dialog.pluginConfig.viewData') }}
        </VBtn>
        <VSpacer />
        <VBtn color="default" variant="text" size="small" :disabled="saving" @click="emit('close')">
          {{ t('common.cancel') }}
        </VBtn>
        <!-- 只有Vuetify模式显示默认保存按钮，Vue模式由组件内部控制 -->
        <VBtn
          v-if="isRefreshed && !loadError && renderMode === 'vuetify'"
          color="primary"
          variant="flat"
          size="small"
          class="px-4"
          :loading="saving"
          :disabled="saving"
          @click="savePluginConf"
        >
          保存
        </VBtn>
      </VCardActions>
    </VCard>
    <!-- Vue 渲染模式 -->
    <VCard v-else-if="renderMode === 'vue'" class="plugin-vue-card">
      <VDialogCloseBtn class="plugin-vue-fallback-close" :disabled="saving" @click="emit('close')" />
      <VCardText v-if="remoteRenderError" class="mp-dialog-body" data-testid="remote-config-error-boundary">
        <VAlert type="error" variant="tonal" title="插件配置渲染异常">
          <div>{{ remoteRenderError }}</div>
          <div class="d-flex align-center ga-2 mt-3">
            <VBtn color="error" variant="tonal" size="small" @click="retryRemoteComponent">重试</VBtn>
            <VBtn color="default" variant="text" size="small" @click="emit('close')">关闭</VBtn>
          </div>
        </VAlert>
      </VCardText>
      <VCardText v-else class="pa-0">
        <component
          :is="dynamicComponent"
          :key="remoteRenderKey"
          :initial-config="pluginConfigForm"
          :api="api"
          :native-subscribe="nativeSubscribe"
          @save="handleVueComponentSave"
          @layout="handleVueComponentLayout"
          @switch="emit('switch')"
          @close="emit('close')"
        />
      </VCardText>
    </VCard>

    <!-- 进度框 -->
    <ProgressDialog v-if="progressDialog" v-model="progressDialog" :text="progressText" />
  </VDialog>
</template>

<style lang="scss" scoped>
.plugin-vue-card {
  position: relative;
}

.plugin-vue-fallback-close {
  z-index: 10;
}

.mp-dialog-header {
  padding-block: 18px 12px;
  padding-inline: 26px 52px;
}

.mp-dialog-body {
  padding: 20px 26px !important;
}

.mp-dialog-footer {
  gap: 10px;
  padding: 14px 26px !important;
}

.plugin-vuetify-form {
  display: flex;
  flex-direction: column;
  gap: 8px;

  :deep(.v-col > :is(.v-switch, .v-checkbox):only-child) {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    padding: 4px 12px;
    border: 1px solid var(--mp-border-subtle);
    border-radius: 8px;
    background: var(--mp-item-bg);
    inline-size: 100%;
    margin: 0;
    min-block-size: 36px;
    transition: border-color 0.15s ease;

    &:hover {
      border-color: var(--mp-border-card);
    }

    .v-input__control {
      flex: 1 1 auto;
      min-inline-size: 0;
    }

    .v-selection-control {
      align-items: center;
      min-block-size: 24px;
    }

    .v-label {
      color: rgba(var(--v-theme-on-surface), 0.9);
      font-size: 13px;
      font-weight: 500;
      line-height: 1.35;
      opacity: 1;
    }

    .v-input__details:not(:has(.v-messages__message)) {
      display: none;
      min-block-size: 0;
      padding: 0;
    }

    .v-input__details:has(.v-messages__message) {
      flex: 0 0 100%;
      font-size: 11.5px;
      line-height: 1.35;
      min-block-size: 0;
      padding-block: 2px 0;
      padding-inline: 0;
    }
  }

  :deep(.v-alert:not(.v-alert--density-compact)) {
    font-size: 12.5px;
    line-height: 1.5;
    padding: 10px 12px;

    .v-alert-title {
      font-size: 13px;
      line-height: 1.4;
      margin-block-end: 2px;
    }

    .v-alert__prepend {
      margin-inline-end: 10px;
    }
  }
}

@media (max-width: 599.98px) {
  .mp-dialog-body {
    padding: 16px !important;
  }
}
</style>
