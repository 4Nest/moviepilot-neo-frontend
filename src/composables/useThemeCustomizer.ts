import { computed, onMounted, onScopeDispose, readonly, ref } from 'vue'
import { useTheme } from 'vuetify'
import { checkPrefersColorSchemeIsDark } from '@/@core/utils'
import { saveLocalTheme } from '@/@core/utils/theme'
import vuetify from '@/plugins/vuetify'
import { themeManager } from '@/utils/themeManager'
import { syncThemeFavicon } from '@/utils/themePalette'

export const THEME_CUSTOMIZER_STORAGE_KEY = 'moviepilot-theme-customizer'
export const THEME_CUSTOMIZER_CHANGE_EVENT = 'moviepilot-theme-customizer-change'
export const THEME_CUSTOMIZER_OPEN_EVENT = 'moviepilot-theme-customizer-open'

export const themeCustomizerPrimaryColors = [
  { name: 'Purple', value: '#8B7CF6' },
  { name: 'Indigo', value: '#3F51B5' },
  { name: 'Blue', value: '#1976D2' },
  { name: 'Cyan', value: '#00BCD4' },
  { name: 'Teal', value: '#009688' },
  { name: 'Green', value: '#3FB984' },
  { name: 'Amber', value: '#E5A93B' },
  { name: 'Orange', value: '#FF9800' },
  { name: 'Coral', value: '#F46868' },
  { name: 'Pink', value: '#E91E63' },
  { name: 'Sky', value: '#58A6FF' },
  { name: 'Slate', value: '#607D8B' },
] as const

export const themeCustomizerShadowLevels = [
  '0',
  '1',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
  '10',
  '11',
  '12',
  '13',
  '14',
  '15',
  '16',
  '17',
  '18',
  '19',
  '20',
  '21',
  '22',
  '23',
  '24',
] as const

export type ThemeCustomizerContentWidth = 'full' | 'standard' | 'wide'
export type ThemeCustomizerLayout = 'collapsed' | 'horizontal' | 'vertical'
export type ThemeCustomizerRadius = 'default' | 'extra' | 'large' | 'none' | 'small'
export type ThemeCustomizerShadow = (typeof themeCustomizerShadowLevels)[number]
export type ThemeCustomizerSkin = 'bordered' | 'default'
export type ThemeCustomizerTheme = 'auto' | 'dark' | 'light'

export interface ThemeCustomizerSettings {
  /** 桌面页面内容宽度档位（standard=1440px、wide=1920px、full=铺满）。 */
  contentWidth: ThemeCustomizerContentWidth
  /** 桌面导航布局。 */
  layout: ThemeCustomizerLayout
  /** 主题强调色。 */
  primaryColor: string
  /** 全局表面圆角档位。 */
  radius: ThemeCustomizerRadius
  /** 浅色主题是否使用半深色侧栏。 */
  semiDarkMenu: boolean
  /** 表面阴影档位（默认 0）。 */
  shadow: ThemeCustomizerShadow
  /** 表面边框皮肤。 */
  skin: ThemeCustomizerSkin
  /** 用户选择的主题偏好。 */
  theme: ThemeCustomizerTheme
}

type VuetifyThemeApi = ReturnType<typeof useTheme>

const defaultPrimaryColor = themeCustomizerPrimaryColors[0].value
const legacyDarkThemes = new Set(['glass', 'purple', 'transparent'])
const validContentWidths: ThemeCustomizerContentWidth[] = ['standard', 'wide', 'full']
const validLayouts: ThemeCustomizerLayout[] = ['vertical', 'collapsed', 'horizontal']
const validRadii: ThemeCustomizerRadius[] = ['none', 'small', 'default', 'large', 'extra']
const validShadows: readonly ThemeCustomizerShadow[] = themeCustomizerShadowLevels
const validSkins: ThemeCustomizerSkin[] = ['default', 'bordered']
const validThemes: ThemeCustomizerTheme[] = ['auto', 'light', 'dark']
const legacyShadowMap: Record<string, ThemeCustomizerShadow> = {
  high: '24',
  low: '6',
  medium: '12',
  none: '0',
}

