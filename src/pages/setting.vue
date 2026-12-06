<script lang="ts" setup>
import { markRaw, shallowReactive, type Component } from 'vue'
import { useRoute } from 'vue-router'
import { useToast } from 'vue-toastification'
import { useDisplay } from 'vuetify'
import router from '@/router'
import { getSettingTabs } from '@/router/i18n-menu'
import { useDynamicHeaderTab } from '@/composables/useDynamicHeaderTab'
import { useShortcutTools } from '@/composables/useShortcutTools'
import { useTabWindowMotion } from '@/composables/useTabWindowMotion'
import {
  readThemeCustomizerSettings,
  THEME_CUSTOMIZER_CHANGE_EVENT,
  type ThemeCustomizerSettings,
} from '@/composables/useThemeCustomizer'
import { nativeChromeActive } from '@/native/layout'

const { t } = useI18n()
const route = useRoute()
const $toast = useToast()
const display = useDisplay()
const { visibleShortcuts, openShortcutDialog } = useShortcutTools()
const isCompactTopbar = computed(() => display.smAndDown.value)
const mobileSearchOpen = ref(false)
const searchInputRef = ref<HTMLInputElement | null>(null)
const tabNavRef = ref<HTMLElement | null>(null)
const navHasLeftOverflow = ref(false)
const navHasRightOverflow = ref(false)

function updateNavOverflowHint() {
  const el = tabNavRef.value
  if (!el) {
    navHasLeftOverflow.value = false
    navHasRightOverflow.value = false
    return
  }
  navHasLeftOverflow.value = el.scrollLeft > 6
  navHasRightOverflow.value = el.scrollWidth - el.clientWidth - el.scrollLeft > 6
}

function scrollSelectedTabIntoView() {
  const nav = tabNavRef.value
  if (!nav || !isCompactTopbar.value) return
  const activeBtn = nav.querySelector<HTMLElement>('.settings-topbar__tab.is-active')
  activeBtn?.scrollIntoView?.({ inline: 'center', block: 'nearest', behavior: 'smooth' })
  updateNavOverflowHint()
}

async function openMobileSearch() {
  mobileSearchOpen.value = true
  searchFocused.value = true
  await nextTick()
  searchInputRef.value?.focus()
}

function closeMobileSearch() {
  clearSearchBlurTimer()
  searchQuery.value = ''
  searchFocused.value = false
  mobileSearchOpen.value = false
}

type SettingTabKey = 'system' | 'directory' | 'rule' | 'search' | 'subscribe' | 'notification'

const TAB_ORDER: readonly SettingTabKey[] = ['system', 'directory', 'rule', 'search', 'subscribe', 'notification']
const VALID_TABS = new Set<string>(TAB_ORDER)

function isValidSettingTab(tab: unknown): tab is SettingTabKey {
  return typeof tab === 'string' && VALID_TABS.has(tab)
}

// 按需分包加载 6 大设定面板，同时保留预热缓存以消除首次切标签时的高度塌陷与空白闪烁
const tabComponentLoaders: Record<SettingTabKey, () => Promise<{ default: Component }>> = {
  system: () => import('@/views/setting/AccountSettingSystem.vue'),
  directory: () => import('@/views/setting/AccountSettingDirectory.vue'),
  rule: () => import('@/views/setting/AccountSettingRule.vue'),
  search: () => import('@/views/setting/AccountSettingSearch.vue'),
  subscribe: () => import('@/views/setting/AccountSettingSubscribe.vue'),
  notification: () => import('@/views/setting/AccountSettingNotification.vue'),
}

const resolvedTabComponents = shallowReactive<Partial<Record<SettingTabKey, Component>>>({})
const inflightTabLoads = new Map<SettingTabKey, Promise<Component | null>>()
const loadErrorTab = ref<SettingTabKey | null>(null)
const retryingLoad = ref(false)

function ensureTabModuleLoaded(tab: SettingTabKey): Promise<Component | null> {
  const existingComponent = resolvedTabComponents[tab]
  if (existingComponent) return Promise.resolve(existingComponent)

  const existingPromise = inflightTabLoads.get(tab)
  if (existingPromise) return existingPromise

  const loadPromise = tabComponentLoaders[tab]()
    .then(mod => {
      const comp = markRaw(mod.default)
      resolvedTabComponents[tab] = comp
      if (loadErrorTab.value === tab) {
        loadErrorTab.value = null
      }
      return comp
    })
    .catch(error => {
      inflightTabLoads.delete(tab)
      console.error(`加载设置面板失败 (${tab}):`, error)
      return null
    })

  inflightTabLoads.set(tab, loadPromise)
  return loadPromise
}

function preloadTab(tab: string) {
  if (isValidSettingTab(tab)) {
    void ensureTabModuleLoaded(tab)
  }
}

interface SettingSectionAnchor {
  id: string
  label: string
  icon: string
  advancedTab?: string
  keywords: string[]
}

interface SettingNavItem {
  tab: string
  title: string
  shortHint: string
  icon: string
  accent: 'primary' | 'info' | 'success' | 'warning'
  sections: SettingSectionAnchor[]
}

interface QuickJumpResult {
  key: string
  badge: string
  title: string
  subtitle: string
  icon: string
  action: () => void
}

const ownerRoutePath = route.path || '/setting'
const isPageActive = ref(true)

function isCurrentSettingRoute() {
  return isPageActive.value && route.path === ownerRoutePath
}

const initialQueryTab: SettingTabKey = isValidSettingTab(route.query.tab) ? route.query.tab : 'system'
// selectedTab 立刻响应顶栏按钮选中态，activeTab 等目标子面板模块就绪后再切入，彻底杜绝空白帧
const selectedTab = ref<string>(initialQueryTab)
const activeTab = ref<string>(initialQueryTab)
const visitedTabs = ref(new Set<string>([initialQueryTab]))
const searchQuery = ref('')
const searchFocused = ref(false)
const themeLayout = ref(readThemeCustomizerSettings().layout)
const { windowMotionClasses } = useTabWindowMotion(activeTab, TAB_ORDER)

