/**
 * 安全外链校验与跳转工具。
 * 统一限制外部链接仅允许 http(s): 协议，防止 javascript:/data:/vbscript: 注入。
 */

const ALLOWED_EXTERNAL_PROTOCOLS = new Set(['http:', 'https:'])
const ALLOWED_TORRENT_EXTERNAL_PROTOCOLS = new Set(['http:', 'https:', 'magnet:'])

/** 去除 ASCII 控制字符（0x00-0x1F 与 0x7F），防止通过控制符绕过协议校验。 */
export function stripControlChars(input: string): string {
  let result = ''
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i)
    if (code >= 0x20 && code !== 0x7f) {
      result += input[i]
    }
  }
  return result
}

/**
 * 校验并规范化 http(s): 外部链接。
 * 非法协议或无法解析时返回 null。
 */
export function sanitizeHttpUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== 'string') return null
  const normalized = stripControlChars(rawUrl).trim()
  if (!normalized) return null

  try {
    const parsed = new URL(normalized)
    if (!ALLOWED_EXTERNAL_PROTOCOLS.has(parsed.protocol)) {
      return null
    }
    return parsed.href
  } catch {
    return null
  }
}

/**
 * 判断输入是否为合法的 http(s): 链接。
 */
export function isSafeHttpUrl(rawUrl: unknown): boolean {
  return sanitizeHttpUrl(rawUrl) !== null
}

/**
 * 校验并规范化允许外部打开的链接。
 * 默认仅允许 http(s):，传 `{ allowMagnet: true }` 时额外放行 magnet:（用于种子/磁力下载入口）。
 */
export function sanitizeExternalUrl(rawUrl: unknown, options: { allowMagnet?: boolean } = {}): string | null {
  if (typeof rawUrl !== 'string') return null
  const normalized = stripControlChars(rawUrl).trim()
  if (!normalized) return null

  const allowedProtocols = options.allowMagnet ? ALLOWED_TORRENT_EXTERNAL_PROTOCOLS : ALLOWED_EXTERNAL_PROTOCOLS
  try {
    const parsed = new URL(normalized)
    if (!allowedProtocols.has(parsed.protocol)) {
      return null
    }
    return parsed.href
  } catch {
    return null
  }
}

/**
 * 校验导航链接（允许 http(s):，可选允许单斜杠同源相对路径如 /path、#hash；严禁 // 与 /\ 协议相对路径）。
 */
export function sanitizeNavigationUrl(rawUrl: unknown, options: { allowRelative?: boolean } = {}): string | null {
  if (typeof rawUrl !== 'string') return null
  const normalized = stripControlChars(rawUrl).trim()
  if (!normalized) return null

  if (options.allowRelative) {
    if (
      normalized.startsWith('#') ||
      (normalized.startsWith('/') && !normalized.startsWith('//') && !normalized.startsWith('/\\'))
    ) {
      return normalized
    }
  }

  return sanitizeHttpUrl(normalized)
}

/**
 * 使用 noopener,noreferrer 安全打开外部链接（默认仅允许 http(s):，可选放行 magnet:）。
 * 协议非法时直接返回 null 且不执行 window.open。
 */
export function openSafeExternalUrl(
  rawUrl: unknown,
  target = '_blank',
  options: { allowMagnet?: boolean } = {},
): Window | null {
  const safeUrl = sanitizeExternalUrl(rawUrl, options)
  if (!safeUrl || typeof window === 'undefined') return null
  return window.open(safeUrl, target, 'noopener,noreferrer')
}
