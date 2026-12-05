/**
 * plugins/webfontloader.ts
 *
 * 默认关闭 Google Fonts 外网加载，避免内网/离线 NAS 环境首屏大量字体外链报错；
 * 如确需使用在线 Google Fonts，可通过环境变量 VITE_ENABLE_GOOGLE_FONTS=true 显式开启。
 */

;(async function loadFonts() {
  if (import.meta.env.VITE_ENABLE_GOOGLE_FONTS !== 'true') {
    return
  }

  try {
    const webFontLoader = await import(/* webpackChunkName: "webfontloader" */ 'webfontloader')

    webFontLoader.load({
      google: {
        families: ['Inter:100,200,300,400,500,600,700&display=swap', 'Noto+Sans+SC:400,500,700&display=swap'],
      },
    })
  } catch {
    // 离线或受限网络下静默回退至系统字体栈
  }
})()