let lastRequestedTab: SettingTabKey = initialQueryTab
let tabSwitchSeq = 0
let idlePreloadTimer: ReturnType<typeof setTimeout> | null = null
let idlePreloadHandle: number | null = null
let searchBlurTimer: ReturnType<typeof setTimeout> | null = null
let pulseDelayTimer: ReturnType<typeof setTimeout> | null = null
let pulseClearTimer: ReturnType<typeof setTimeout> | null = null
let pulsedElement: HTMLElement | null = null
let isUnmounted = false

function clearSearchBlurTimer() {
  if (searchBlurTimer !== null) {
    clearTimeout(searchBlurTimer)
    searchBlurTimer = null
  }
}

function clearPulseTimers() {
  if (pulseDelayTimer !== null) {
    clearTimeout(pulseDelayTimer)
    pulseDelayTimer = null
  }
  if (pulseClearTimer !== null) {
    clearTimeout(pulseClearTimer)
    pulseClearTimer = null
  }
  if (pulsedElement) {
    pulsedElement.classList.remove('mp-setting-card--pulse')
    pulsedElement = null
  }
}

async function loadInitialTab(tab: SettingTabKey) {
  const loaded = await ensureTabModuleLoaded(tab)
  if (isUnmounted || loaded || lastRequestedTab !== tab || resolvedTabComponents[tab]) return
  loadErrorTab.value = tab
  $toast.error('设置面板加载失败，请点击重试')
}

// 尽早拉起首屏目标设置面板模块，并在首屏分包失败时给出可见降级与重试入口
void loadInitialTab(initialQueryTab)

const systemViewRef = ref<{ openAdvancedTab?: (tab?: string) => void } | null>(null)

function handleThemeLayoutChange(event: Event) {
  themeLayout.value = (event as CustomEvent<ThemeCustomizerSettings>).detail.layout
}

// 仅在水平顶部导航或原生 App 外壳模式下向全局顶栏暴露动态标签，垂直布局模式下由页面顶部一体栏承载
const settingTabs = computed(() => getSettingTabs(t))
const headerTabItems = computed(() =>
  themeLayout.value === 'horizontal' || nativeChromeActive.value ? settingTabs.value : [],
)
const { registerHeaderTab } = useDynamicHeaderTab()
registerHeaderTab({
  items: headerTabItems,
  modelValue: selectedTab,
})

const settingNavItems = computed<SettingNavItem[]>(() => [
  {
    tab: 'system',
    title: t('settingTabs.system.title'),
    shortHint: '域名令牌 · 代理/TMDB · 下载与媒体服',
    icon: 'mdi-server-network',
    accent: 'primary',
    sections: [
      {
        id: 'sec-system-basic',
        label: '基础设置',
        icon: 'mdi-shield-key-outline',
        keywords: ['域名', 'app_domain', 'api', 'token', '令牌', 'github'],
      },
      {
        id: 'sec-system-advanced',
        label: '高级参数与网络',
        icon: 'mdi-tune-vertical',
        advancedTab: 'system',
        keywords: [
          '高级设置',
          '代理',
          'proxy',
          '识别数据源',
          'recognize_source',
          'tmdb',
          'doh',
          '日志',
          '缓存',
          '清理',
          '刮削开关',
          'rust',
        ],
      },
      {
        id: 'sec-system-downloaders',
        label: '下载器',
        icon: 'mdi-download-network-outline',
        keywords: ['下载器', 'qbittorrent', 'transmission', 'tr', 'qb'],
      },
      {
        id: 'sec-system-mediaservers',
        label: '媒体服务器',
        icon: 'mdi-television-play',
        keywords: ['媒体服务器', 'emby', 'jellyfin', 'plex', '飞牛', '极影视', '绿联'],
      },
    ],
  },
  {
    tab: 'directory',
    title: t('settingTabs.directory.title'),
    shortHint: '存储源 · 目录映射 · 分类与重命名',
    icon: 'mdi-folder-multiple-outline',
    accent: 'info',
    sections: [
      {
        id: 'sec-dir-storage',
        label: '存储源',
        icon: 'mdi-harddisk',
        keywords: ['存储', '115', '阿里云盘', 'alist', 'openlist', 'rclone', 'smb', '本地盘'],
      },
      {
        id: 'sec-dir-library',
        label: '目录与分类策略',
        icon: 'mdi-folder-cog-outline',
        keywords: ['目录', '下载目录', '媒体库目录', '二级分类', '自动分类', '硬链接', '整理方式'],
      },
      {
        id: 'sec-dir-organize',
        label: '刮削与重命名模板',
        icon: 'mdi-file-tree-outline',
        keywords: ['重命名', '命名格式', 'jinja', '刮削数据源', '空目录'],
      },
    ],
  },
  {
    tab: 'rule',
    title: t('settingTabs.rule.title'),
    shortHint: '自定义规则 · 规则组 · 选种优先级',
    icon: 'mdi-tune-variant',
    accent: 'warning',
    sections: [
      {
        id: 'sec-rule-custom',
        label: '自定义规则',
        icon: 'mdi-tune-variant',
        keywords: ['自定义规则', '正则', '包含', '排除', '促销', 'free', '特效', '杜比'],
      },
      {
        id: 'sec-rule-groups',
        label: '优先级规则组',
        icon: 'mdi-layers-triple-outline',
        keywords: ['规则组', '优先级规则组', '4k', '导入规则', '分享规则'],
      },
      {
        id: 'sec-rule-priority',
        label: '下载优先规则',
        icon: 'mdi-sort-ascending',
        keywords: ['做种数', '站点优先级', '资源优先级', '选种'],
      },
    ],
  },
  {
    tab: 'search',
    title: t('settingTabs.search.title'),
    shortHint: '搜索数据源 · 搜索过滤 · 索引站点',
    icon: 'mdi-magnify',
    accent: 'info',
    sections: [
      {
        id: 'sec-search-basic',
        label: '搜索基础参数',
        icon: 'mdi-magnify-expand',
        keywords: ['搜索数据源', '豆瓣', 'bangumi', '下载标签', '页数', '多名称搜索'],
      },
      {
        id: 'sec-search-sites',
        label: '默认搜索站点',
        icon: 'mdi-radar',
        keywords: ['搜索站点', '索引站点', 'indexersites'],
      },
    ],
  },
  {
    tab: 'subscribe',
    title: t('settingTabs.subscribe.title'),
    shortHint: 'RSS 周期 · 洗版规则 · 分类自动填充',
    icon: 'mdi-rss',
    accent: 'success',
    sections: [
      {
        id: 'sec-sub-basic',
        label: '订阅与洗版策略',
        icon: 'mdi-rss-box',
        keywords: ['订阅模式', 'rss', '洗版', '定时搜索', '本地媒体库检查'],
      },
      {
        id: 'sec-sub-sites',
        label: 'RSS 订阅站点',
        icon: 'mdi-access-point-network',
        keywords: ['订阅站点', 'rss站点'],
      },
      {
        id: 'sec-sub-autofill',
        label: '分类自动填充',
        icon: 'mdi-auto-fix',
        keywords: ['自动填充', '二级分类订阅', '下载回填', '保存路径'],
      },
    ],
  },
  {
    tab: 'notification',
    title: t('settingTabs.notification.title'),
    shortHint: '推送渠道 · 消息模板 · 范围与时段',
    icon: 'mdi-bell-outline',
    accent: 'warning',
    sections: [
      {
        id: 'sec-notify-channels',
        label: '通知渠道',
        icon: 'mdi-send-circle-outline',
        keywords: ['telegram', 'tg', '企业微信', 'wechat', 'app推送', '通知渠道', 'bot'],
      },
      {
        id: 'sec-notify-templates',
        label: '消息模板',
        icon: 'mdi-code-braces-box',
        keywords: ['消息模板', 'jinja2', '文案格式'],
      },
      {
        id: 'sec-notify-scope',
        label: '通知发送范围',
        icon: 'mdi-account-group-outline',
        keywords: ['发送范围', '仅管理员', '所有用户', '整理入库通知'],
      },
      {
        id: 'sec-notify-time',
        label: '发送时间段',
        icon: 'mdi-clock-check-outline',
        keywords: ['时间段', '免打扰', '静默时段'],
      },
    ],
  },
])

