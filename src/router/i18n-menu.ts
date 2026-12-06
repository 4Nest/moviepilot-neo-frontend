import { useGlobalSettingsStore, useUserStore } from '@/stores'
import type { NavMenu, NavMenuTabItem } from '@/@layouts/types'
import type { TextTranslator } from '@/composables/useChineseText'

/** 构建当前语言与全局模式对应的主导航菜单。 */
export function getNavMenus(t: TextTranslator): NavMenu[] {
  const globalSettingsStore = useGlobalSettingsStore()
  const userStore = useUserStore()
  const isSuperUser = userStore.superUser

  // 检查是否为高级模式
  const isAdvancedMode = globalSettingsStore.get('ADVANCED_MODE') !== false

  const menus: NavMenu[] = [
    {
      title: t('navItems.dashboard'),
      icon: 'mdi-home-outline',
      iconColor: 'primary',
      to: '/dashboard',
      header: t('menu.start'),
      admin: true,
      footer: true,
    },
    {
      title: t('navItems.searchResult'),
      icon: 'mdi-magnify',
      iconColor: 'info',
      to: '/resource',
      header: t('menu.start'),
      admin: true,
    },
    {
      title: t('navItems.recommend'),
      icon: 'mdi-star-outline',
      iconColor: 'primary',
      to: '/recommend',
      header: t('menu.discovery'),
      admin: false,
      footer: true,
      tabs: getRecommendTabs(t),
    },
    {
      title: t('navItems.explore'),
      icon: 'mdi-apple-safari',
      iconColor: 'info',
      to: '/discover',
      header: t('menu.discovery'),
      admin: false,
      footer: true,
      tabs: getDiscoverTabs(t),
    },
    {
      title: t('navItems.movie'),
      full_title: t('navItems.movieSubscribe'),
      icon: 'mdi-movie-open-outline',
      iconColor: 'success',
      to: '/subscribe/movie',
      header: t('menu.subscribe'),
      admin: false,
      footer: !isSuperUser,
      tabs: getSubscribeMovieTabs(t),
    },
    {
      title: t('navItems.tv'),
      full_title: t('navItems.tvSubscribe'),
      icon: 'mdi-television',
      iconColor: 'warning',
      to: '/subscribe/tv',
      header: t('menu.subscribe'),
      admin: false,
      footer: !isSuperUser,
      tabs: getSubscribeTvTabs(t),
    },
    {
      title: t('navItems.workflow'),
      full_title: t('navItems.workflow'),
      icon: 'mdi-state-machine',
      iconColor: 'primary',
      to: '/workflow',
      header: t('menu.subscribe'),
      admin: true,
      footer: false,
      tabs: getWorkflowTabs(t),
    },
    {
      title: t('navItems.downloadManager'),
      icon: 'mdi-download-outline',
      iconColor: 'info',
      to: '/downloading',
      header: t('menu.organize'),
      admin: true,
    },
    {
      title: t('navItems.mediaOrganize'),
      icon: 'mdi-folder-play-outline',
      iconColor: 'warning',
      to: '/history',
      header: t('menu.organize'),
      admin: true,
    },
    {
      title: t('navItems.fileManager'),
      icon: 'mdi-folder-multiple-outline',
      iconColor: 'success',
      to: '/filemanager',
      header: t('menu.organize'),
      admin: true,
    },
    {
      title: t('navItems.pluginManager'),
      icon: 'mdi-puzzle-outline',
      iconColor: 'primary',
      to: '/plugins',
      header: t('menu.system'),
      admin: true,
      tabs: getPluginTabs(t),
    },
    {
      title: t('navItems.siteManager'),
      icon: 'mdi-web',
      iconColor: 'info',
      to: '/site',
      header: t('menu.system'),
      admin: true,
      tabs: getSiteTabs(t),
    },
    ...(isAdvancedMode
      ? [
          {
            title: t('navItems.settings'),
            icon: 'mdi-cog-outline',
            iconColor: 'secondary',
            to: '/setting',
            header: t('menu.system'),
            admin: true,
            tabs: getSettingTabs(t),
          } as NavMenu,
        ]
      : []),
  ]

  if (!isSuperUser) {
    return menus.filter(item => !item.admin)
  }

  return menus
}

/** 返回推荐页可用的分类标签。 */
export function getRecommendTabs(t: TextTranslator): NavMenuTabItem[] {
  return [
    { title: t('recommend.all'), icon: 'mdi-filmstrip-box-multiple', tab: t('recommend.all') },
    { title: t('recommend.categoryMovie'), icon: 'mdi-movie', tab: t('recommend.categoryMovie') },
    { title: t('recommend.categoryTV'), icon: 'mdi-television-classic', tab: t('recommend.categoryTV') },
    { title: t('recommend.categoryAnime'), icon: 'mdi-animation', tab: t('recommend.categoryAnime') },
    { title: t('recommend.categoryRankings'), icon: 'mdi-trophy', tab: t('recommend.categoryRankings') },
  ]
}