let themeApplyVersion = 0

/** 判断当前代码是否运行在浏览器环境。 */
function isBrowser() {
  return typeof window !== 'undefined'
}

/** 校验主题主色是否为完整的六位十六进制颜色。 */
function isHexColor(color: unknown): color is string {
  return typeof color === 'string' && /^#[\da-f]{6}$/i.test(color)
}

/** 将历史主题枚举平滑归一化为支持的主题偏好。 */
export function normalizeThemeCustomizerTheme(
  theme: unknown,
  fallback: ThemeCustomizerTheme = 'auto',
): ThemeCustomizerTheme {
  if (typeof theme !== 'string') return fallback
  if (legacyDarkThemes.has(theme)) return 'dark'
  if (theme === 'default') return 'light'
  if (validThemes.includes(theme as ThemeCustomizerTheme)) return theme as ThemeCustomizerTheme

  return fallback
}

/** 读取并校验本地存储中的主题偏好；历史玻璃/透明/紫色自动平滑迁移为暗色并回写。 */
function readStoredThemePreference(): ThemeCustomizerTheme {
  if (!isBrowser()) return 'auto'

  const storedTheme = localStorage.getItem('theme')
  const normalized = normalizeThemeCustomizerTheme(storedTheme, 'auto')
  if (storedTheme && storedTheme !== normalized && legacyDarkThemes.has(storedTheme)) {
    localStorage.setItem('theme', normalized)
  }

  return normalized
}

/** 生成与当前主题偏好一致的定制器默认设置。 */
function getDefaultThemeCustomizerSettings(): ThemeCustomizerSettings {
  return {
    contentWidth: 'standard',
    layout: 'vertical',
    primaryColor: defaultPrimaryColor,
    radius: 'default',
    semiDarkMenu: false,
    shadow: '0',
    skin: 'default',
    theme: readStoredThemePreference(),
  }
}

/** 将旧版语义阴影档位迁移到 Vuetify elevation 数值档位。 */
function normalizeThemeCustomizerShadow(shadow: unknown): ThemeCustomizerShadow {
  if (validShadows.includes(shadow as ThemeCustomizerShadow)) return shadow as ThemeCustomizerShadow
  if (typeof shadow === 'string' && legacyShadowMap[shadow]) return legacyShadowMap[shadow]

  return '0'
}

/** 规范化持久化的主题定制设置并迁移旧值。 */
export function normalizeThemeCustomizerSettings(settings: Partial<ThemeCustomizerSettings>): ThemeCustomizerSettings {
  const fallback = getDefaultThemeCustomizerSettings()
  const storedRadius = settings.radius as string | undefined
  const radius = storedRadius === 'huge' ? 'extra' : storedRadius
  const rawPrimary = isHexColor(settings.primaryColor) ? settings.primaryColor.toUpperCase() : fallback.primaryColor
  const primaryColor = rawPrimary === '#8D51F9' ? defaultPrimaryColor : rawPrimary

  return {
    contentWidth: validContentWidths.includes(settings.contentWidth as ThemeCustomizerContentWidth)
      ? (settings.contentWidth as ThemeCustomizerContentWidth)
      : fallback.contentWidth,
    layout: validLayouts.includes(settings.layout as ThemeCustomizerLayout)
      ? (settings.layout as ThemeCustomizerLayout)
      : fallback.layout,
    primaryColor,
    radius: validRadii.includes(radius as ThemeCustomizerRadius) ? (radius as ThemeCustomizerRadius) : fallback.radius,
    semiDarkMenu: typeof settings.semiDarkMenu === 'boolean' ? settings.semiDarkMenu : fallback.semiDarkMenu,
    shadow: normalizeThemeCustomizerShadow(settings.shadow),
    skin: validSkins.includes(settings.skin as ThemeCustomizerSkin)
      ? (settings.skin as ThemeCustomizerSkin)
      : fallback.skin,
    theme: normalizeThemeCustomizerTheme(settings.theme, fallback.theme),
  }
}

