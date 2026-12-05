import { sanitizeNavigationUrl, stripControlChars } from '@/utils/safeUrl'

/**
 * 严格白名单 HTML 净化工具，用于插件配置/页面/仪表盘渲染器等富文本展示，
 * 彻底阻断脚本执行、内联事件处理器、伪协议链接与危险 CSS 注入。
 */

const ALLOWED_TAGS = new Set([
  'a',
  'abbr',
  'article',
  'aside',
  'b',
  'blockquote',
  'br',
  'caption',
  'cite',
  'code',
  'col',
  'colgroup',
  'dd',
  'del',
  'details',
  'div',
  'dl',
  'dt',
  'em',
  'figcaption',
  'figure',
  'footer',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'i',
  'img',
  'ins',
  'kbd',
  'li',
  'main',
  'mark',
  'nav',
  'ol',
  'p',
  'pre',
  'q',
  's',
  'section',
  'small',
  'span',
  'strong',
  'sub',
  'summary',
  'sup',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'time',
  'tr',
  'u',
  'ul',
])

// 这些标签及其全部子树必须整体移除，不能保留其中的文本或节点
const DROP_CONTENT_TAGS = new Set([
  'applet',
  'base',
  'button',
  'embed',
  'form',
  'frame',
  'frameset',
  'iframe',
  'input',
  'link',
  'math',
  'meta',
  'noscript',
  'object',
  'option',
  'script',
  'select',
  'style',
  'svg',
  'template',
  'textarea',
  'title',
  'xmp',
])

const GLOBAL_ALLOWED_ATTRS = new Set(['class', 'dir', 'lang', 'role', 'style', 'title'])

const TAG_ALLOWED_ATTRS: Record<string, Set<string>> = {
  a: new Set(['href', 'rel', 'target']),
  col: new Set(['span']),
  colgroup: new Set(['span']),
  details: new Set(['open']),
  img: new Set(['alt', 'decoding', 'height', 'loading', 'src', 'width']),
  ol: new Set(['reversed', 'start', 'type']),
  td: new Set(['align', 'colspan', 'rowspan', 'valign']),
  th: new Set(['align', 'colspan', 'rowspan', 'scope', 'valign']),
  time: new Set(['datetime']),
}

const SAFE_CSS_PROPERTIES = new Set([
  'align-items',
  'background-color',
  'border',
  'border-bottom',
  'border-color',
  'border-left',
  'border-radius',
  'border-right',
  'border-style',
  'border-top',
  'border-width',
  'color',
  'display',
  'flex',
  'flex-direction',
  'flex-grow',
  'flex-shrink',
  'flex-wrap',
  'font-family',
  'font-size',
  'font-style',
  'font-weight',
  'gap',
  'grid-template-columns',
  'height',
  'justify-content',
  'letter-spacing',
  'line-height',
  'list-style',
  'list-style-type',
  'margin',
  'margin-bottom',
  'margin-left',
  'margin-right',
  'margin-top',
  'max-height',
  'max-width',
  'min-height',
  'min-width',
  'opacity',
  'overflow',
  'overflow-x',
  'overflow-y',
  'padding',
  'padding-bottom',
  'padding-left',
  'padding-right',
  'padding-top',
  'text-align',
  'text-decoration',
  'vertical-align',
  'white-space',
  'width',
  'word-break',
])

