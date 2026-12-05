<script setup lang="ts">
import type { Component, VNodeChild } from 'vue'
import type { RenderProps } from '@/api/types'
import { createSafeEventHandler, evaluateSafeExpression } from '@/utils/safeExpression'
import { sanitizeHtml } from '@/utils/safeHtml'
import {
  enforceBlankTargetRel,
  isBlockedRenderPropKey,
  isEventHandlerPropKey,
  isSafeRenderComponent,
  isUrlRenderPropKey,
  isVueEventPropKey,
  sanitizeRenderUrlValue,
} from '@/utils/safeRender'

type FormModel = Record<string, unknown>
type PropRecord = Record<string, unknown>
type RenderNodeConfig = Omit<RenderProps, 'props' | 'content' | 'slots' | 'html' | 'text'> & {
  props?: PropRecord
  content?: RenderNodeConfig[]
  slots?: Record<string, RenderNodeConfig | RenderNodeConfig[]>
  html?: string
  text?: string
}

// 定义 props
defineProps<{
  config: RenderProps // JSON 配置
  model: FormModel // 数据模型
}>()

const NATIVE_HTML_TAG_RE = /^[a-z][a-z0-9-]*$/
const FORBIDDEN_MODEL_KEYS = new Set(['__proto__', 'prototype', 'constructor'])

function isSafeModelKey(key: string): boolean {
  return Boolean(key) && !FORBIDDEN_MODEL_KEYS.has(key)
}

function evaluateExpression(expression: string, model: FormModel, fallback: unknown = undefined): unknown {
  return evaluateSafeExpression(expression, model, fallback)
}

/**
 * 解析属性，支持 v-model 和动态绑定
 */
const parseProps = (rawProps: PropRecord, model: FormModel): PropRecord => {
  const parsedProps: PropRecord = {}
  let hiddenByShow = false

  const isExpression = (value: string) => value.startsWith('{{') && value.endsWith('}}')
  const extractExpression = (value: string) => value.slice(2, -2).trim()

  for (const [key, value] of Object.entries(rawProps)) {
    if (isBlockedRenderPropKey(key)) {
      continue
    }

    if (key === 'modelvalue' && typeof value === 'string') {
      if (!isSafeModelKey(value)) continue
      parsedProps['value'] = model[value]
      parsedProps['onUpdate:value'] = (newValue: unknown) => {
        model[value] = newValue
      }
    } else if (['model', 'v-model'].includes(key) && typeof value === 'string') {
      if (!isSafeModelKey(value)) continue
      parsedProps['modelValue'] = model[value]
      parsedProps['onUpdate:modelValue'] = (newValue: unknown) => {
        model[value] = newValue
      }
    } else if (['show', 'v-show'].includes(key)) {
      const expression = typeof value === 'string' && isExpression(value) ? extractExpression(value) : String(value)
      const isVisible = typeof value === 'boolean' ? value : Boolean(evaluateExpression(expression, model, true))
      const currentStyle =
        parsedProps.style && typeof parsedProps.style === 'object' ? (parsedProps.style as Record<string, string>) : {}
      currentStyle.display = isVisible ? '' : 'none'
      parsedProps.style = currentStyle
      if (!isVisible) {
        hiddenByShow = true
      }
    } else if ((key.startsWith('model:') || key.startsWith('v-model:')) && typeof value === 'string') {
      if (!isSafeModelKey(value)) continue
      const propName = key.split(':')[1]
      parsedProps[propName] = model[value]
      parsedProps[`onUpdate:${propName}`] = (newValue: unknown) => {
        model[value] = newValue
      }
    } else if (isEventHandlerPropKey(key)) {
      if (!isVueEventPropKey(key)) {
        continue
      }
      const safeHandler = createSafeEventHandler(value, model)
      if (safeHandler) {
        parsedProps[key] = safeHandler
      }
    } else {
      // 仅对显式 {{ ... }} 表达式求值，保留普通静态字符串属性不被同名 model 键误替换
      let resolvedValue: unknown = value
      if (typeof value === 'string' && isExpression(value)) {
        const expression = extractExpression(value)
        resolvedValue = evaluateExpression(expression, model, undefined)
      }

      if (isUrlRenderPropKey(key)) {
        if (typeof resolvedValue === 'string') {
          const safeUrl = sanitizeRenderUrlValue(key, resolvedValue)
          if (safeUrl) {
            parsedProps[key] = safeUrl
          }
          continue
        }
        if (key.toLowerCase() !== 'data') {
          continue
        }
      }

      parsedProps[key] = resolvedValue
    }
  }

  enforceBlankTargetRel(parsedProps)

  // 防止 Vuetify 的 .d-flex (!important) 覆盖内联 display: none
  if (hiddenByShow) {
    const rawClass = parsedProps.class
    if (typeof rawClass === 'string') {
      const filtered = rawClass.split(/\s+/).filter(token => token && token !== 'd-flex')
      parsedProps.class = [...filtered, 'd-none'].join(' ')
    } else if (Array.isArray(rawClass)) {
      parsedProps.class = [...rawClass.filter(token => token !== 'd-flex'), 'd-none']
    } else {
      parsedProps.class = 'd-none'
    }
  }

  return parsedProps
}