/** 从本地存储读取主题定制器设置，异常数据或遗留的非归一化外观项会自动平滑收敛到干净默认值。 */
export function readThemeCustomizerSettings(): ThemeCustomizerSettings {
  const fallback = getDefaultThemeCustomizerSettings()

  if (!isBrowser()) return fallback

  try {
    const stored = localStorage.getItem(THEME_CUSTOMIZER_STORAGE_KEY)
    const parsed = stored ? (JSON.parse(stored) as Partial<ThemeCustomizerSettings>) : {}
    const storedThemeRaw = localStorage.getItem('theme')
    const themeInput = storedThemeRaw ?? parsed.theme
    const converged = normalizeThemeCustomizerSettings({
      ...parsed,
      radius: 'default',
      semiDarkMenu: false,
      shadow: '0',
      skin: 'default',
      theme: normalizeThemeCustomizerTheme(themeInput, 'auto'),
    })

    if (
      stored &&
      (parsed.radius !== 'default' ||
        parsed.shadow !== '0' ||
        parsed.skin !== 'default' ||
        parsed.semiDarkMenu === true)
    ) {
      localStorage.setItem(THEME_CUSTOMIZER_STORAGE_KEY, JSON.stringify(converged))
    }

    return converged
  } catch (error) {
    console.warn('读取主题定制设置失败，已使用默认设置:', error)

    return fallback
  }
}

// 生产构建会改写导出函数的声明形式，状态初始化必须放在读取函数定义之后。
const settingsState = ref<ThemeCustomizerSettings>(readThemeCustomizerSettings())

/** 将完整主题定制设置写入本地存储。 */
function persistThemeCustomizerSettings(settings: ThemeCustomizerSettings) {
  if (!isBrowser()) return

  localStorage.setItem(THEME_CUSTOMIZER_STORAGE_KEY, JSON.stringify(settings))
}

/** 广播主题定制设置变更，供布局与菜单同步响应。 */
function dispatchThemeCustomizerChange(settings: ThemeCustomizerSettings) {
  if (!isBrowser()) return

  window.dispatchEvent(
    new CustomEvent<ThemeCustomizerSettings>(THEME_CUSTOMIZER_CHANGE_EVENT, {
      detail: settings,
    }),
  )
}

/** 根据背景亮度选择可读的前景色。 */
function getTextColorForHex(backgroundColor: string) {
  const hex = backgroundColor.replace('#', '')
  const red = Number.parseInt(hex.slice(0, 2), 16)
  const green = Number.parseInt(hex.slice(2, 4), 16)
  const blue = Number.parseInt(hex.slice(4, 6), 16)
  const luminance = (0.299 * red + 0.587 * green + 0.114 * blue) / 255

  return luminance > 0.68 ? '#181A22' : '#FFFFFF'
}

/** 将主色写入所有 Vuetify 运行时主题（使用默认主色时保持明暗工作台各自审定主色）。 */
export function applyPrimaryColorToVuetify(color: string, themeApi: VuetifyThemeApi) {
  if (!isHexColor(color)) return

  const normalized = color.toUpperCase()
  const isDefaultPrimary = normalized === defaultPrimaryColor

  for (const [themeKey, themeDefinition] of Object.entries(themeApi.themes.value)) {
    const resolvedColor = isDefaultPrimary && themeKey === 'light' ? '#6E5DCF' : normalized
    themeDefinition.colors.primary = resolvedColor
    themeDefinition.colors['on-primary'] = getTextColorForHex(resolvedColor)
  }

  const activePrimaryColor = themeApi.current.value.colors.primary

  if (isBrowser()) {
    document.documentElement.style.setProperty('--initial-loader-color', activePrimaryColor)
    localStorage.setItem('materio-initial-loader-color', activePrimaryColor)
    syncThemeFavicon(activePrimaryColor)
  }
}

