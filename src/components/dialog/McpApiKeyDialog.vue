<script lang="ts" setup>
import { copyToClipboard } from '@/@core/utils/navigator'
import { getApiErrorMessage, isRequestCanceledError } from '@/api'
import {
  createMcpApiKey,
  listMcpApiKeys,
  revokeMcpApiKey,
  type CreatedMcpApiKey,
  type McpApiKeyItem,
} from '@/api/mcpKeys'
import { useI18n } from '@/composables/useChineseText'
import { formatDateDifference } from '@core/utils/formatters'
import { useToast } from 'vue-toastification'
import { useDisplay } from 'vuetify'

interface Props {
  modelValue: boolean
}

const props = defineProps<Props>()
const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  'update:keyList': [value: McpApiKeyItem[]]
}>()

const { t } = useI18n()
const display = useDisplay()
const $toast = useToast()

const show = computed({
  get: () => props.modelValue,
  set: value => emit('update:modelValue', value),
})

const keyList = ref<McpApiKeyItem[]>([])
const loading = ref(false)
const loadError = ref('')

const keyName = ref('')
const expiresDays = ref<number | null>(null)
const creating = ref(false)

// 一次性明文密钥：弹窗关闭或组件卸载时必须立即清空
const createdSecret = ref<CreatedMcpApiKey | null>(null)

// 内联二次确认吊销状态
const pendingRevokeId = ref<string | null>(null)
const revokingId = ref<string | null>(null)

let listAbortController: AbortController | null = null

const expiryOptions = computed(() => [
  { title: t('profile.mcpKeyExpiryNever'), value: null },
  { title: t('profile.mcpKeyExpiryDays', { days: 7 }), value: 7 },
  { title: t('profile.mcpKeyExpiryDays', { days: 30 }), value: 30 },
  { title: t('profile.mcpKeyExpiryDays', { days: 90 }), value: 90 },
  { title: t('profile.mcpKeyExpiryDays', { days: 365 }), value: 365 },
])

/** 当前实例的 MCP HTTP 接入端点地址。 */
const mcpEndpointUrl = computed(() => {
  if (typeof window === 'undefined') return '/api/v1/mcp'
  return `${window.location.origin}/api/v1/mcp`
})

/** 格式化日期展示（YYYY/MM/DD）。 */
function formatDate(dateStr?: string | null) {
  if (!dateStr) return '-'
  const parsed = new Date(dateStr)
  return Number.isNaN(parsed.getTime()) ? dateStr : parsed.toLocaleDateString('zh-CN')
}

/** 取消在途列表请求。 */
function abortPendingListRequest() {
  if (listAbortController) {
    listAbortController.abort()
    listAbortController = null
  }
}

/** 清除内存中的一次性明文密钥与二次确认状态。 */
function clearTransientState() {
  createdSecret.value = null
  pendingRevokeId.value = null
  keyName.value = ''
  expiresDays.value = null
}

/** 复制指定文本到剪贴板并给出反馈。 */
async function handleCopyText(text: string, successKey: string) {
  if (!text) return
  try {
    const ok = await copyToClipboard(text)
    if (ok) $toast.success(t(successKey))
    else $toast.error(t('profile.mcpKeyCopyFailed'))
  } catch {
    $toast.error(t('profile.mcpKeyCopyFailed'))
  }
}

/** 拉取当前用户的个人 MCP API 密钥列表。 */
async function fetchKeys() {
  abortPendingListRequest()
  const controller = new AbortController()
  listAbortController = controller
  loading.value = true
  loadError.value = ''
  try {
    const items = await listMcpApiKeys(controller.signal)
    if (listAbortController !== controller) return
    keyList.value = items
    emit('update:keyList', items)
  } catch (error) {
    if (isRequestCanceledError(error) || listAbortController !== controller) return
    loadError.value = getApiErrorMessage(error) || t('profile.mcpKeyLoadFailed')
  } finally {
    if (listAbortController === controller) {
      loading.value = false
      listAbortController = null
    }
  }
}

