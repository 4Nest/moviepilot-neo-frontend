import { sanitizeNavigationUrl, stripControlChars } from '@/utils/safeUrl'

/**
 * 插件动态渲染器（FormRender / PageRender / DashboardRender）共用纵深 XSS 防护工具。
 * 统一阻断危险原生 HTML 标签、危险 DOM 属性、伪协议 URL、内联事件处理器，并强制补齐安全 rel。
 */

/** 严禁插件动态渲染的危险/文档结构原生标签（大小写无关）。 */
export const BLOCKED_RENDER_TAGS = new Set([
  'applet',
  'base',
  'body',
  'embed',
  'foreignobject',
  'form',
  'frame',
  'frameset',
  'head',
  'html',
  'iframe',
  'link',
  'math',
  'meta',
  'noscript',
  'object',
  'portal',
  'script',
  'style',
  'svg',
  'template',
  'title',
  'xmp',
])

/** 严禁直接透传给组件或 DOM 元素的危险原始属性（大小写无关）。 */
export const BLOCKED_RENDER_PROP_KEYS = new Set(['innerhtml', 'outerhtml', 'srcdoc'])

/** 需要执行安全 URL 净化的文档/媒体/链接类属性（大小写无关）。 */
export const URL_RENDER_PROP_KEYS = new Set(['href', 'src', 'action', 'formaction', 'data', 'xlink:href', 'poster'])

/** 允许静态安全位图 base64 Data URI 的媒体类属性（严禁 svg/html）。 */
const IMAGE_DATA_URI_PROP_KEYS = new Set(['src', 'poster'])

const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,[a-z0-9+/=]+$/i

/** 驼峰 Vue 事件属性（如 onClick、onUpdate:modelValue）与显式冒号事件（如 on:click）。 */
const VUE_EVENT_PROP_RE = /^on(?:[A-Z]|:)/

/**
 * 标准 DOM 已知 `on*` 事件处理器名称（小写），用于精准拦截原生内联事件属性，
 * 同时避免误杀 `one-line`、`oneLine`、`online`、`once` 等正常组件属性。
 */
const KNOWN_DOM_EVENT_HANDLERS = new Set([
  'onabort',
  'onafterprint',
  'onanimationcancel',
  'onanimationend',
  'onanimationiteration',
  'onanimationstart',
  'onauxclick',
  'onbeforeinput',
  'onbeforematch',
  'onbeforeprint',
  'onbeforetoggle',
  'onbeforeunload',
  'onblur',
  'oncancel',
  'oncanplay',
  'oncanplaythrough',
  'onchange',
  'onclick',
  'onclose',
  'oncontentvisibilityautostatechange',
  'oncontextlost',
  'oncontextmenu',
  'oncontextrestored',
  'oncopy',
  'oncuechange',
  'oncut',
  'ondblclick',
  'ondrag',
  'ondragend',
  'ondragenter',
  'ondragleave',
  'ondragover',
  'ondragstart',
  'ondrop',
  'ondurationchange',
  'onemptied',
  'onended',
  'onerror',
  'onfocus',
  'onfocusin',
  'onfocusout',
  'onformdata',
  'ongotpointercapture',
  'onhashchange',
  'oninput',
  'oninvalid',
  'onkeydown',
  'onkeypress',
  'onkeyup',
  'onlanguagechange',
  'onload',
  'onloadeddata',
  'onloadedmetadata',
  'onloadstart',
  'onlostpointercapture',
  'onmessage',
  'onmessageerror',
  'onmousedown',
  'onmouseenter',
  'onmouseleave',
  'onmousemove',
  'onmouseout',
  'onmouseover',
  'onmouseup',
  'onmousewheel',
  'onoffline',
  'ononline',
  'onpagehide',
  'onpagereveal',
  'onpageshow',
  'onpageswap',
  'onpaste',
  'onpause',
  'onplay',
  'onplaying',
  'onpointercancel',
  'onpointerdown',
  'onpointerenter',
  'onpointerleave',
  'onpointermove',
  'onpointerout',
  'onpointerover',
  'onpointerrawupdate',
  'onpointerup',
  'onpopstate',
  'onprogress',
  'onratechange',
  'onrejectionhandled',
  'onreset',
  'onresize',
  'onscroll',
  'onscrollend',
  'onsecuritypolicyviolation',
  'onseeked',
  'onseeking',
  'onselect',
  'onselectionchange',
  'onselectstart',
  'onslotchange',
  'onstalled',
  'onstorage',
  'onsubmit',
  'onsuspend',
  'ontimeupdate',
  'ontoggle',
  'ontouchcancel',
  'ontouchend',
  'ontouchmove',
  'ontouchstart',
  'ontransitioncancel',
  'ontransitionend',
  'ontransitionrun',
  'ontransitionstart',
  'onunhandledrejection',
  'onunload',
  'onvolumechange',
  'onwaiting',
  'onwebkitanimationend',
  'onwebkitanimationiteration',
  'onwebkitanimationstart',
  'onwebkittransitionend',
  'onwheel',
])