/** 将外观设置同步为根节点属性，使主题 CSS 无需刷新即可响应。 */
export function applyThemeCustomizerRootSettings(
  settings: Pick<
    ThemeCustomizerSettings,
    'contentWidth' | 'layout' | 'primaryColor' | 'radius' | 'semiDarkMenu' | 'shadow' | 'skin'
  >,
) {
  if (!isBrowser()) return

  const contentWidth = validContentWidths.includes(settings.contentWidth) ? settings.contentWidth : 'standard'

  document.documentElement.setAttribute('data-theme-content-width', contentWidth)
  document.documentElement.setAttribute('data-theme-layout', settings.layout)
  document.documentElement.setAttribute('data-theme-radius', settings.radius)
  document.documentElement.setAttribute('data-theme-semi-dark-menu', String(settings.semiDarkMenu))
  document.documentElement.setAttribute('data-theme-shadow', settings.shadow)
  document.documentElement.setAttribute('data-theme-skin', settings.skin)

  if (document.body) {
    document.body.setAttribute('data-theme-content-width', contentWidth)
    document.body.setAttribute('data-theme-layout', settings.layout)
    document.body.setAttribute('data-theme-radius', settings.radius)
    document.body.setAttribute('data-theme-semi-dark-menu', String(settings.semiDarkMenu))
    document.body.setAttribute('data-theme-shadow', settings.shadow)
    document.body.setAttribute('data-theme-skin', settings.skin)
  }
}

/** 将自动主题偏好解析为当前系统对应的实际主题。 */
function getResolvedThemeName(themePreference: ThemeCustomizerTheme) {
  if (themePreference === 'auto') {
    return checkPrefersColorSchemeIsDark() ? 'dark' : 'light'
  }

  return themePreference
}

/** 将实际主题名称同步到文档根节点和 body。 */
function syncThemeAttribute(themeName: string) {
  document.documentElement.setAttribute('data-theme', themeName)
  if (document.body) {
    document.body.setAttribute('data-theme', themeName)
  }
}

/** 应用主题偏好并避免异步样式加载造成旧主题回写。 */
async function applyThemePreference(themePreference: ThemeCustomizerTheme, themeApi: VuetifyThemeApi) {
  const currentVersion = ++themeApplyVersion
  const resolvedTheme = getResolvedThemeName(themePreference)

  themeApi.global.name.value = resolvedTheme

  await themeManager.setTheme(themePreference)

  if (currentVersion === themeApplyVersion) {
    syncThemeAttribute(resolvedTheme)
    saveLocalTheme(themePreference, themeApi.global)
  }
}

/** 应用已保存的主色、皮肤和布局，供 App 启动阶段在面板挂载前使用。 */
export function applyStoredThemeCustomizerAppearance(themeApi: VuetifyThemeApi) {
  const settings = readThemeCustomizerSettings()

  settingsState.value = settings
  applyPrimaryColorToVuetify(settings.primaryColor, themeApi)
  applyThemeCustomizerRootSettings(settings)

  return settings
}

/** 持久化部分主题定制设置并同步当前页面外观。 */
export function persistPartialThemeCustomizerSettings(patch: Partial<ThemeCustomizerSettings>) {
  const nextSettings = normalizeThemeCustomizerSettings({
    ...readThemeCustomizerSettings(),
    ...patch,
  })

  settingsState.value = nextSettings
  persistThemeCustomizerSettings(nextSettings)
  applyPrimaryColorToVuetify(nextSettings.primaryColor, vuetify.theme)
  applyThemeCustomizerRootSettings(nextSettings)
  dispatchThemeCustomizerChange(nextSettings)

  return nextSettings
}

