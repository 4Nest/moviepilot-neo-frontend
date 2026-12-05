<script setup lang="ts">
import { useDisplay } from 'vuetify'
import type { Workflow } from '@/api/types'
import WorkflowSummaryPreview from '@/components/workflow/WorkflowSummaryPreview.vue'
import { useI18n } from '@/composables/useChineseText'
import {
  buildWorkflowPresetFromTemplate,
  getWorkflowTemplates,
  type ResolvedWorkflowTemplate,
} from '@/views/workflow/workflowTemplates'

const props = defineProps({
  eventTypes: {
    type: Array as PropType<Array<{ title: string; value: string }>>,
    default: () => [],
  },
})

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'select', preset: Partial<Workflow>): void
}>()

const { t } = useI18n()
const display = useDisplay()

const templates = computed(() => getWorkflowTemplates(t))

function resolveTriggerText(template: ResolvedWorkflowTemplate) {
  if (template.trigger_type === 'event') {
    const matched = props.eventTypes.find(item => item.value === template.event_type)
    return matched ? matched.title : template.event_type || t('workflow.filter.triggerEvent')
  }
  if (template.trigger_type === 'manual') {
    return t('workflow.filter.triggerManual')
  }
  return template.timer || t('workflow.filter.triggerTimer')
}

function resolveTriggerIcon(template: ResolvedWorkflowTemplate) {
  if (template.trigger_type === 'event') return 'mdi-calendar-check-outline'
  if (template.trigger_type === 'manual') return 'mdi-hand-pointing-up'
  return 'mdi-clock-outline'
}

function handleSelect(template: ResolvedWorkflowTemplate) {
  emit('select', buildWorkflowPresetFromTemplate(template))
}
</script>

<template>
  <VDialog scrollable max-width="64rem" :fullscreen="!display.mdAndUp.value">
    <VCard class="workflow-template-dialog mp-dialog-card">
      <VCardItem class="mp-dialog-header">
        <template #prepend>
          <VIcon icon="mdi-auto-fix" size="20" class="me-2 text-primary" />
        </template>
        <VCardTitle>{{ t('workflow.templates.dialogTitle') }}</VCardTitle>
        <VCardSubtitle>{{ t('workflow.templates.dialogSubtitle') }}</VCardSubtitle>
      </VCardItem>
      <VDialogCloseBtn @click="emit('close')" />
      <hr class="mp-hairline" />

      <VCardText class="mp-dialog-body">
        <div class="workflow-template-grid">
          <div
            v-for="tpl in templates"
            :key="tpl.id"
            class="workflow-template-card mp-selectable-tile"
            @click="handleSelect(tpl)"
          >
            <div class="workflow-template-card__top">
              <div class="workflow-template-card__meta">
                <div class="workflow-template-card__header">
                  <VAvatar :color="tpl.color" variant="tonal" rounded="lg" size="34">
                    <VIcon :icon="tpl.icon" size="19" />
                  </VAvatar>
                  <div class="workflow-template-card__titles">
                    <div class="workflow-template-card__name">{{ tpl.name }}</div>
                    <div class="workflow-template-card__badges">
                      <VChip :color="tpl.color" size="x-small" variant="tonal" label>
                        {{ tpl.badge }}
                      </VChip>
                      <span class="workflow-template-card__trigger">
                        <VIcon :icon="resolveTriggerIcon(tpl)" size="14" />
                        {{ resolveTriggerText(tpl) }}
                      </span>
                    </div>
                  </div>
                </div>
                <p class="workflow-template-card__desc">{{ tpl.description }}</p>
              </div>

              <WorkflowSummaryPreview
                :actions="tpl.actions"
                :flows="tpl.flows"
                class="workflow-template-card__preview"
              />
            </div>

            <div class="workflow-template-card__footer">
              <VBtn
                color="primary"
                variant="tonal"
                size="small"
                prepend-icon="mdi-plus-circle-outline"
                @click.stop="handleSelect(tpl)"
              >
                {{ t('workflow.templates.useTemplate') }}
              </VBtn>
            </div>
          </div>
        </div>
      </VCardText>
    </VCard>
  </VDialog>
</template>

<style scoped lang="scss">
.mp-dialog-header {
  padding-block: 14px;
  padding-inline: 22px 48px;
}

.mp-dialog-body {
  padding: 18px 22px !important;
}

.workflow-template-grid {
  display: grid;
  gap: 12px;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 440px), 1fr));
}

.workflow-template-card {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: 14px 16px;
  gap: 12px;
}

.workflow-template-card__top {
  display: flex;
  align-items: stretch;
  justify-content: space-between;
  gap: 14px;
}

.workflow-template-card__meta {
  display: flex;
  min-inline-size: 0;
  flex: 1;
  flex-direction: column;
  gap: 8px;
}

.workflow-template-card__header {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}

.workflow-template-card__titles {
  display: flex;
  min-inline-size: 0;
  flex: 1;
  flex-direction: column;
  gap: 4px;
}

.workflow-template-card__name {
  color: rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity));
  font-size: 0.95rem;
  font-weight: 600;
  line-height: 1.35;
}

.workflow-template-card__badges {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.workflow-template-card__trigger {
  display: inline-flex;
  align-items: center;
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  font-size: 0.75rem;
  gap: 4px;
}

.workflow-template-card__desc {
  margin: 0;
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  font-size: 0.8125rem;
  line-height: 1.5;
}

.workflow-template-card__preview {
  flex: 0 0 auto;
}

.workflow-template-card__footer {
  display: flex;
  justify-content: flex-end;
  border-block-start: 1px solid var(--mp-hairline);
  padding-block-start: 10px;
}

@media (width <= 680px) {
  .mp-dialog-body {
    padding: 16px !important;
  }

  .workflow-template-card__top {
    flex-direction: column;
  }

  .workflow-template-card__preview {
    inline-size: 100%;
  }
}
</style>