/**
 * 校验动态组件标签名是否允许渲染（大小写无关拦截危险原生标签与空白标签名）。
 */
export function isSafeRenderComponent(component: unknown): component is string {
  if (typeof component !== 'string') return false
  const normalized = component.trim()
  if (!normalized) return false
  return !BLOCKED_RENDER_TAGS.has(normalized.toLowerCase())
}

/**
 * 判断属性名是否属于严禁透传的原始危险属性（大小写无关）。
 */
export function isBlockedRenderPropKey(key: string): boolean {
  return BLOCKED_RENDER_PROP_KEYS.has(key.toLowerCase())
}

/**
 * 判断属性名是否为 Vue 事件监听器键（`onXxx` 或 `on:*`）。
 */
export function isVueEventPropKey(key: string): boolean {
  return VUE_EVENT_PROP_RE.test(key) || key.toLowerCase().startsWith('on:')
}

/**
 * 判断属性名是否为真实事件处理器（Vue `onXxx` / `on:*` 或已知 DOM `on*` 处理器），
 * 放行 `one-line`、`oneLine`、`online`、`once` 等正常非事件属性。
 */
export function isEventHandlerPropKey(key: string): boolean {
  if (isVueEventPropKey(key)) return true
  const lowerKey = key.toLowerCase()
  if (KNOWN_DOM_EVENT_HANDLERS.has(lowerKey)) return true
  if (lowerKey.startsWith('on') && typeof HTMLElement !== 'undefined' && lowerKey in HTMLElement.prototype) {
    return true
  }
  return false
}

/**
 * 判断属性名是否属于需要安全 URL 净化的属性（大小写无关）。
 */
export function isUrlRenderPropKey(key: string): boolean {
  return URL_RENDER_PROP_KEYS.has(key.toLowerCase())
}

/**
 * 净化插件渲染器的 URL/文档类属性值。
 * - `src`/`poster` 额外允许严格静态位图 base64（png/jpeg/jpg/gif/webp/avif，拒绝 svg/html）；
 * - 其余属性严格通过 `sanitizeNavigationUrl(..., { allowRelative: true })` 校验。
 */
export function sanitizeRenderUrlValue(propKey: string, rawValue: string): string | null {
  const normalized = stripControlChars(rawValue).trim()
  if (!normalized) return null

  const lowerKey = propKey.toLowerCase()
  if (IMAGE_DATA_URI_PROP_KEYS.has(lowerKey) && SAFE_DATA_IMAGE_RE.test(normalized)) {
    return normalized
  }

  return sanitizeNavigationUrl(normalized, { allowRelative: true })
}

/**
 * 大小写无关检测 `target === '_blank'` 并补齐 `rel="noopener noreferrer"`（同步移除 `opener`），
 * 同时折叠并清理大小写变体 `REL`/`Rel` 键避免 DOM 属性冲突。
 */
export function enforceBlankTargetRel(props: Record<string, unknown>): void {
  let hasBlankTarget = false
  const relVariantKeys: string[] = []
  const relTokens = new Set<string>()

  for (const [key, value] of Object.entries(props)) {
    const lowerKey = key.toLowerCase()
    if (lowerKey === 'target' && typeof value === 'string' && value.trim().toLowerCase() === '_blank') {
      hasBlankTarget = true
    } else if (lowerKey === 'rel') {
      relVariantKeys.push(key)
      if (typeof value === 'string') {
        for (const token of value.split(/\s+/)) {
          const normalized = token.trim().toLowerCase()
          if (normalized) relTokens.add(normalized)
        }
      }
    }
  }

  if (!hasBlankTarget) return

  for (const variantKey of relVariantKeys) {
    delete props[variantKey]
  }
  relTokens.delete('opener')
  relTokens.add('noopener')
  relTokens.add('noreferrer')
  props.rel = Array.from(relTokens).join(' ')
}

/**
 * 通用静态 props 净化（适用于 PageRender / DashboardRender）：
 * - 拦截 `innerHTML`/`outerHTML`/`srcdoc`；
 * - 拦截非函数类型的真实事件属性，放行 `one-line` 等正常属性；
 * - 大小写无关净化所有 URL/文档类属性；
 * - 大小写无关补齐 `_blank` 安全 `rel`。
 */
export function sanitizeStaticRenderProps(rawProps: unknown): Record<string, unknown> | undefined {
  if (!rawProps || typeof rawProps !== 'object') return undefined

  const safe: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(rawProps as Record<string, unknown>)) {
    if (isBlockedRenderPropKey(key)) continue
    if (isEventHandlerPropKey(key) && typeof value !== 'function') continue

    if (isUrlRenderPropKey(key)) {
      if (typeof value === 'string') {
        const safeUrl = sanitizeRenderUrlValue(key, value)
        if (safeUrl) {
          safe[key] = safeUrl
        }
        continue
      }
      // `data` 在部分非原生 Vue 组件（如表格/图表）中可能传递数组或对象；其余 URL 属性非字符串直接丢弃
      if (key.toLowerCase() !== 'data') {
        continue
      }
    }

    safe[key] = value
  }

  enforceBlankTargetRel(safe)
  return safe
}
