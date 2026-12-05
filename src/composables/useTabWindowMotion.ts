import { computed, ref, toValue, watch, type MaybeRefOrGetter, type Ref } from 'vue'

export type TabWindowMotionDirection = 'forward' | 'backward'

/**
 * 为 `.disable-tab-transition` 的 `VWindow` 提供首帧静默与切换方向语义类。
 * 首帧挂载保持 idle（避免与页面级 `useRouteEnterMotion` 双重叠加导致发暗），
 * 仅在真正切换标签时打上 `forward`/`backward` 语义类，由全局覆盖样式统一施加轻柔垂直微位移淡入（`--mp-tab-shift-x: 0px; --mp-tab-shift-y: 3px`）。
 */
export function useTabWindowMotion(activeTab: Ref<string>, orderedTabs: MaybeRefOrGetter<readonly string[]>) {
  const hasSwitched = ref(false)
  const direction = ref<TabWindowMotionDirection>('forward')

  watch(
    activeTab,
    (nextTab, prevTab) => {
      if (!nextTab || !prevTab || nextTab === prevTab) return

      const tabs = toValue(orderedTabs)
      const prevIndex = tabs.indexOf(prevTab)
      const nextIndex = tabs.indexOf(nextTab)

      if (prevIndex !== -1 && nextIndex !== -1) {
        direction.value = nextIndex >= prevIndex ? 'forward' : 'backward'
      } else {
        direction.value = 'forward'
      }

      hasSwitched.value = true
    },
    { flush: 'sync' },
  )

  const windowMotionClasses = computed(() => ({
    'mp-tab-window--idle': !hasSwitched.value,
    'mp-tab-window--forward': hasSwitched.value && direction.value === 'forward',
    'mp-tab-window--backward': hasSwitched.value && direction.value === 'backward',
  }))

  return {
    direction,
    hasSwitched,
    windowMotionClasses,
  }
}
