<script setup lang="ts">
import { useShortcutTools } from '@/composables/useShortcutTools'
import { useI18n } from '@/composables/useChineseText'

const { t } = useI18n()
const { visibleShortcuts, openShortcutDialog } = useShortcutTools()
</script>

<template>
  <VCard class="dashboard-quick-card dashboard-grid-fill">
    <VCardItem class="dashboard-quick-heading">
      <VCardTitle>{{ t('dashboard.quickActions.title') }}</VCardTitle>
    </VCardItem>
    <VCardText class="dashboard-quick-actions">
      <button
        v-for="action in visibleShortcuts"
        :key="action.dialog"
        type="button"
        class="dashboard-quick-action mp-selectable-tile dashboard-grid-no-drag"
        @click="openShortcutDialog(action)"
      >
        <VIcon :icon="action.icon" size="16" class="dashboard-quick-action__icon" aria-hidden="true" />
        <span class="dashboard-quick-action__label">{{ action.title }}</span>
      </button>
    </VCardText>
  </VCard>
</template>

<style scoped>
.dashboard-quick-card {
  display: flex;
  flex-direction: column;
  block-size: 100%;
}

.dashboard-quick-heading {
  padding: 14px 16px 8px;
}

.dashboard-quick-actions {
  display: grid;
  flex: 1 1 auto;
  align-content: start;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  padding: 4px 16px 14px;
}

.dashboard-quick-action {
  display: flex;
  min-inline-size: 0;
  block-size: 38px;
  align-items: center;
  border-radius: 8px;
  color: rgba(var(--v-theme-on-surface), var(--v-high-emphasis-opacity));
  gap: 8px;
  padding: 0 11px;
  text-align: start;
}

.dashboard-quick-action__icon {
  flex-shrink: 0;
  color: rgb(var(--v-theme-primary));
}

.dashboard-quick-action:focus-visible {
  box-shadow: 0 0 0 2px rgba(var(--v-theme-primary), 0.32);
  outline: none;
}

.dashboard-quick-action__label {
  overflow: hidden;
  flex: 1 1 auto;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.25;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media (width <= 600px) {
  .dashboard-quick-heading {
    padding: 12px 14px 6px;
  }

  .dashboard-quick-actions {
    gap: 7px;
    padding: 4px 14px 12px;
  }

  .dashboard-quick-action {
    block-size: 36px;
    gap: 7px;
    padding: 0 9px;
  }

  .dashboard-quick-action__label {
    font-size: 12.5px;
  }
}
</style>
