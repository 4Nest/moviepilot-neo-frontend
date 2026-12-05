import * as iconifyVue from '@iconify/vue'
import { aliases } from 'vuetify/iconsets/mdi'

// 内网/离线 NAS 环境禁止 Iconify 向 api.iconify.design 等外网回退拉取图标，全部图标走本地打包集
try {
  if (Object.prototype.hasOwnProperty.call(iconifyVue, '_api')) {
    iconifyVue._api?.setAPIModule?.('', {
      prepare: () => [],
      send: (_host, _params, callback) => {
        callback('abort', 404)
      },
    })
  }
} catch {
  // 兼容仅局部 mock `{ Icon }` 的单测环境
}

const alertTypeIcon = {
  success: 'mdi-check-circle-outline',
  info: 'mdi-information-outline',
  warning: 'mdi-alert-outline',
  error: 'mdi-alert-circle-outline',
}

const modifiedAliases = Object.assign(aliases, alertTypeIcon)

export const iconify = {
  component: (props: any) => h(iconifyVue.Icon, props),
}

export const icons = {
  defaultSet: 'iconify',
  mergedAliases: modifiedAliases,
  sets: {
    iconify,
  },
}