/** 返回系统设置页的配置标签。 */
export function getSettingTabs(t: TextTranslator): NavMenuTabItem[] {
  return [
    {
      title: t('settingTabs.system.title'),
      icon: 'mdi-server-network',
      tab: 'system',
      description: t('settingTabs.system.description'),
    },
    {
      title: t('settingTabs.directory.title'),
      icon: 'mdi-folder',
      tab: 'directory',
      description: t('settingTabs.directory.description'),
    },
    {
      title: t('settingTabs.rule.title'),
      icon: 'mdi-filter',
      tab: 'rule',
      description: t('settingTabs.rule.description'),
    },
    {
      title: t('settingTabs.search.title'),
      icon: 'mdi-magnify',
      tab: 'search',
      description: t('settingTabs.search.description'),
    },
    {
      title: t('settingTabs.subscribe.title'),
      icon: 'mdi-rss',
      tab: 'subscribe',
      description: t('settingTabs.subscribe.description'),
    },
    {
      title: t('settingTabs.notification.title'),
      icon: 'mdi-bell',
      tab: 'notification',
      description: t('settingTabs.notification.description'),
    },
  ]
}

/** 返回电影订阅页的业务标签。 */
export function getSubscribeMovieTabs(t: TextTranslator): NavMenuTabItem[] {
  const userStore = useUserStore()
  const tabs: NavMenuTabItem[] = [
    {
      title: t('subscribeTabs.movie.mysub'),
      tab: 'mysub',
      icon: 'mdi-bell-check',
    },
  ]
  if (userStore.superUser) {
    tabs.push({
      title: t('subscribeTabs.movie.share'),
      tab: 'share',
      icon: 'mdi-share-variant',
    })
  }
  return tabs
}

/** 返回电视剧订阅页的业务标签。 */
export function getSubscribeTvTabs(t: TextTranslator): NavMenuTabItem[] {
  const userStore = useUserStore()
  const tabs: NavMenuTabItem[] = [
    {
      title: t('subscribeTabs.tv.mysub'),
      tab: 'mysub',
      icon: 'mdi-bell-check',
    },
  ]
  if (userStore.superUser) {
    tabs.push({
      title: t('subscribeTabs.tv.share'),
      tab: 'share',
      icon: 'mdi-share-variant',
    })
  }
  return tabs
}

/** 返回插件管理页的业务标签。 */
export function getPluginTabs(t: TextTranslator): NavMenuTabItem[] {
  return [
    {
      title: t('pluginTabs.installed'),
      tab: 'installed',
      icon: 'mdi-apps',
    },
    {
      title: t('pluginTabs.market'),
      tab: 'market',
      icon: 'mdi-shopping',
    },
  ]
}

/** 返回站点管理页的业务标签。 */
export function getSiteTabs(t: TextTranslator): NavMenuTabItem[] {
  return [
    {
      title: t('siteTabs.list'),
      tab: 'list',
      icon: 'mdi-web',
    },
    {
      title: t('siteTabs.setting'),
      tab: 'setting',
      icon: 'mdi-cog-outline',
    },
  ]
}

export const DISCOVER_SOURCE_ICON_MAP: Record<string, string> = {
  themoviedb: 'mdi-movie-search-outline',
  douban: 'mdi-book-open-page-variant-outline',
  bangumi: 'mdi-calendar-star-outline',
  anilist: 'mdi-alpha-a-circle-outline',
  bilibili: 'mdi-television-play',
  tencentvideo: 'mdi-play-box-outline',
  mangguo: 'mdi-movie-open-play-outline',
}

/** 根据发现页来源前缀返回统一的线性导航图标。 */
export function getDiscoverSourceIcon(prefix?: string): string {
  if (!prefix) return 'mdi-compass-outline'
  return DISCOVER_SOURCE_ICON_MAP[prefix] ?? 'mdi-compass-outline'
}

/** 返回发现页的媒体来源标签。 */
export function getDiscoverTabs(t: TextTranslator): NavMenuTabItem[] {
  return [
    {
      title: t('discoverTabs.themoviedb'),
      tab: 'themoviedb',
      icon: DISCOVER_SOURCE_ICON_MAP.themoviedb,
    },
    {
      title: t('discoverTabs.douban'),
      tab: 'douban',
      icon: DISCOVER_SOURCE_ICON_MAP.douban,
    },
    {
      title: t('discoverTabs.bangumi'),
      tab: 'bangumi',
      icon: DISCOVER_SOURCE_ICON_MAP.bangumi,
    },
    {
      title: t('discoverTabs.anilist'),
      tab: 'anilist',
      icon: DISCOVER_SOURCE_ICON_MAP.anilist,
    },
  ]
}

/** 返回工作流页的业务标签。 */
export function getWorkflowTabs(t: TextTranslator): NavMenuTabItem[] {
  return [
    {
      title: t('workflowTabs.list'),
      tab: 'list',
      icon: 'mdi-workflow-outline',
    },
    {
      title: t('workflowTabs.share'),
      tab: 'share',
      icon: 'mdi-share-variant',
    },
  ]
}

/** 插件侧栏分组（与后端 get_sidebar_nav 的 section 一致） */
export type PluginSidebarSection = 'start' | 'discovery' | 'subscribe' | 'organize' | 'system'

/**
 * 将插件声明的 section 映射为与 getNavMenus 一致的已翻译 header（用于 NavMenu.header）
 */
export function pluginSidebarSectionToHeaderKey(section: string, t: TextTranslator): string {
  const map: Record<string, string> = {
    start: 'menu.start',
    discovery: 'menu.discovery',
    subscribe: 'menu.subscribe',
    organize: 'menu.organize',
    system: 'menu.system',
  }
  return t(map[section] ?? 'menu.system')
}