/** 判断当前主题定制设置是否仍为默认值。 */
export function isDefaultThemeCustomizerSettings(settings: ThemeCustomizerSettings) {
  return (
    settings.contentWidth === 'standard' &&
    settings.layout === 'vertical' &&
    settings.primaryColor === defaultPrimaryColor &&
    settings.radius === 'default' &&
    settings.semiDarkMenu === false &&
    settings.shadow === '0' &&
    settings.skin === 'default' &&
    settings.theme === 'auto'
  )
}

/** 提供主题定制器面板使用的响应式状态与操作。 */
export function useThemeCustomizer() {
  const themeApi = useTheme()
  const settings = settingsState

  /** 合并、保存并应用一组主题定制设置。 */
  async function updateSettings(patch: Partial<ThemeCustomizerSettings>) {
    const previousTheme = settings.value.theme
    const nextSettings = normalizeThemeCustomizerSettings({
      ...settings.value,
      ...patch,
    })

    settings.value = nextSettings
    persistThemeCustomizerSettings(nextSettings)

    if (
      previousTheme !== nextSettings.theme ||
      themeApi.global.name.value !== getResolvedThemeName(nextSettings.theme)
    ) {
      await applyThemePreference(nextSettings.theme, themeApi)
    }

    applyPrimaryColorToVuetify(nextSettings.primaryColor, themeApi)
    applyThemeCustomizerRootSettings(nextSettings)

    dispatchThemeCustomizerChange(nextSettings)
  }

  /** 更新主题主色。 */
  function setPrimaryColor(color: string) {
    return updateSettings({ primaryColor: color })
  }

  /** 更新全局圆角档位。 */
  function setRadius(radius: ThemeCustomizerRadius) {
    return updateSettings({ radius })
  }

  /** 更新当前主题。 */
  function setTheme(theme: ThemeCustomizerTheme) {
    return updateSettings({ theme })
  }

  /** 更新全局阴影档位。 */
  function setShadow(shadow: ThemeCustomizerShadow) {
    return updateSettings({ shadow })
  }

  /** 更新表面皮肤。 */
  function setSkin(skin: ThemeCustomizerSkin) {
    return updateSettings({ skin })
  }

  /** 更新桌面布局模式。 */
  function setLayout(layout: ThemeCustomizerLayout) {
    return updateSettings({ layout })
  }

  /** 更新桌面页面内容宽度档位。 */
  function setContentWidth(contentWidth: ThemeCustomizerContentWidth) {
    return updateSettings({ contentWidth })
  }

  /** 更新浅色主题的半深色侧栏设置。 */
  function setSemiDarkMenu(semiDarkMenu: boolean) {
    return updateSettings({ semiDarkMenu })
  }

  /** 将主题定制器恢复到默认设置。 */
  async function resetSettings() {
    await updateSettings({
      contentWidth: 'standard',
      layout: 'vertical',
      primaryColor: defaultPrimaryColor,
      radius: 'default',
      semiDarkMenu: false,
      shadow: '0',
      skin: 'default',
      theme: 'auto',
    })
  }

  /** 在自动主题模式下响应系统配色变化。 */
  function handleSystemThemeChange() {
    if (settings.value.theme === 'auto') {
      void updateSettings({ theme: 'auto' })
    }
  }

  let mediaQuery: MediaQueryList | null = null

  onMounted(() => {
    settings.value = readThemeCustomizerSettings()
    applyPrimaryColorToVuetify(settings.value.primaryColor, themeApi)
    applyThemeCustomizerRootSettings(settings.value)

    mediaQuery = window.matchMedia?.('(prefers-color-scheme: dark)') ?? null
    mediaQuery?.addEventListener('change', handleSystemThemeChange)
  })

  onScopeDispose(() => {
    mediaQuery?.removeEventListener('change', handleSystemThemeChange)
  })

  return {
    isCustomized: computed(() => !isDefaultThemeCustomizerSettings(settings.value)),
    resetSettings,
    setContentWidth,
    setLayout,
    setPrimaryColor,
    setRadius,
    setSemiDarkMenu,
    setShadow,
    setSkin,
    setTheme,
    settings: readonly(settings),
  }
}
