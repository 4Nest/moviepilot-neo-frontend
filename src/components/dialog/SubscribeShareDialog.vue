<script lang="ts" setup>
import { useToast } from 'vue-toastification'
import { requiredValidator } from '@/@validators'
import api, { getApiErrorMessage } from '@/api'
import type { Subscribe, SubscribeShare } from '@/api/types'
import { useDisplay } from 'vuetify'
import { formatSeason } from '@/@core/utils/formatters'
import { useI18n } from '@/composables/useChineseText'

// 多语言支持
const { t } = useI18n()

// 显示器宽度
const display = useDisplay()

// 输入参数
const props = defineProps({
  sub: Object as PropType<Subscribe>,
})

// 定义触发的自定义事件
const emit = defineEmits(['close'])

// 分享处理状态
const shareDoing = ref(false)
const shareFormRef = ref()

function buildInitialShareTitle(sub?: Subscribe): string {
  const name = sub?.name?.trim() ?? ''
  const seasonLabel =
    sub?.season === null || sub?.season === undefined ? '' : formatSeason(sub.season.toString()).trim()
  return [name, seasonLabel].filter(Boolean).join(' ')
}

function trimmedRequiredValidator(value: unknown): boolean | string {
  return requiredValidator(typeof value === 'string' ? value.trim() : value)
}

// 订阅分享表单
const shareForm = ref<SubscribeShare>({
  subscribe_id: props.sub?.id ?? 0,
  share_title: buildInitialShareTitle(props.sub),
})

// 分享订阅
async function doShare() {
  if (shareDoing.value) return
  const { valid } = (await shareFormRef.value?.validate()) || { valid: true }
  const shareTitle = shareForm.value.share_title?.trim() ?? ''
  const shareComment = shareForm.value.share_comment?.trim() ?? ''
  const shareUser = shareForm.value.share_user?.trim() ?? ''
  if (!valid || !shareTitle || !shareComment || !shareUser) return
  try {
    shareDoing.value = true
    const payload: SubscribeShare = {
      ...shareForm.value,
      share_title: shareTitle,
      share_comment: shareComment,
      share_user: shareUser,
    }
    const result: { [key: string]: any } = await api.post('subscribe/share', payload)
    // 提示
    if (result.success) {
      $toast.success(t('dialog.subscribeShare.shareSuccess', { name: props.sub?.name }))
      // 通知父组件刷新
      emit('close')
    } else {
      $toast.error(
        t('dialog.subscribeShare.shareFailed', {
          name: props.sub?.name,
          message: result.message || t('subscribe.requestFailed'),
        }),
      )
    }
  } catch (e) {
    console.error(e)
    $toast.error(
      t('dialog.subscribeShare.shareFailed', {
        name: props.sub?.name,
        message: getApiErrorMessage(e) || t('subscribe.requestFailed'),
      }),
    )
  } finally {
    shareDoing.value = false
  }
}

// 提示框
const $toast = useToast()
</script>

<template>
  <VDialog scrollable max-width="34rem" :fullscreen="!display.mdAndUp.value">
    <VCard class="mp-dialog-card">
      <VCardItem class="mp-dialog-header">
        <template #prepend>
          <VIcon icon="mdi-share-outline" size="20" class="me-2 text-primary" />
        </template>
        <VCardTitle>{{ t('dialog.subscribeShare.shareSubscription') }}</VCardTitle>
        <VCardSubtitle>
          {{ props.sub?.name }}
          {{
            props.sub?.season === null || props.sub?.season === undefined
              ? ''
              : t('dialog.subscribeShare.season', { number: props.sub.season })
          }}
        </VCardSubtitle>
      </VCardItem>
      <VDialogCloseBtn @click="emit('close')" />
      <VDivider />
      <VCardText class="mp-dialog-body">
        <VForm ref="shareFormRef" @submit.prevent="() => {}">
          <VRow class="mp-form-grid">
            <VCol cols="12">
              <VTextField
                v-model="shareForm.share_title"
                readonly
                :label="t('dialog.subscribeShare.title')"
                :rules="[trimmedRequiredValidator]"
                prepend-inner-icon="mdi-format-title"
              />
            </VCol>
            <VCol cols="12">
              <VTextarea
                v-model="shareForm.share_comment"
                :label="t('dialog.subscribeShare.description')"
                :rules="[trimmedRequiredValidator]"
                :hint="t('dialog.subscribeShare.descriptionHint')"
                rows="3"
                auto-grow
                prepend-inner-icon="mdi-comment-text-outline"
              />
            </VCol>
            <VCol cols="12">
              <VTextField
                v-model="shareForm.share_user"
                :label="t('dialog.subscribeShare.shareUser')"
                :rules="[trimmedRequiredValidator]"
                :hint="t('dialog.subscribeShare.shareUserHint')"
                prepend-inner-icon="mdi-account-outline"
              />
            </VCol>
          </VRow>
        </VForm>
      </VCardText>
      <VDivider />
      <VCardActions class="app-dialog-actions mp-dialog-footer">
        <VSpacer />
        <VBtn color="default" variant="text" size="small" @click="emit('close')">
          {{ t('common.cancel') }}
        </VBtn>
        <VBtn
          color="primary"
          variant="flat"
          size="small"
          :disabled="shareDoing"
          :loading="shareDoing"
          class="px-4"
          @click="doShare"
        >
          {{ t('dialog.subscribeShare.confirmShare') }}
        </VBtn>
      </VCardActions>
    </VCard>
  </VDialog>
</template>

<style lang="scss" scoped>
.mp-dialog-header {
  padding-block: 14px;
  padding-inline: 22px 48px;
}

.mp-dialog-body {
  padding: 18px 22px !important;
}

.mp-dialog-footer {
  gap: 8px;
  padding: 10px 20px !important;
}

.mp-form-grid {
  row-gap: 6px;
}

@media (max-width: 599.98px) {
  .mp-dialog-body {
    padding: 16px !important;
  }
}
</style>