/** 创建个人 MCP API 密钥并在警告条中一次性展示明文。 */
async function handleCreateKey() {
  if (creating.value) return
  const trimmed = keyName.value.trim()
  if (!trimmed) {
    $toast.error(t('profile.mcpKeyNameRequired'))
    return
  }

  creating.value = true
  try {
    const created = await createMcpApiKey({
      name: trimmed,
      expires_days: expiresDays.value,
    })
    createdSecret.value = created
    keyName.value = ''
    expiresDays.value = null
    pendingRevokeId.value = null
    $toast.success(t('profile.mcpKeyCreateSuccess'))
    await fetchKeys()
  } catch (error) {
    $toast.error(getApiErrorMessage(error) || t('profile.mcpKeyCreateFailed'))
  } finally {
    creating.value = false
  }
}

/** 发起吊销二次确认或正式执行吊销。 */
async function handleRevokeKey(keyId: string) {
  if (revokingId.value) return
  if (pendingRevokeId.value !== keyId) {
    pendingRevokeId.value = keyId
    return
  }

  revokingId.value = keyId
  try {
    await revokeMcpApiKey(keyId)
    if (createdSecret.value?.key_id === keyId) {
      createdSecret.value = null
    }
    pendingRevokeId.value = null
    $toast.success(t('profile.mcpKeyRevokeSuccess'))
    await fetchKeys()
  } catch (error) {
    $toast.error(getApiErrorMessage(error) || t('profile.mcpKeyRevokeFailed'))
  } finally {
    revokingId.value = null
  }
}

watch(
  () => props.modelValue,
  val => {
    if (val) {
      clearTransientState()
      void fetchKeys()
    } else {
      abortPendingListRequest()
      clearTransientState()
    }
  },
  { immediate: true },
)

onUnmounted(() => {
  abortPendingListRequest()
  clearTransientState()
})
</script>

