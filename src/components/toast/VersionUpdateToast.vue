<template>
  <div class="version-update-toast">
    <span class="message">{{ message }}</span>
    <button v-if="refreshText" class="refresh-button" @click="handleRefresh">
      {{ refreshText }}
    </button>
    <div v-else class="spinner"></div>
  </div>
</template>

<script setup lang="ts">
// 接收 props
interface Props {
  message: string
  refreshText?: string
  onRefresh?: () => void
}

const props = defineProps<Props>()

const handleRefresh = () => {
  if (props.onRefresh) {
    props.onRefresh()
  } else {
    window.location.reload()
  }
}
</script>

<style scoped>
.version-update-toast {
  display: flex;
  align-items: center;
  gap: 12px;
}

.message {
  flex: 1;
  word-break: break-all;
  line-height: 1.4;
}

.refresh-button {
  padding: 6px 14px;
  border: none;
  border-radius: var(--app-control-radius, 8px);
  background-color: rgba(var(--v-theme-primary), 0.14);
  color: rgb(var(--v-theme-primary));
  cursor: pointer;
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  flex-shrink: 0;
  transition:
    background-color 0.16s var(--mp-motion-ease-standard),
    transform 0.16s var(--mp-motion-ease-standard);
}

.refresh-button:hover {
  background-color: rgba(var(--v-theme-primary), 0.22);
}

.refresh-button:active {
  transform: scale(0.98);
}

.refresh-button:focus-visible {
  box-shadow: 0 0 0 2px rgba(var(--v-theme-primary), 0.32);
  outline: none;
}

.spinner {
  block-size: 16px;
  inline-size: 16px;
  border: 2px solid rgba(var(--v-theme-on-surface), 0.18);
  border-radius: 50%;
  border-block-start-color: rgb(var(--v-theme-primary));
  animation: spin 0.8s linear infinite;
  flex-shrink: 0;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
