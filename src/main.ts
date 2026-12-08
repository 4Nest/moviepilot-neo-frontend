// 1. 配置与兼容性（图标集在首屏挂载前同步注册，避免离线/内网环境触发外链回退）
import '@/@core/utils/compatibility'
import '@/@iconify/icons-bundle'
import '@/plugins/webfontloader'

// 2. 核心插件和 UI 框架
import { createApp, defineAsyncComponent } from 'vue'
import vuetify from '@/plugins/vuetify'
import router from '@/router'
import pinia from '@/stores/index'

// 3. 全局组件
import App from '@/App.vue'
import { PerfectScrollbarPlugin } from 'vue3-perfect-scrollbar'

// 4. 其他插件和功能模块
import Toast, { type PluginOptions } from 'vue-toastification'
import ConfirmDialog from '@/composables/useConfirm'
import { configureApexChartsTheme } from '@/utils/apexCharts'
import { initializeServiceWorker } from '@/composables/useVersionChecker'
import { shouldSuppressNavigationErrorToast } from '@/utils/requestOptimizer'

// 5. 注册自定义组件
import DialogCloseBtn from '@/@core/components/DialogCloseBtn.vue'
import ScrollToTopBtn from '@/@core/components/ScrollToTopBtn.vue'
import PageContentTitle from './@core/components/PageContentTitle.vue'

// 6. 样式文件 - 合并为单一导入
import '@/styles/main.scss'
import { installPluginStyleGuard } from '@/utils/pluginStyleGuard'

installPluginStyleGuard()

// 7. 状态恢复插件
import stateRestorePlugin from '@/plugins/stateRestore'

function runWhenBrowserIdle(callback: () => void, timeout = 1500) {
  const requestIdle = globalThis.requestIdleCallback
  if (requestIdle) {
    requestIdle(callback, { timeout })
    return
  }

  globalThis.setTimeout(callback, 0)
}

let remoteComponentsInitialized = false
let remoteComponentsLoadingPromise: Promise<void> | null = null

function loadRemoteComponentsAfterLogin(): Promise<void> {
  if (remoteComponentsInitialized) return Promise.resolve()
  if (remoteComponentsLoadingPromise) return remoteComponentsLoadingPromise

  remoteComponentsLoadingPromise = import('./utils/federationLoader')
    .then(({ loadRemoteComponents }) => loadRemoteComponents())
    .then(() => {
      remoteComponentsInitialized = true
    })
    .catch(error => {
      // 首次加载失败时不永久锁死，保留重试机会
      remoteComponentsInitialized = false
      console.error('Failed to load remote components', error)
    })
    .finally(() => {
      remoteComponentsLoadingPromise = null
    })

  return remoteComponentsLoadingPromise
}

const AsyncAceEditor = defineAsyncComponent(async () => {
  await import('./ace-config')
  return (await import('vue3-ace-editor')).VAceEditor
})

const AsyncApexChart = defineAsyncComponent(async () => {
  const component = (await import('vue3-apexcharts')).default
  const themeName = document.documentElement.getAttribute('data-theme') || localStorage.getItem('theme') || 'light'
  configureApexChartsTheme(themeName)
  return component
})

const AsyncCronVuetify = defineAsyncComponent(async () => {
  return (await import('@vue-js-cron/vuetify')).CronVuetify
})

const AsyncCronField = defineAsyncComponent(async () => {
  return (await import('./components/field/CronField.vue')).default
})

const AsyncPathField = defineAsyncComponent(async () => {
  return (await import('./components/field/PathField.vue')).default
})

// 创建Vue实例
const app = createApp(App)

// 1. 注册pinia
app.use(pinia)

// 2. 注册 UI 框架
app.use(vuetify)

// 3. 注册路由
app.use(router)

// 4. 注册状态恢复插件
app.use(stateRestorePlugin)

// 5. 注册全局组件
app
  .component('VAceEditor', AsyncAceEditor)
  .component('VApexChart', AsyncApexChart)
  .component('VCronVuetify', AsyncCronVuetify)
  .component('VDialogCloseBtn', DialogCloseBtn)
  .component('VScrollToTopBtn', ScrollToTopBtn)
  .component('VCronField', AsyncCronField)
  .component('VPathField', AsyncPathField)
  .component('VPageContentTitle', PageContentTitle)

const toastOptions: PluginOptions = {
  position: 'bottom-right' as PluginOptions['position'],
  hideProgressBar: true,
  filterBeforeCreate: toast => {
    if (shouldSuppressNavigationErrorToast(toast)) return false
    return toast
  },
}

// 6. 注册其他插件
app.use(PerfectScrollbarPlugin).use(Toast, toastOptions).use(ConfirmDialog)

// UI 通知依赖安装完成后立即绑定更新监听并启动唯一的 Service Worker 注册。
void initializeServiceWorker()

app.mount('#app')

// 插件远程入口只在登录后有用，延后初始化可以减少未登录首屏请求和解析成本；
// 若首次加载因网络或服务重启失败，后续路由切换仍可自动重试。
router.isReady().then(() => {
  const loadIfAuthenticated = () => {
    if (!remoteComponentsInitialized && !remoteComponentsLoadingPromise && pinia.state.value.auth?.token) {
      runWhenBrowserIdle(() => {
        void loadRemoteComponentsAfterLogin()
      })
    }
  }

  loadIfAuthenticated()
  router.afterEach(loadIfAuthenticated)
})