<template>
  <VDialog v-model="show" max-width="44rem" scrollable :fullscreen="!display.mdAndUp.value">
    <VCard class="mp-dialog-card">
      <VCardItem class="mp-dialog-header">
        <template #prepend>
          <VIcon icon="mdi-key-chain-variant" size="20" class="me-2 text-primary" />
        </template>
        <VCardTitle>
          {{ t('profile.mcpKeyManagement') }}
        </VCardTitle>
      </VCardItem>
      <VDialogCloseBtn @click="show = false" />
      <hr class="mp-hairline" />

      <VCardText class="mp-dialog-body mcp-key-body">
        <!-- 接入地址与请求头安全提示 -->
        <div class="mcp-endpoint-bar mp-well">
          <div class="mcp-endpoint-meta">
            <span class="mcp-endpoint-label">{{ t('profile.mcpEndpointLabel') }}</span>
            <code class="mcp-endpoint-url" data-testid="mcp-endpoint-url">{{ mcpEndpointUrl }}</code>
          </div>
          <VBtn
            type="button"
            size="x-small"
            variant="tonal"
            color="primary"
            prepend-icon="mdi-content-copy"
            @click="handleCopyText(mcpEndpointUrl, 'profile.mcpEndpointCopied')"
          >
            {{ t('profile.mcpKeyCopy') }}
          </VBtn>
        </div>

        <div class="mp-inline-note mp-inline-note--info mcp-key-note">
          <VIcon icon="mdi-shield-key-outline" size="18" />
          <span>{{ t('profile.mcpKeyHeaderHint') }}</span>
        </div>

        <!-- 一次性完整明文提示条 -->
        <div
          v-if="createdSecret"
          role="status"
          data-testid="mcp-created-secret-banner"
          class="mp-inline-note mp-inline-note--warning mcp-secret-banner"
        >
          <div class="mcp-secret-banner__head">
            <div class="mcp-secret-banner__title">
              <VIcon icon="mdi-alert-outline" size="17" />
              <span>{{ t('profile.mcpKeyCreatedOnceTip') }}</span>
            </div>
            <VBtn
              type="button"
              size="x-small"
              variant="flat"
              color="warning"
              prepend-icon="mdi-content-copy"
              @click="handleCopyText(createdSecret.api_key, 'profile.mcpKeyCopied')"
            >
              {{ t('profile.mcpKeyCopySecret') }}
            </VBtn>
          </div>
          <code class="mcp-secret-code" data-testid="mcp-created-secret-value">{{ createdSecret.api_key }}</code>
        </div>

        <!-- 签发新密钥表单 -->
        <div class="mcp-create-panel mp-well">
          <h5 class="mcp-create-panel__title">{{ t('profile.mcpKeyCreateTitle') }}</h5>
          <VForm class="mcp-create-form" @submit.prevent="handleCreateKey">
            <div class="mcp-create-fields">
              <VTextField
                v-model="keyName"
                :label="t('profile.mcpKeyName')"
                :placeholder="t('profile.mcpKeyNamePlaceholder')"
                :disabled="creating"
                maxlength="64"
                variant="outlined"
                bg-color="surface"
                density="compact"
                hide-details
                prepend-inner-icon="mdi-tag-outline"
              />
              <VSelect
                v-model="expiresDays"
                :label="t('profile.mcpKeyExpiry')"
                :items="expiryOptions"
                :disabled="creating"
                item-title="title"
                item-value="value"
                variant="outlined"
                bg-color="surface"
                density="compact"
                hide-details
                class="mcp-expiry-select"
              />
            </div>
            <div>
              <VBtn
                color="primary"
                variant="flat"
                size="small"
                type="submit"
                :loading="creating"
                :disabled="creating || !keyName.trim()"
                prepend-icon="mdi-plus"
                class="px-4"
              >
                {{ t('profile.mcpKeyCreateButton') }}
              </VBtn>
            </div>
          </VForm>
        </div>

        <!-- 加载中 / 失败重试 / 密钥列表 -->
        <div v-if="loading && keyList.length === 0" class="mcp-loading-row">
          <VProgressCircular indeterminate size="18" width="2" color="primary" />
          <span class="text-body-2 text-medium-emphasis">{{ t('common.loading') }}</span>
        </div>

        <div v-else-if="loadError" role="alert" class="mp-inline-note mp-inline-note--error mcp-error-bar">
          <VIcon icon="mdi-alert-circle-outline" size="18" />
          <span class="flex-grow-1">{{ loadError }}</span>
          <VBtn type="button" size="x-small" variant="tonal" color="error" @click="fetchKeys">
            {{ t('profile.mcpKeyRetry') }}
          </VBtn>
        </div>

        <div v-else-if="keyList.length > 0" class="mcp-key-list mp-list-group">
          <div
            v-for="item in keyList"
            :key="item.key_id"
            class="mcp-key-row"
            :data-testid="`mcp-key-row-${item.key_id}`"
          >
            <div class="mcp-key-row__info">
              <div class="mcp-key-row__title-line">
                <span class="mcp-key-row__name text-truncate">{{ item.name }}</span>
                <code class="mcp-key-row__prefix">{{ item.key_prefix }}</code>
                <VChip v-if="item.is_expired" color="error" variant="tonal" size="x-small">
                  {{ t('profile.mcpKeyExpired') }}
                </VChip>
              </div>
              <div class="mcp-key-row__meta text-caption text-medium-emphasis">
                <span>{{ t('profile.createdAt') }} {{ formatDate(item.created_at) }}</span>
                <span>
                  {{
                    item.expires_at
                      ? `${t('profile.mcpKeyExpiresAt')} ${formatDate(item.expires_at)}`
                      : t('profile.mcpKeyExpiryNever')
                  }}
                </span>
                <span v-if="item.last_used_at">
                  {{ t('profile.lastUsedAt') }} {{ formatDateDifference(item.last_used_at) }}
                </span>
                <span v-else>{{ t('profile.mcpKeyNeverUsed') }}</span>
              </div>
            </div>

            <div class="mcp-key-row__actions">
              <template v-if="pendingRevokeId === item.key_id">
                <VBtn
                  type="button"
                  size="x-small"
                  variant="flat"
                  color="error"
                  :loading="revokingId === item.key_id"
                  @click="handleRevokeKey(item.key_id)"
                >
                  {{ t('profile.mcpKeyConfirmRevoke') }}
                </VBtn>
                <VBtn
                  type="button"
                  size="x-small"
                  variant="text"
                  color="secondary"
                  :disabled="revokingId === item.key_id"
                  @click="pendingRevokeId = null"
                >
                  {{ t('common.cancel') }}
                </VBtn>
              </template>
              <VBtn
                v-else
                type="button"
                variant="tonal"
                color="error"
                size="small"
                icon="mdi-trash-can-outline"
                :aria-label="t('profile.mcpKeyRevoke')"
                @click="handleRevokeKey(item.key_id)"
              />
            </div>
          </div>
        </div>

        <div v-else class="mp-inline-note mp-inline-note--info mcp-key-note">
          <VIcon icon="mdi-information-outline" size="18" />
          <span>{{ t('profile.mcpKeyEmpty') }}</span>
        </div>
      </VCardText>

      <hr class="mp-hairline" />
      <VCardActions class="app-dialog-actions mp-dialog-footer">
        <VSpacer />
        <VBtn color="default" variant="tonal" size="small" class="px-4" @click="show = false">
          {{ t('common.close') }}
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
  padding-block: 18px !important;
  padding-inline: 22px !important;
}

