import { nextTick } from 'vue'
import { createRouter, createWebHashHistory, type Router } from 'vue-router'
import { configureNProgress } from '@/api/nprogress'
import { useAuthStore, useUserStore } from '@/stores'
import { setNavigatingState as setRequestNavigatingState } from '@/utils/requestOptimizer'

const SUBSCRIBE_USER_EXACT_PATHS: Record<string, true> = {
  '/recommend': true,
  '/discover': true,
  '/subscribe/movie': true,
  '/subscribe/tv': true,
  '/media': true,
  '/person': true,
}

const SUBSCRIBE_USER_PREFIX_PATHS = ['/browse/', '/credits/']

/** 判断路径是否允许普通订阅用户访问。 */
export function isAllowedSubscribeUserPath(path: string): boolean {
  const normalized = (path || '').replace(/\/$/, '') || '/'
  if (SUBSCRIBE_USER_EXACT_PATHS[normalized]) return true
  return SUBSCRIBE_USER_PREFIX_PATHS.some(prefix => path.startsWith(prefix))
}
// Nprogress
configureNProgress()

/** 计算路由切换后的滚动目标；同页 keep-alive 仅变更 query（如切换 ?tab=）时不强行跨帧回顶。 */
export function resolveRouterScrollBehavior(to: any, from: any, savedPosition: any) {
  if (to.meta?.keepAlive && savedPosition) return savedPosition
  if (from?.path && to.path === from.path && to.meta?.keepAlive && !to.meta?.keepAliveByFullPath && !to.hash) {
    return false
  }
  return { top: 0 }
}

// Router
const router = createRouter({
  history: createWebHashHistory(import.meta.env.BASE_URL),
  scrollBehavior: resolveRouterScrollBehavior,
  routes: [
    {
      path: '/',
      redirect: () => {
        const authStore = useAuthStore()
        const userStore = useUserStore()
        if (!authStore.token?.trim()) return '/login'
        return userStore.superUser ? '/dashboard' : '/recommend'
      },
    },
    {
      path: '/',
      component: () => import('../layouts/default.vue'),
      children: [
        {
          path: '/dashboard',
          component: () => import('../pages/dashboard.vue'),
          meta: {
            keepAlive: true,
            requiresAuth: true,
          },
        },
        {
          path: '/recommend',
          component: () => import('../pages/recommend.vue'),
          meta: {
            keepAlive: true,
            requiresAuth: true,
            contentWidth: 'wide',
          },
        },
        {
          path: '/discover',
          component: () => import('../pages/discover.vue'),
          meta: {
            keepAlive: true,
            requiresAuth: true,
            contentWidth: 'wide',
          },
        },
        {
          path: '/resource',
          component: () => import('../pages/resource.vue'),
          meta: {
            keepAlive: true,
            requiresAuth: true,
            contentWidth: 'wide',
          },
        },
        {
          path: '/subscribe/movie',
          component: () => import('../pages/subscribe.vue'),
          meta: {
            keepAlive: true,
            keepAliveKey: 'subscribe-movie',
            requiresAuth: true,
            subType: '电影',
            contentWidth: 'wide',
          },
        },
        {
          path: '/subscribe/tv',
          component: () => import('../pages/subscribe.vue'),
          meta: {
            keepAlive: true,
            keepAliveKey: 'subscribe-tv',
            requiresAuth: true,
            subType: '电视剧',
            contentWidth: 'wide',
          },
        },
        {
          path: '/subscribe-share',
          component: () => import('../pages/subscribe-share.vue'),
          meta: {
            requiresAuth: true,
            contentWidth: 'wide',
          },
        },
        {
          path: '/workflow',
          component: () => import('../pages/workflow.vue'),
          meta: {
            keepAlive: true,
            requiresAuth: true,
            contentWidth: 'wide',
          },
        },
        {
          path: '/downloading',
          component: () => import('../pages/downloading.vue'),
          meta: {
            keepAlive: true,
            requiresAuth: true,
          },
        },
        {
          path: '/history',
          component: () => import('../pages/history.vue'),
          meta: {
            keepAlive: true,
            requiresAuth: true,
            hideFooter: true,
            contentWidth: 'wide',
          },
        },
        {
          path: '/site',
          component: () => import('../pages/site.vue'),
          meta: {
            keepAlive: true,
            requiresAuth: true,
          },
        },
        {
          path: '/profile',
          component: () => import('../pages/profile.vue'),
          meta: {
            keepAlive: true,
            requiresAuth: true,
          },
        },
        {
          path: '/plugins',
          component: () => import('../pages/plugin.vue'),
          meta: {
            keepAlive: true,
            requiresAuth: true,
          },
        },
        {
          path: '/plugin-app/:pluginId/:navKey?',
          name: 'plugin-app',
          component: () => import('../pages/plugin-app.vue'),
          meta: {
            keepAlive: true,
            requiresAuth: true,
          },
        },
        {
          path: '/setting',
          component: () => import('../pages/setting.vue'),
          meta: {
            keepAlive: true,
            requiresAuth: true,
          },
        },
        {
          path: '/browse/:paths+',
          component: () => import('../pages/browse.vue'),
          props: true,
          meta: {
            keepAlive: true,
            keepAliveByFullPath: true,
            requiresAuth: true,
            contentWidth: 'wide',
          },
        },
        {
          path: '/credits/:paths+',
          component: () => import('../pages/credits.vue'),
          props: true,
          meta: {
            requiresAuth: true,
            contentWidth: 'wide',
          },
        },
        {
          path: '/person',
          component: () => import('../pages/person.vue'),
          props: true,
          meta: {
            requiresAuth: true,
            contentWidth: 'focused',
          },
        },
        {
          path: '/media',
          component: () => import('../pages/media.vue'),
          meta: {
            requiresAuth: true,
            contentWidth: 'focused',
          },
        },
        {
          path: '/filemanager',
          component: () => import('../pages/filemanager.vue'),
          meta: {
            keepAlive: true,
            requiresAuth: true,
            hideFooter: true,
            contentWidth: 'wide',
          },
        },
        {
          path: '/apps',
          component: () => import('../pages/appcenter.vue'),
          meta: {
            keepAlive: true,
            requiresAuth: true,
          },
        },
      ],
    },
    {
      path: '/',
      component: () => import('../layouts/blank.vue'),
      children: [
        {
          path: 'login',
          component: () => import('../pages/login.vue'),
        },
        {
          path: 'setup-wizard',
          component: () => import('../pages/setup.vue'),
          meta: {
            requiresAuth: true,
          },
        },
        {
          path: '/:pathMatch(.*)*',
          component: () => import('../pages/[...all].vue'),
        },
      ],
    },
  ],
})