const DANGEROUS_CSS_VALUE_RE =
  /(?:expression\s*\(|url\s*\(|@import|javascript:|vbscript:|-moz-binding|behavior\s*:|\/\*|\\)/i
const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,[a-z0-9+/=]+$/i
const SAFE_DATA_ATTR_RE = /^data-[a-z0-9-]+$/
const SAFE_ARIA_ATTR_RE = /^aria-[a-z0-9-]+$/

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function sanitizeInlineStyle(rawStyle: string): string {
  const safeDeclarations: string[] = []
  for (const part of rawStyle.split(';')) {
    const colonIndex = part.indexOf(':')
    if (colonIndex <= 0) continue
    const prop = part.slice(0, colonIndex).trim().toLowerCase()
    const val = stripControlChars(part.slice(colonIndex + 1)).trim()
    if (!prop || !val) continue
    if (!SAFE_CSS_PROPERTIES.has(prop)) continue
    if (DANGEROUS_CSS_VALUE_RE.test(val)) continue
    safeDeclarations.push(`${prop}: ${val}`)
  }
  return safeDeclarations.join('; ')
}

function sanitizeImageSrc(rawSrc: string): string | null {
  const normalized = stripControlChars(rawSrc).trim()
  if (!normalized) return null
  if (SAFE_DATA_IMAGE_RE.test(normalized)) {
    return normalized
  }
  return sanitizeNavigationUrl(normalized, { allowRelative: true })
}

function isAllowedAttrName(tagName: string, attrName: string): boolean {
  if (attrName.startsWith('on')) return false
  if (GLOBAL_ALLOWED_ATTRS.has(attrName)) return true
  if (SAFE_DATA_ATTR_RE.test(attrName) || SAFE_ARIA_ATTR_RE.test(attrName)) return true
  const tagAttrs = TAG_ALLOWED_ATTRS[tagName]
  return Boolean(tagAttrs?.has(attrName))
}

function sanitizeElementAttributes(sourceEl: Element, targetEl: Element, tagName: string) {
  let targetAttrValue = ''

  for (const attr of Array.from(sourceEl.attributes)) {
    const attrName = attr.name.toLowerCase()
    if (!isAllowedAttrName(tagName, attrName)) continue

    const rawVal = attr.value
    if (attrName === 'style') {
      const cleanedStyle = sanitizeInlineStyle(rawVal)
      if (cleanedStyle) {
        targetEl.setAttribute('style', cleanedStyle)
      }
      continue
    }

    if (tagName === 'a' && attrName === 'href') {
      const safeHref = sanitizeNavigationUrl(rawVal, { allowRelative: true })
      if (safeHref) {
        targetEl.setAttribute('href', safeHref)
      }
      continue
    }

    if (tagName === 'a' && attrName === 'target') {
      const normalizedTarget = rawVal.trim().toLowerCase()
      if (normalizedTarget === '_blank' || normalizedTarget === '_self') {
        targetAttrValue = normalizedTarget
        targetEl.setAttribute('target', normalizedTarget)
      }
      continue
    }

    if (tagName === 'img' && attrName === 'src') {
      const safeSrc = sanitizeImageSrc(rawVal)
      if (safeSrc) {
        targetEl.setAttribute('src', safeSrc)
      }
      continue
    }

    targetEl.setAttribute(attrName, rawVal)
  }

  if (tagName === 'a' && targetAttrValue === '_blank') {
    const existingRel = targetEl.getAttribute('rel') ?? ''
    const relTokens = new Set(
      existingRel
        .split(/\s+/)
        .map(token => token.trim().toLowerCase())
        .filter(Boolean),
    )
    relTokens.delete('opener')
    relTokens.add('noopener')
    relTokens.add('noreferrer')
    targetEl.setAttribute('rel', Array.from(relTokens).join(' '))
  }
}

function sanitizeNode(node: Node, ownerDoc: Document): Node | DocumentFragment | null {
  if (node.nodeType === Node.TEXT_NODE) {
    return ownerDoc.createTextNode(node.textContent ?? '')
  }

  if (node.nodeType !== Node.ELEMENT_NODE) {
    return null
  }

  const sourceEl = node as Element
  const tagName = sourceEl.tagName.toLowerCase()

  if (DROP_CONTENT_TAGS.has(tagName)) {
    return null
  }

  if (!ALLOWED_TAGS.has(tagName)) {
    const fragment = ownerDoc.createDocumentFragment()
    for (const child of Array.from(sourceEl.childNodes)) {
      const sanitizedChild = sanitizeNode(child, ownerDoc)
      if (sanitizedChild) {
        fragment.appendChild(sanitizedChild)
      }
    }
    return fragment
  }

  const targetEl = ownerDoc.createElement(tagName)
  sanitizeElementAttributes(sourceEl, targetEl, tagName)

  for (const child of Array.from(sourceEl.childNodes)) {
    const sanitizedChild = sanitizeNode(child, ownerDoc)
    if (sanitizedChild) {
      targetEl.appendChild(sanitizedChild)
    }
  }

  return targetEl
}

/**
 * 净化不可信 HTML 片段，仅保留严格白名单内的安全标签与属性。
 */
export function sanitizeHtml(rawHtml: unknown): string {
  if (typeof rawHtml !== 'string' || !rawHtml) return ''

  if (typeof DOMParser === 'undefined' || typeof document === 'undefined') {
    return escapeHtml(rawHtml)
  }

  const parser = new DOMParser()
  const parsedDoc = parser.parseFromString(rawHtml, 'text/html')
  const container = document.createElement('div')

  for (const child of Array.from(parsedDoc.body.childNodes)) {
    const sanitized = sanitizeNode(child, document)
    if (sanitized) {
      container.appendChild(sanitized)
    }
  }

  return container.innerHTML
}