// 站点配置已迁移至站点管理页（/site?tab=setting），保留全局搜索直达入口方便查找
const siteSettingJumpEntries = [
  {
    id: 'sec-site-sync',
    label: 'CookieCloud 同步',
    icon: 'mdi-cloud-sync-outline',
    subtitle: 'CookieCloud · 站点同步 · 端对端加密与黑名单',
    keywords: ['站点', 'cookiecloud', 'cookie', '站点同步', '端对端加密', '黑名单'],
  },
  {
    id: 'sec-site-options',
    label: '访问与防盾策略',
    icon: 'mdi-earth',
    subtitle: '站点选项 · 刷新间隔 · 防盾仿真与站内信',
    keywords: ['站点', 'flaresolverr', '浏览器仿真', 'ocr', '验证码', '站内信', '刷新间隔'],
  },
  {
    id: 'sec-site-sentinel',
    label: '健康与熔断保护',
    icon: 'mdi-shield-alert-outline',
    subtitle: '站点哨兵 · 失败阈值 · 冷却时长与熔断解除',
    keywords: ['站点', '熔断', '熔断保护', '哨兵', '健康预警', '失败阈值', '冷却时长', '解除熔断'],
  },
  {
    id: 'sec-site-danger',
    label: '重置站点数据',
    icon: 'mdi-alert-octagon-outline',
    subtitle: '清空并恢复初始站点数据',
    keywords: ['站点', '重置站点', '清空站点', '删除站点'],
  },
]

// 高级系统设置子面板直达索引（供顶部搜索一键唤起弹窗对应页签）
const advancedDeepEntries = [
  {
    key: 'adv-system',
    advancedTab: 'system',
    title: '高级设置 · 运行与更新',
    subtitle: '全局图片缓存、大内存模式、SQLite WAL、自动更新与统计共享',
    icon: 'mdi-tune-vertical',
    keywords: ['全局图片缓存', '大内存', 'sqlite', 'wal', '自动更新', '统计共享'],
  },
  {
    key: 'adv-media',
    advancedTab: 'media',
    title: '高级设置 · 媒体与 TMDB',
    subtitle: '识别数据源、TMDB API 域名/Key、元数据语言、Fanart 与 NFO/图片刮削策略',
    icon: 'mdi-movie-open-outline',
    keywords: [
      '识别数据源',
      'recognize_source',
      '数据源',
      '豆瓣',
      'bangumi',
      'anilist',
      'tmdb',
      'api key',
      '图片域名',
      'fanart',
      'nfo',
      '刮削开关',
      '元数据缓存',
    ],
  },
  {
    key: 'adv-network',
    advancedTab: 'network',
    title: '高级设置 · 网络与代理',
    subtitle: 'HTTP/SOCKS 网络代理、GitHub / PIP 加速镜像、DoH 与安全图片域名',
    icon: 'mdi-lan',
    keywords: ['代理', 'proxy', 'github代理', '镜像', 'pip', 'doh', 'dns', '安全图片域名'],
  },
  {
    key: 'adv-data',
    advancedTab: 'data',
    title: '高级设置 · 自动数据清理',
    subtitle: '历史通知消息、下载记录、站点数据与整理记录保留天数',
    icon: 'mdi-database-outline',
    keywords: ['数据清理', '保留天数', '历史清理', '自动清理'],
  },
  {
    key: 'adv-log',
    advancedTab: 'log',
    title: '高级设置 · 日志与调试',
    subtitle: 'DEBUG 调试模式、日志级别、单文件大小上限与轮转备份数',
    icon: 'mdi-file-document-outline',
    keywords: ['debug', '调试模式', '日志级别', '日志文件', '轮转'],
  },
  {
    key: 'adv-dev',
    advancedTab: 'dev',
    title: '高级设置 · 实验室与性能',
    subtitle: 'Rust 原生加速、整理并发线程数、插件自动重载与本地插件仓库',
    icon: 'mdi-flask-outline',
    keywords: ['实验室', 'rust', '并发', '整理线程', '插件热重载', '本地仓库'],
  },
]