let navigationResetTimer: ReturnType<typeof setTimeout> | null = null

function clearNavigationResetTimer() {
  if (navigationResetTimer !== null) {
    clearTimeout(navigationResetTimer)
    navigationResetTimer = null
  }
}

function scheduleNavigationStateReset() {
  clearNavigationResetTimer()
  void nextTick(() => {
    clearNavigationResetTimer()
    navigationResetTimer = setTimeout(() => {
      navigationResetTimer = null
      setRequestNavigatingState(false)
    }, 0)
  })
}

/** 为指定路由器注册鉴权与请求中断状态守卫。 */
export function attachRouterNavigationGuards(targetRouter: Router) {
  targetRouter.beforeEach(async (to: any, from: any, next: any) => {
    clearNavigationResetTimer()

    // 仅在切换页面路径时中断在途请求，避免同页面清理地址栏参数时误杀当前页的异步加载
    if (!from?.matched?.length || to.path !== from.path) {
      setRequestNavigatingState(true)
    }

    // 认证与用户 Store
    const authStore = useAuthStore()
    const userStore = useUserStore()
    // 登录页的实验参数不是登录后可恢复的业务目标。
    if (to.path !== '/login') authStore.originalPath = to.fullPath
    const isAuthenticated = Boolean(authStore.token && authStore.token.trim())

    if (to.meta.requiresAuth && !isAuthenticated) {
      // 用户未登录，重定向到登录页
      clearNavigationResetTimer()
      setRequestNavigatingState(false)
      next('/login')
    } else if (
      isAuthenticated &&
      !userStore.superUser &&
      to.path !== '/login' &&
      !isAllowedSubscribeUserPath(to.path)
    ) {
      clearNavigationResetTimer()
      setRequestNavigatingState(false)
      next('/recommend')
    } else {
      next()
    }
  })

  // 路由导航完成后通过 nextTick 结合短宏任务归位，防止连跳时旧定时器提前清空新导航状态
  targetRouter.afterEach(() => {
    scheduleNavigationStateReset()
  })

  targetRouter.onError(() => {
    scheduleNavigationStateReset()
  })
}

attachRouterNavigationGuards(router)

// 导出默认对象
export default router
