<script lang="ts" setup>
import { RenderProps } from '@/api/types'
import { sanitizeHtml } from '@/utils/safeHtml'
import { isSafeRenderComponent, sanitizeStaticRenderProps } from '@/utils/safeRender'
import { type PropType } from 'vue'

// 输入参数
const elementProps = defineProps({
  config: Object as PropType<RenderProps>,
})

const isAllowedComponent = computed(() => isSafeRenderComponent(elementProps.config?.component))
const safeComponentName = computed(() =>
  isAllowedComponent.value && typeof elementProps.config?.component === 'string'
    ? elementProps.config.component.trim()
    : undefined,
)

const sanitizedProps = computed(() => sanitizeStaticRenderProps(elementProps.config?.props))

const sanitizedHtml = computed(() => sanitizeHtml(elementProps.config?.html))
</script>

<template>
  <Component :is="safeComponentName" v-if="isAllowedComponent && !elementProps.config?.html" v-bind="sanitizedProps">
    {{ elementProps.config?.text }}
    <template v-for="(content, name) in elementProps.config?.slots || []" :key="name" v-slot:[name]="{ _props }">
      <slot :name="name" v-bind="_props">
        <DashboardRender v-for="(slotItem, slotIndex) in content || []" :key="slotIndex" :config="slotItem" />
      </slot>
    </template>
    <DashboardRender
      v-for="(innerItem, innerIndex) in elementProps.config?.content || []"
      :key="innerIndex"
      :config="innerItem"
    />
  </Component>
  <Component
    :is="safeComponentName"
    v-if="isAllowedComponent && elementProps.config?.html"
    v-bind="sanitizedProps"
    v-html="sanitizedHtml"
  />
</template>

<style lang="scss" scoped>
.d-flex > :deep(.v-img[style*='width']:not([style*='width: 100%'])),
:deep(:is(.d-flex, .v-list-item__prepend, .v-card-item__prepend) > .v-img[style*='width']:not([style*='width: 100%'])) {
  flex: 0 0 auto;
}
</style>