// 顶部搜索可用的高频运维工具直达列表
const quickUtilityItems = computed(() => {
  const pickTool = (dialogId: string) => visibleShortcuts.value.find(item => item.dialog === dialogId)
  const list: Array<{ key: string; title: string; subtitle: string; icon: string; invoke: () => void }> = []

  const toolDefs = [
    { id: 'words', fallbackTitle: '识别词与屏蔽词', fallbackSub: '自定义集数偏移与替换词表' },
    { id: 'scheduler', fallbackTitle: '定时服务', fallbackSub: '查看或手动触发后台定时任务' },
    { id: 'cache', fallbackTitle: '缓存管理', fallbackSub: '查看并清理识别与图片缓存' },
    { id: 'systemTest', fallbackTitle: '系统健康检查', fallbackSub: '逐项检测核心模块运行状态' },
  ]

  for (const def of toolDefs) {
    const found = pickTool(def.id)
    if (found) {
      list.push({
        key: def.id,
        title: found.title || def.fallbackTitle,
        subtitle: def.fallbackSub,
        icon: found.icon,
        invoke: () => openShortcutDialog(found),
      })
    }
  }
  return list
})

const quickJumpResults = computed<QuickJumpResult[]>(() => {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return []

  const results: QuickJumpResult[] = []

  // 1. 匹配 6 大分类及页内子板块锚点
  for (const nav of settingNavItems.value) {
    for (const sec of nav.sections) {
      const haystack = [nav.title, sec.label, ...sec.keywords].join(' ').toLowerCase()
      if (haystack.includes(q)) {
        results.push({
          key: `${nav.tab}-${sec.id}`,
          badge: nav.title,
          title: sec.label,
          subtitle: nav.shortHint,
          icon: sec.icon,
          action: () => (sec.advancedTab ? jumpToAdvancedTab(sec.advancedTab) : jumpToSection(nav.tab, sec.id)),
        })
      }
    }
  }

  // 2. 匹配已迁入站点管理页的站点配置入口（一键直达 /site?tab=setting）
  for (const siteSec of siteSettingJumpEntries) {
    const haystack = [siteSec.label, siteSec.subtitle, ...siteSec.keywords].join(' ').toLowerCase()
    if (haystack.includes(q)) {
      results.push({
        key: `site-${siteSec.id}`,
        badge: t('navItems.siteManager'),
        title: siteSec.label,
        subtitle: siteSec.subtitle,
        icon: siteSec.icon,
        action: () => jumpToSiteSetting(siteSec.id),
      })
    }
  }

  // 3. 匹配高级设置 6 大子面板（一键开窗直达）
  for (const adv of advancedDeepEntries) {
    const haystack = [adv.title, adv.subtitle, ...adv.keywords].join(' ').toLowerCase()
    if (haystack.includes(q)) {
      results.push({
        key: adv.key,
        badge: '高级系统面板',
        title: adv.title,
        subtitle: adv.subtitle,
        icon: adv.icon,
        action: () => jumpToAdvancedTab(adv.advancedTab),
      })
    }
  }

  // 3. 匹配运维工具
  for (const tool of quickUtilityItems.value) {
    const haystack = `${tool.title} ${tool.subtitle}`.toLowerCase()
    if (haystack.includes(q)) {
      results.push({
        key: `tool-${tool.key}`,
        badge: '运维工具',
        title: tool.title,
        subtitle: tool.subtitle,
        icon: tool.icon,
        action: () => {
          searchQuery.value = ''
          searchFocused.value = false
          tool.invoke()
        },
      })
    }
  }

  return results.slice(0, 8)
})

function markTabVisited(tab: string) {
  if (!tab) return
  if (visitedTabs.value.has(tab)) return
  const nextTabs = new Set(visitedTabs.value)
  nextTabs.add(tab)
  visitedTabs.value = nextTabs
}

function commitActiveTab(tab: SettingTabKey, preserveScroll = false) {
  markTabVisited(tab)
  loadErrorTab.value = null
  const changed = activeTab.value !== tab
  if (changed) {
    activeTab.value = tab
  }
  // 顶栏吸顶时若当前页面已向下滚动，在切入新面板同帧归位顶部，避免异步路由回调晚一帧甩顶；后台缓存态禁止误滚他页
  if (changed && !preserveScroll && isCurrentSettingRoute() && typeof window !== 'undefined' && window.scrollY > 0) {
    window.scrollTo({ top: 0, behavior: 'auto' })
  }
}

async function selectTab(tab: string, options: { preserveScroll?: boolean; syncUrl?: boolean } = {}) {
  if (!isValidSettingTab(tab)) return

  const preserveScroll = options.preserveScroll === true
  const syncUrl = options.syncUrl !== false

  lastRequestedTab = tab
  selectedTab.value = tab

  if (syncUrl && isCurrentSettingRoute() && route.query.tab !== tab) {
    router.replace({ path: ownerRoutePath, query: { ...route.query, tab } })
  }

  const requestSeq = ++tabSwitchSeq

  // 模块已预热就绪时同步切入，0ms 响应且零高度塌陷
  if (resolvedTabComponents[tab]) {
    commitActiveTab(tab, preserveScroll)
    return
  }

  // 首次极速点击尚未预热完成的标签时，保留旧面板可见直到目标模块就绪再切入
  const loaded = await ensureTabModuleLoaded(tab)
  if (isUnmounted || requestSeq !== tabSwitchSeq || lastRequestedTab !== tab) return

  if (!loaded) {
    const fallbackTab = isValidSettingTab(activeTab.value) ? activeTab.value : null
    if (fallbackTab && resolvedTabComponents[fallbackTab]) {
      // 当前已有可见面板时回退选中态与 URL，避免页签与内容区错位
      lastRequestedTab = fallbackTab
      selectedTab.value = fallbackTab
      if (syncUrl && isCurrentSettingRoute() && route.query.tab !== fallbackTab) {
        router.replace({ path: ownerRoutePath, query: { ...route.query, tab: fallbackTab } })
      }
      $toast.error('设置面板加载失败，请稍后重试')
    } else {
      activeTab.value = tab
      loadErrorTab.value = tab
      $toast.error('设置面板加载失败，请点击重试')
    }
    return
  }

  commitActiveTab(tab, preserveScroll)
}

async function retryLoadFailedTab() {
  const targetTab = loadErrorTab.value ?? (isValidSettingTab(activeTab.value) ? activeTab.value : 'system')
  if (retryingLoad.value) return
  retryingLoad.value = true
  try {
    const loaded = await ensureTabModuleLoaded(targetTab)
    if (isUnmounted) return
    if (loaded) {
      lastRequestedTab = targetTab
      selectedTab.value = targetTab
      commitActiveTab(targetTab, true)
    } else {
      loadErrorTab.value = targetTab
      $toast.error('设置面板加载失败，请稍后重试')
    }
  } finally {
    retryingLoad.value = false
  }
}