/**
 * 渲染插槽内容
 */
const renderSlotContent = (
  slotContent: RenderNodeConfig | RenderNodeConfig[],
  model: FormModel,
  slotScope: PropRecord,
): VNodeChild => {
  if (Array.isArray(slotContent)) {
    return slotContent.map(childConfig => renderComponent(childConfig, model, slotScope))
  }
  return renderComponent(slotContent, model, slotScope)
}

/**
 * 渲染组件函数（递归支持嵌套）
 */
const renderComponent = (config: RenderNodeConfig, model: FormModel, slotScope: PropRecord = {}): VNodeChild => {
  const { component, props: componentProps = {}, content = [], slots = {}, html, text } = config

  if (!isSafeRenderComponent(component)) {
    return null
  }

  const normalizedComponent = component.trim()
  // 动态解析组件（原生 HTML 小写标签直接透传，避免 resolveComponent 告警）
  const resolved = NATIVE_HTML_TAG_RE.test(normalizedComponent)
    ? normalizedComponent
    : (resolveComponent(normalizedComponent) as Component | string)

  const parsedProps = parseProps(componentProps, model)

  // 如果配置了 `html`，先经严格白名单净化再设置 innerHTML，避免双层 h(Component) 自嵌套及 XSS 注入
  if (html) {
    const rawHtmlContent = typeof html === 'string' ? html : String(model[html] ?? '')
    return h(resolved as Component, { ...parsedProps, innerHTML: sanitizeHtml(rawHtmlContent) })
  }

  const slotNodes: Record<string, (slotScopeData?: PropRecord) => VNodeChild> = {}
  for (const [slotName, slotContent] of Object.entries(slots)) {
    slotNodes[slotName] = (slotScopeData: PropRecord = {}) =>
      renderSlotContent(slotContent, model, { ...slotScope, ...slotScopeData })
  }

  const renderContent = (): VNodeChild => {
    if (text) {
      return typeof text === 'string' ? text : String(model[text] ?? '')
    }
    if (Array.isArray(content)) {
      return content.map(childConfig => renderComponent(childConfig, model, slotScope))
    }
    return null
  }

  if (typeof resolved === 'string') {
    return h(resolved, parsedProps, renderContent() ?? undefined)
  }

  return h(resolved, parsedProps, {
    ...slotNodes,
    default: renderContent,
  })
}
</script>

<template>
  <Component :is="renderComponent(config as RenderNodeConfig, model)" />
</template>

<style lang="scss" scoped>
.d-flex > :deep(.v-img[style*='width']:not([style*='width: 100%'])),
:deep(:is(.d-flex, .v-list-item__prepend, .v-card-item__prepend) > .v-img[style*='width']:not([style*='width: 100%'])) {
  flex: 0 0 auto;
}
</style>
