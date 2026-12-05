import noImageDark from '@images/no-image-dark.svg'
import noImageLight from '@images/no-image-light.svg'
import { computed } from 'vue'
import { useTheme } from 'vuetify'

export { noImageDark, noImageLight }

/**
 * 按当前 Vuetify 亮/暗主题响应式返回对应的缺图占位海报资源。
 * 切换主题时无需刷新页面，所有海报与横幅占位图即时同步。
 */
export function useFallbackImage() {
  const theme = useTheme()
  const isDarkTheme = computed(() => Boolean(theme.current.value.dark))
  const fallbackImage = computed(() => (isDarkTheme.value ? noImageDark : noImageLight))

  return {
    fallbackImage,
    isDarkTheme,
  }
}