function scheduleBackgroundTabPreload() {
  const runPreload = () => {
    idlePreloadTimer = null
    idlePreloadHandle = null
    for (const tab of TAB_ORDER) {
      if (!resolvedTabComponents[tab]) {
        void ensureTabModuleLoaded(tab)
      }
    }
    // 顺手预热设置子面板拖拽组件块，避免目录/下载器/规则卡片首次展开时二次跳变
    void import('vuedraggable').catch(() => {})
  }

  if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
    idlePreloadHandle = (
      window as Window & { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number }
    ).requestIdleCallback(runPreload, { timeout: 600 })
    return
  }

  idlePreloadTimer = setTimeout(runPreload, 120)
}

async function scrollAndPulseElement(elementId: string) {
  clearPulseTimers()
  await nextTick()
  if (isUnmounted || !isCurrentSettingRoute()) return
  // 留出一帧等待异步子组件完成首次挂载
  await new Promise<void>(resolve => {
    pulseDelayTimer = setTimeout(() => {
      pulseDelayTimer = null
      resolve()
    }, 60)
  })
  if (isUnmounted || !isCurrentSettingRoute()) return
  const target = document.getElementById(elementId)
  if (!target) return
  target.scrollIntoView({ behavior: 'smooth', block: 'start' })
  target.classList.remove('mp-setting-card--pulse')
  void target.offsetWidth
  target.classList.add('mp-setting-card--pulse')
  pulsedElement = target
  pulseClearTimer = setTimeout(() => {
    target.classList.remove('mp-setting-card--pulse')
    if (pulsedElement === target) {
      pulsedElement = null
    }
    pulseClearTimer = null
  }, 1400)
}

function jumpToSiteSetting(sectionId?: string) {
  clearSearchBlurTimer()
  searchQuery.value = ''
  searchFocused.value = false
  mobileSearchOpen.value = false
  router.push({
    path: '/site',
    query: sectionId ? { tab: 'setting', section: sectionId } : { tab: 'setting' },
  })
}

function redirectLegacySiteTabIfNeeded(): boolean {
  if (!isCurrentSettingRoute() || route.query.tab !== 'site') return false
  const section =
    typeof route.query.section === 'string' && route.query.section.trim() ? route.query.section.trim() : undefined
  router.replace({
    path: '/site',
    query: section ? { tab: 'setting', section } : { tab: 'setting' },
  })
  return true
}

async function jumpToSection(tab: string, sectionId: string) {
  clearSearchBlurTimer()
  searchQuery.value = ''
  searchFocused.value = false
  mobileSearchOpen.value = false
  await selectTab(tab, { preserveScroll: true })
  await scrollAndPulseElement(sectionId)
}

async function jumpToAdvancedTab(advancedTab: string) {
  clearSearchBlurTimer()
  searchQuery.value = ''
  searchFocused.value = false
  mobileSearchOpen.value = false
  await selectTab('system', { preserveScroll: true })
  await nextTick()
  for (let attempt = 0; attempt < 10; attempt++) {
    if (isUnmounted || !isCurrentSettingRoute()) return
    if (systemViewRef.value?.openAdvancedTab) {
      systemViewRef.value.openAdvancedTab(advancedTab)
      return
    }
    await new Promise(resolve => setTimeout(resolve, 50))
  }
}

function handleSearchEnter() {
  if (quickJumpResults.value.length > 0) {
    quickJumpResults.value[0].action()
  }
}

function handleSearchFocus() {
  clearSearchBlurTimer()
  searchFocused.value = true
}

function handleSearchBlur() {
  clearSearchBlurTimer()
  searchBlurTimer = setTimeout(() => {
    searchBlurTimer = null
    searchFocused.value = false
  }, 160)
}

watch(
  () => route.query.tab,
  queryTab => {
    // KeepAlive 后台缓存实例不响应其他路由的同名 ?tab=，避免悄悄切换面板或强行滚顶当前页
    if (!isCurrentSettingRoute()) return
    if (redirectLegacySiteTabIfNeeded()) return
    if (isValidSettingTab(queryTab) && queryTab !== lastRequestedTab) {
      void selectTab(queryTab, { syncUrl: false })
    }
  },
)

watch(selectedTab, tab => {
  if (isValidSettingTab(tab) && tab !== lastRequestedTab) {
    void selectTab(tab)
  }
  void nextTick(scrollSelectedTabIntoView)
})

watch(isCompactTopbar, compact => {
  if (!compact) {
    mobileSearchOpen.value = false
  }
  void nextTick(updateNavOverflowHint)
})

watch(activeTab, tab => {
  markTabVisited(tab)
})

onActivated(() => {
  isPageActive.value = true
  if (redirectLegacySiteTabIfNeeded()) return
  if (isCurrentSettingRoute() && isValidSettingTab(route.query.tab) && route.query.tab !== lastRequestedTab) {
    void selectTab(route.query.tab, { syncUrl: false })
  }
})

onDeactivated(() => {
  isPageActive.value = false
  clearSearchBlurTimer()
  clearPulseTimers()
  searchFocused.value = false
})

onMounted(() => {
  window.addEventListener(THEME_CUSTOMIZER_CHANGE_EVENT, handleThemeLayoutChange)
  window.addEventListener('resize', updateNavOverflowHint)
  if (redirectLegacySiteTabIfNeeded()) return
  if (!isValidSettingTab(activeTab.value)) {
    selectedTab.value = 'system'
    activeTab.value = 'system'
    lastRequestedTab = 'system'
  }
  markTabVisited(activeTab.value)
  if (isValidSettingTab(activeTab.value)) {
    void loadInitialTab(activeTab.value)
  }
  void nextTick(scrollSelectedTabIntoView)
  scheduleBackgroundTabPreload()
})