.mp-dialog-footer {
  gap: 8px;
  padding-block: 10px !important;
  padding-inline: 20px !important;
}

.mcp-key-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.mcp-endpoint-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-block: 10px;
  padding-inline: 14px;
}

.mcp-endpoint-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-inline-size: 0;
}

.mcp-endpoint-label {
  color: rgba(var(--v-theme-on-surface), 0.62);
  font-size: 12px;
  font-weight: 500;
}

.mcp-endpoint-url {
  color: rgba(var(--v-theme-on-surface), 0.9);
  font-family: var(--mp-font-mono, monospace);
  font-size: 12.5px;
  overflow-wrap: anywhere;
}

.mcp-key-note {
  font-size: 0.8125rem;
}

.mcp-secret-banner {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  font-size: 0.8125rem;
  gap: 8px;
}

.mcp-secret-banner__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.mcp-secret-banner__title {
  display: inline-flex;
  align-items: center;
  font-weight: 600;
  gap: 6px;
}

.mcp-secret-code {
  display: block;
  border: 1px solid var(--mp-border-subtle);
  border-radius: 6px;
  background: rgb(var(--v-theme-surface));
  color: rgba(var(--v-theme-on-surface), 0.94);
  font-family: var(--mp-font-mono, monospace);
  font-size: 12px;
  overflow-wrap: anywhere;
  padding-block: 8px;
  padding-inline: 10px;
  user-select: all;
}

.mcp-create-panel {
  padding-block: 14px;
  padding-inline: 16px;
}

.mcp-create-panel__title {
  color: rgba(var(--v-theme-on-surface), 0.92);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.4;
  margin-block: 0 10px;
  margin-inline: 0;
}

.mcp-create-form {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.mcp-create-fields {
  display: grid;
  gap: 10px;
  grid-template-columns: minmax(0, 1fr) 150px;
}

.mcp-loading-row {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding-block: 18px;
  padding-inline: 0;
}

.mcp-error-bar {
  align-items: center;
  font-size: 0.8125rem;
}

.mcp-key-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-block: 10px;
  padding-inline: 14px;
}

.mcp-key-row + .mcp-key-row {
  border-block-start: 1px solid var(--mp-hairline);
}

.mcp-key-row__info {
  flex: 1 1 auto;
  min-inline-size: 0;
}

.mcp-key-row__title-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-block-end: 3px;
}

.mcp-key-row__name {
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.4;
}

.mcp-key-row__prefix {
  border-radius: 4px;
  background: rgba(var(--v-theme-on-surface), 0.06);
  color: rgba(var(--v-theme-on-surface), 0.72);
  font-family: var(--mp-font-mono, monospace);
  font-size: 11.5px;
  padding-block: 1px;
  padding-inline: 6px;
}

.mcp-key-row__meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
}

.mcp-key-row__actions {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 4px;
}

@media (width <= 599.98px) {
  .mp-dialog-body {
    padding-block: 16px !important;
    padding-inline: 16px !important;
  }

  .mcp-create-fields {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
