<script lang="ts" setup>
import { innerFilterRules } from '@/api/constants'
import type { CustomRule } from '@/api/types'
import { cloneDeep } from 'lodash-es'
import { useToast } from 'vue-toastification'
import { useI18n } from '@/composables/useChineseText'
import { useDisplay } from 'vuetify'

// 显示器宽度
const display = useDisplay()

// 输入参数
const props = defineProps({
  modelValue: {
    type: Boolean,
    default: true,
  },
  // 单条规则
  rule: {
    type: Object as PropType<CustomRule>,
    required: true,
  },
  // 所有规则
  rules: {
    type: Array as PropType<CustomRule[]>,
    required: true,
  },
  // 异步直存回调：提供时弹窗内直接持久化，成功后再关闭弹窗，失败保持打开不丢失输入
  persist: {
    type: Function as PropType<(rule: CustomRule, oldId: string) => Promise<boolean> | boolean>,
    default: undefined,
  },
})

// 提示框
const $toast = useToast()
const { t } = useI18n()
const saving = ref(false)

// 定义触发的自定义事件
const emit = defineEmits(['update:modelValue', 'close', 'change', 'done'])

// 规则详情弹窗
const ruleInfoDialog = computed({
  get: () => props.modelValue,
  set: value => {
    emit('update:modelValue', value)
    if (!value) emit('close')
  },
})

// 规则详情
const ruleInfo = ref<CustomRule>({
  id: '',
  name: '',
  include: '',
  exclude: '',
  size_range: '',
  seeders: '',
  publish_time: '',
})

/** 初始化规则编辑表单数据。 */
function initializeRuleInfo() {
  ruleInfo.value = cloneDeep(props.rule)
}

/** 保存规则编辑结果并通知父级刷新。 */
async function saveRuleInfo() {
  if (saving.value) return
  ruleInfo.value.id = ruleInfo.value.id?.trim() ?? ''
  ruleInfo.value.name = ruleInfo.value.name?.trim() ?? ''
  if (!ruleInfo.value.id || !ruleInfo.value.name) {
    $toast.error(t('customRule.error.emptyIdName'))
    return
  }
  if (innerFilterRules.find(option => option.value.trim().replace(/^!/, '') === ruleInfo.value.id)) {
    $toast.error(t('customRule.error.idOccupied'))
    return
  }
  if (innerFilterRules.find(option => option.title === ruleInfo.value.name)) {
    $toast.error(t('customRule.error.nameOccupied'))
    return
  }
  if (props.rules.some(rule => rule !== props.rule && rule.id === ruleInfo.value.id)) {
    $toast.error(t('customRule.error.idExists', { id: ruleInfo.value.id }))
    return
  }
  if (props.rules.some(rule => rule !== props.rule && rule.name === ruleInfo.value.name)) {
    $toast.error(t('customRule.error.nameExists', { name: ruleInfo.value.name }))
    return
  }
  if (props.persist) {
    saving.value = true
    try {
      const ok = await props.persist(cloneDeep(ruleInfo.value), props.rule.id)
      if (ok !== false) {
        ruleInfoDialog.value = false
        emit('done')
      }
    } finally {
      saving.value = false
    }
    return
  }
  ruleInfoDialog.value = false
  emit('change', ruleInfo.value, props.rule.id)
  emit('done')
}

/** 规范化规则 ID 输入，只保留英文和数字。 */
function validateRuleId() {
  ruleInfo.value.id = ruleInfo.value.id.replace(/[^a-zA-Z0-9]/g, '')
}

onMounted(() => {
  initializeRuleInfo()
})
</script>

<template>
  <VDialog
    v-if="ruleInfoDialog"
    v-model="ruleInfoDialog"
    scrollable
    max-width="44rem"
    :fullscreen="!display.mdAndUp.value"
  >
    <VCard class="mp-dialog-card">
      <VCardItem class="mp-dialog-header">
        <template #prepend>
          <VIcon icon="mdi-filter-outline" size="20" class="me-2 text-primary" />
        </template>
        <VCardTitle>{{ t('customRule.title', { id: props.rule.id }) }}</VCardTitle>
      </VCardItem>
      <VDialogCloseBtn v-model="ruleInfoDialog" :disabled="saving" />
      <VDivider />
      <VCardText class="mp-dialog-body">
        <VForm>
          <VRow class="mp-form-grid">
            <VCol cols="12" sm="6">
              <VTextField
                v-model="ruleInfo.id"
                :label="t('customRule.field.ruleId')"
                :placeholder="t('customRule.placeholder.ruleId')"
                :hint="t('customRule.hint.ruleId')"
                active
                prepend-inner-icon="mdi-identifier"
                @input="validateRuleId"
              />
            </VCol>
            <VCol cols="12" sm="6">
              <VTextField
                v-model="ruleInfo.name"
                :label="t('customRule.field.ruleName')"
                :placeholder="t('customRule.placeholder.ruleName')"
                :hint="t('customRule.hint.ruleName')"
                active
                prepend-inner-icon="mdi-label"
              />
            </VCol>
            <VCol cols="12">
              <VTextField
                v-model="ruleInfo.include"
                :label="t('customRule.field.include')"
                :placeholder="t('customRule.placeholder.include')"
                :hint="t('customRule.hint.include')"
                active
                prepend-inner-icon="mdi-plus-circle"
              />
            </VCol>
            <VCol cols="12">
              <VTextField
                v-model="ruleInfo.exclude"
                :label="t('customRule.field.exclude')"
                :placeholder="t('customRule.placeholder.exclude')"
                :hint="t('customRule.hint.exclude')"
                active
                prepend-inner-icon="mdi-minus-circle"
              />
            </VCol>
            <VCol cols="12" sm="6">
              <VTextField
                v-model="ruleInfo.size_range"
                :label="t('customRule.field.sizeRange')"
                :placeholder="t('customRule.placeholder.sizeRange')"
                :hint="t('customRule.hint.sizeRange')"
                active
                prepend-inner-icon="mdi-harddisk"
              />
            </VCol>
            <VCol cols="12" sm="6">
              <VTextField
                v-model="ruleInfo.seeders"
                :label="t('customRule.field.seeders')"
                :placeholder="t('customRule.placeholder.seeders')"
                :hint="t('customRule.hint.seeders')"
                active
                prepend-inner-icon="mdi-account-group"
              />
            </VCol>
            <VCol cols="12" sm="6">
              <VTextField
                v-model="ruleInfo.publish_time"
                :label="t('customRule.field.publishTime')"
                :placeholder="t('customRule.placeholder.publishTime')"
                :hint="t('customRule.hint.publishTime')"
                active
                prepend-inner-icon="mdi-calendar-clock"
              />
            </VCol>
          </VRow>
        </VForm>
      </VCardText>
      <VDivider />
      <VCardActions class="app-dialog-actions mp-dialog-footer">
        <VSpacer />
        <VBtn color="default" variant="text" size="small" :disabled="saving" @click="ruleInfoDialog = false">
          {{ t('common.cancel') }}
        </VBtn>
        <VBtn
          color="primary"
          variant="flat"
          size="small"
          class="px-4"
          :loading="saving"
          :disabled="saving"
          @click="saveRuleInfo"
        >
          {{ t('common.save') }}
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