onUnmounted(() => {
  isUnmounted = true
  window.removeEventListener(THEME_CUSTOMIZER_CHANGE_EVENT, handleThemeLayoutChange)
  window.removeEventListener('resize', updateNavOverflowHint)
  clearSearchBlurTimer()
  clearPulseTimers()
  if (idlePreloadTimer !== null) {
    clearTimeout(idlePreloadTimer)
    idlePreloadTimer = null
  }
  if (idlePreloadHandle !== null && typeof window !== 'undefined' && 'cancelIdleCallback' in window) {
    ;(window as Window & { cancelIdleCallback: (handle: number) => void }).cancelIdleCallback(idlePreloadHandle)
    idlePreloadHandle = null
  }
})
</script>

<template>
  <div class="settings-workbench">
    <!-- 顶部一体导航栏：桌面端保持卡片一体栏，移动端收敛为无框单行吸顶滑条 + 图标展开式搜索 -->
    <div
      class="settings-topbar"
      :class="{
        'settings-topbar--search-only': headerTabItems.length > 0,
        'settings-topbar--mobile-compact': isCompactTopbar && headerTabItems.length === 0,
        'settings-topbar--mobile-searching': isCompactTopbar && mobileSearchOpen,
      }"
    >
      <div
        v-if="headerTabItems.length === 0 && !(isCompactTopbar && mobileSearchOpen)"
        class="settings-topbar__nav-wrap"
        :class="{
          'has-left-fade': isCompactTopbar && navHasLeftOverflow,
          'has-right-fade': isCompactTopbar && navHasRightOverflow,
        }"
      >
        <nav
          ref="tabNavRef"
          class="settings-topbar__nav"
          aria-label="系统设定分类导航"
          @scroll.passive="updateNavOverflowHint"
        >
          <button
            v-for="item in settingNavItems"
            :key="item.tab"
            type="button"
            class="settings-topbar__tab"
            :class="{ 'is-active': selectedTab === item.tab }"
            :title="item.shortHint"
            :aria-current="selectedTab === item.tab ? 'page' : undefined"
            @mouseenter="preloadTab(item.tab)"
            @focus="preloadTab(item.tab)"
            @click="selectTab(item.tab)"
          >
            <span class="settings-topbar__tab-icon" :class="`settings-topbar__tab-icon--${item.accent}`">
              <VIcon :icon="item.icon" size="15" />
            </span>
            <span class="settings-topbar__tab-title">{{ item.title }}</span>
          </button>
        </nav>
      </div>

      <!-- 移动端未展开搜索时仅展示右侧紧凑搜索图标按钮，零第二行占高 -->
      <button
        v-if="isCompactTopbar && headerTabItems.length === 0 && !mobileSearchOpen"
        type="button"
        class="settings-search-trigger"
        aria-label="展开设置搜索"
        @click="openMobileSearch"
      >
        <VIcon icon="mdi-magnify" size="17" />
      </button>

      <!-- 全局配置项即时检索跳板 -->
      <div v-else class="settings-search-box" :class="{ 'settings-search-box--mobile': isCompactTopbar }">
        <div class="settings-search-row">
          <div class="settings-search-input-wrap mp-search-field">
            <VIcon icon="mdi-magnify" size="16" class="settings-search-icon" />
            <input
              ref="searchInputRef"
              v-model="searchQuery"
              type="search"
              class="settings-search-input"
              placeholder="搜索设置项..."
              aria-label="快速查找设置项"
              @focus="handleSearchFocus"
              @blur="handleSearchBlur"
              @keydown.enter.prevent="handleSearchEnter"
              @keydown.esc.prevent="isCompactTopbar ? closeMobileSearch() : undefined"
            />
            <button
              v-if="searchQuery"
              type="button"
              class="settings-search-clear"
              aria-label="清空搜索"
              @mousedown.prevent="searchQuery = ''"
            >
              <VIcon icon="mdi-close-circle" size="14" />
            </button>
          </div>
          <button
            v-if="isCompactTopbar && headerTabItems.length === 0"
            type="button"
            class="settings-search-cancel"
            @click="closeMobileSearch"
          >
            {{ t('common.cancel') }}
          </button>
        </div>

        <!-- 搜索结果即时跳板浮层 -->
        <div v-if="searchQuery.trim() && searchFocused" class="settings-search-dropdown" role="listbox">
          <template v-if="quickJumpResults.length > 0">
            <button
              v-for="res in quickJumpResults"
              :key="res.key"
              type="button"
              class="settings-search-item"
              @mousedown.prevent="res.action()"
            >
              <span class="settings-search-item__icon">
                <VIcon :icon="res.icon" size="16" />
              </span>
              <span class="settings-search-item__body">
                <span class="settings-search-item__top">
                  <span class="settings-search-item__title">{{ res.title }}</span>
                  <span class="settings-search-item__badge">{{ res.badge }}</span>
                </span>
                <span class="settings-search-item__sub">{{ res.subtitle }}</span>
              </span>
            </button>
          </template>
          <div v-else class="settings-search-empty">未找到匹配的设置模块</div>
        </div>
      </div>
    </div>

    <!-- 主配置舞台 -->
    <div class="settings-main">
      <!-- 首屏或当前面板分包加载失败时的可见降级与重试入口 -->
      <div
        v-if="loadErrorTab === activeTab && !resolvedTabComponents[activeTab as SettingTabKey]"
        class="settings-load-error"
        data-testid="setting-tab-load-error"
        role="alert"
      >
        <VIcon icon="mdi-alert-circle-outline" size="28" color="error" />
        <div class="settings-load-error__title">设置面板加载失败</div>
        <div class="settings-load-error__desc">无法加载当前设置分包，请检查网络或刷新后重试。</div>
        <VBtn color="primary" variant="tonal" size="small" :loading="retryingLoad" @click="retryLoadFailedTab">
          {{ t('common.retry') }}
        </VBtn>
      </div>
      <!-- 按需懒挂载的 6 大设置面板 -->
      <VWindow
        v-model="activeTab"
        class="settings-content-window disable-tab-transition"
        :class="windowMotionClasses"
        :touch="false"
      >
        <VWindowItem value="system" :transition="false" :reverse-transition="false">
          <component
            :is="resolvedTabComponents.system"
            v-if="visitedTabs.has('system') && resolvedTabComponents.system"
            ref="systemViewRef"
            :active="activeTab === 'system'"
          />
        </VWindowItem>
        <VWindowItem value="directory" :transition="false" :reverse-transition="false">
          <component
            :is="resolvedTabComponents.directory"
            v-if="visitedTabs.has('directory') && resolvedTabComponents.directory"
            :active="activeTab === 'directory'"
          />
        </VWindowItem>
        <VWindowItem value="rule" :transition="false" :reverse-transition="false">
          <component
            :is="resolvedTabComponents.rule"
            v-if="visitedTabs.has('rule') && resolvedTabComponents.rule"
            :active="activeTab === 'rule'"
          />
        </VWindowItem>
        <VWindowItem value="search" :transition="false" :reverse-transition="false">
          <component
            :is="resolvedTabComponents.search"
            v-if="visitedTabs.has('search') && resolvedTabComponents.search"
            :active="activeTab === 'search'"
          />
        </VWindowItem>
        <VWindowItem value="subscribe" :transition="false" :reverse-transition="false">
          <component
            :is="resolvedTabComponents.subscribe"
            v-if="visitedTabs.has('subscribe') && resolvedTabComponents.subscribe"
            :active="activeTab === 'subscribe'"
          />
        </VWindowItem>
        <VWindowItem value="notification" :transition="false" :reverse-transition="false">
          <component
            :is="resolvedTabComponents.notification"
            v-if="visitedTabs.has('notification') && resolvedTabComponents.notification"
            :active="activeTab === 'notification'"
          />
        </VWindowItem>
      </VWindow>
    </div>
  </div>
</template>

<style scoped lang="scss">
.settings-workbench {
  display: flex;
  flex-direction: column;
  gap: 14px;
  inline-size: 100%;
  min-inline-size: 0;
}

.settings-load-error {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 40px 20px;
  border: 1px solid var(--mp-border-card);
  border-radius: 12px;
  background-color: rgb(var(--v-theme-surface));
  gap: 8px;
  text-align: center;
}

.settings-load-error__title {
  color: rgb(var(--v-theme-on-surface));
  font-size: 15px;
  font-weight: 600;
}

.settings-load-error__desc {
  color: rgba(var(--v-theme-on-surface), 0.68);
  font-size: 13px;
  margin-block-end: 6px;
}

/* ===== 顶部一体导航栏 ===== */
.settings-topbar {
  position: sticky;
  z-index: 30;
  inset-block-start: calc(var(--layout-navbar-block-size, 64px) + 10px);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  padding: 6px 8px;
  border: 1px solid var(--mp-border-card);
  border-radius: 12px;
  background-color: rgb(var(--v-theme-surface));
  box-shadow: var(--app-surface-shadow);
  gap: 8px 12px;
  min-inline-size: 0;
}

.settings-topbar--search-only {
  justify-content: flex-end;
  padding: 0;
  border: 0;
  background: transparent;
  box-shadow: none;
}

.settings-topbar__nav-wrap {
  position: relative;
  flex: 1 1 auto;
  min-inline-size: 0;
}

.settings-topbar__nav-wrap.has-left-fade:not(.has-right-fade) .settings-topbar__nav {
  -webkit-mask-image: linear-gradient(to right, transparent 0%, #000 22px, #000 100%);
  mask-image: linear-gradient(to right, transparent 0%, #000 22px, #000 100%);
}

.settings-topbar__nav-wrap.has-right-fade:not(.has-left-fade) .settings-topbar__nav {
  -webkit-mask-image: linear-gradient(to right, #000 0%, #000 calc(100% - 26px), transparent 100%);
  mask-image: linear-gradient(to right, #000 0%, #000 calc(100% - 26px), transparent 100%);
}

.settings-topbar__nav-wrap.has-left-fade.has-right-fade .settings-topbar__nav {
  -webkit-mask-image: linear-gradient(to right, transparent 0%, #000 22px, #000 calc(100% - 26px), transparent 100%);
  mask-image: linear-gradient(to right, transparent 0%, #000 22px, #000 calc(100% - 26px), transparent 100%);
}

.settings-topbar__nav {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  gap: 4px;
  min-inline-size: 0;
  overflow-x: auto;
  scrollbar-width: none;

  &::-webkit-scrollbar {
    display: none;
  }
}

.settings-search-trigger {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 8px;
  background: var(--mp-surface-recessed);
  block-size: 32px;
  color: rgba(var(--v-theme-on-surface), 0.72);
  cursor: pointer;
  inline-size: 32px;
  transition:
    background-color 0.16s var(--mp-motion-ease-standard),
    color 0.16s var(--mp-motion-ease-standard);

  &:hover,
  &:active {
    background: var(--mp-tile-hover-bg);
    color: rgb(var(--v-theme-on-surface));
  }
}

.settings-search-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.settings-search-row .settings-search-input-wrap {
  flex: 1 1 auto;
  min-inline-size: 0;
}

.settings-search-cancel {
  flex: 0 0 auto;
  padding: 4px 6px;
  border: 0;
  background: transparent;
  color: rgb(var(--v-theme-primary));
  cursor: pointer;
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
}

.settings-topbar__tab-title {
  color: inherit;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.3;
}

.settings-topbar__tab {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  padding: 5px 10px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  block-size: 34px;
  color: rgba(var(--v-theme-on-surface), 0.78);
  cursor: pointer;
  gap: 7px;
  text-align: start;
  transition:
    background-color 0.16s var(--mp-motion-ease-standard),
    border-color 0.16s var(--mp-motion-ease-standard),
    color 0.16s var(--mp-motion-ease-standard);
  white-space: nowrap;

  &:focus-visible {
    outline: 2px solid rgba(var(--v-theme-primary), 0.55);
    outline-offset: 1px;
  }

  &:hover:not(.is-active) {
    background: var(--mp-tile-bg);
    color: rgb(var(--v-theme-on-surface));
  }

  &.is-active {
    border-color: var(--mp-tile-selected-border);
    background: var(--mp-tile-selected-bg);
    box-shadow: var(--mp-tab-active-shadow);

    .settings-topbar__tab-title {
      color: rgb(var(--v-theme-primary));
      font-weight: 600;
    }
  }
}

.settings-topbar__tab-icon {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  background: rgba(var(--v-theme-primary), 0.1);
  block-size: 22px;
  color: rgb(var(--v-theme-primary));
  inline-size: 22px;
}

.settings-topbar__tab-icon--info {
  background: rgba(var(--v-theme-info), 0.1);
  color: rgb(var(--v-theme-info));
}

.settings-topbar__tab-icon--success {
  background: rgba(var(--v-theme-success), 0.1);
  color: rgb(var(--v-theme-success));
}

.settings-topbar__tab-icon--warning {
  background: rgba(var(--v-theme-warning), 0.12);
  color: rgb(var(--v-theme-warning));
}

/* 搜索跳板框（对齐 .mp-search-field 无框凹槽风格） */
.settings-search-box {
  position: relative;
  z-index: 20;
  flex: 0 0 auto;
  inline-size: clamp(190px, 21vw, 256px);
}

.settings-search-input-wrap {
  display: flex;
  align-items: center;
  padding: 0 10px;
  border: 1px solid transparent;
  border-radius: 8px;
  background-color: var(--mp-surface-recessed);
  block-size: 32px;
  gap: 7px;
  transition:
    border-color 0.16s var(--mp-motion-ease-standard),
    background-color 0.16s var(--mp-motion-ease-standard);

  &:hover {
    background-color: var(--mp-tile-hover-bg);
  }

  &:focus-within {
    border-color: rgba(var(--v-theme-primary), 0.55);
    background-color: rgb(var(--v-theme-surface));
  }
}

.settings-search-icon {
  flex-shrink: 0;
  color: rgba(var(--v-theme-on-surface), 0.45);
}

.settings-search-input {
  flex: 1 1 auto;
  padding: 0;
  border: 0;
  background: transparent;
  color: rgb(var(--v-theme-on-surface));
  font-size: 12.5px;
  line-height: 1.4;
  min-inline-size: 0;
  outline: none;

  &::placeholder {
    color: rgba(var(--v-theme-on-surface), 0.42);
  }

  &::-webkit-search-cancel-button {
    display: none;
  }
}

.settings-search-clear {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 0;
  background: transparent;
  color: rgba(var(--v-theme-on-surface), 0.45);
  cursor: pointer;

  &:hover {
    color: rgb(var(--v-theme-on-surface));
  }
}

.settings-search-dropdown {
  position: absolute;
  z-index: 40;
  inset-block-start: calc(100% + 6px);
  inset-inline-end: 0;
  overflow: hidden;
  padding: 5px;
  border: 1px solid var(--mp-border-hover);
  border-radius: 10px;
  background: rgb(var(--v-theme-surface));
  box-shadow: 0 14px 34px rgba(0, 0, 0, 0.28);
  min-inline-size: min(360px, 92vw);
}

.settings-search-item {
  display: flex;
  align-items: flex-start;
  padding: 8px 9px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: rgb(var(--v-theme-on-surface));
  cursor: pointer;
  gap: 9px;
  inline-size: 100%;
  text-align: start;
  transition: background-color 0.14s ease;

  &:hover {
    background: var(--mp-item-active-bg, rgba(var(--v-theme-primary), 0.08));
  }
}

.settings-search-item__icon {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  background: rgba(var(--v-theme-primary), 0.1);
  block-size: 26px;
  color: rgb(var(--v-theme-primary));
  inline-size: 26px;
  margin-block-start: 1px;
}

.settings-search-item__body {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 2px;
  min-inline-size: 0;
}

.settings-search-item__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.settings-search-item__title {
  color: rgb(var(--v-theme-on-surface));
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.3;
}

.settings-search-item__badge {
  flex-shrink: 0;
  border-radius: 4px;
  background: rgba(var(--v-theme-on-surface), 0.06);
  color: rgba(var(--v-theme-on-surface), 0.62);
  font-size: 10.5px;
  font-weight: 500;
  line-height: 1.2;
  padding-block: 1.5px;
  padding-inline: 5px;
}

.settings-search-item__sub {
  overflow: hidden;
  color: rgba(var(--v-theme-on-surface), 0.54);
  font-size: 11px;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.settings-search-empty {
  padding: 14px 10px;
  color: rgba(var(--v-theme-on-surface), 0.5);
  font-size: 12px;
  text-align: center;
}

/* ===== 主配置舞台 ===== */
.settings-main {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-inline-size: 0;
}

/* 顶栏吸顶时确保锚点定位留足偏移，不被顶栏遮挡 */
:deep(.mp-setting-card) {
  scroll-margin-block-start: calc(var(--layout-navbar-block-size, 64px) + 68px);
}

@media (width <= 960px) {
  .settings-topbar--mobile-compact {
    position: sticky;
    z-index: 25;
    inset-block-start: var(--layout-navbar-block-size, 56px);
    flex-wrap: nowrap;
    padding: 6px 2px 8px;
    border: 0;
    border-block-end: 1px solid var(--mp-hairline);
    border-radius: 0;
    background: color-mix(in srgb, var(--mp-canvas-bg, rgb(var(--v-theme-background))) 92%, transparent);
    box-shadow: none;
    gap: 8px;
    margin-block-start: -4px;
  }

  .settings-search-box--mobile {
    flex: 1 1 100%;
    inline-size: 100%;
  }

  .settings-search-dropdown {
    inset-inline: 0;
    min-inline-size: 0;
  }
}

/* ===== 移动端（<= 600px）紧凑分层与防溢出适配 ===== */
@media (width <= 600px) {
  .settings-workbench {
    gap: 10px;
    padding-block-end: env(safe-area-inset-bottom, 0px);
  }

  .settings-topbar:not(.settings-topbar--mobile-compact) {
    padding: 6px;
    border-radius: 10px;
  }

  .settings-topbar__tab {
    padding: 4px 9px;
    border-radius: 8px;
    block-size: 32px;
    gap: 6px;
  }

  .settings-topbar__tab-icon {
    block-size: 20px;
    inline-size: 20px;
  }

  .settings-topbar__tab-title {
    font-size: 12.5px;
  }

  .settings-search-input-wrap {
    border-radius: 8px;
    block-size: 32px;
    padding-inline: 10px;
  }

  .settings-search-dropdown {
    inline-size: 100%;
    max-block-size: min(55vh, 320px);
    min-inline-size: 0;
    overflow-y: auto;
  }

  .settings-search-item__title,
  .settings-search-item__sub {
    overflow-wrap: anywhere;
    word-break: normal;
  }

  .settings-main {
    gap: 12px;
  }
}
</style>
