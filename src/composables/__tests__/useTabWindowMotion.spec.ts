import { useTabWindowMotion } from '@/composables/useTabWindowMotion'
import { ref } from 'vue'
import { describe, expect, it } from 'vitest'

describe('useTabWindowMotion', () => {
  it('stays idle on initial mount and tracks forward/backward direction on tab changes', () => {
    const activeTab = ref('system')
    const { direction, hasSwitched, windowMotionClasses } = useTabWindowMotion(activeTab, [
      'system',
      'directory',
      'site',
      'rule',
    ])

    expect(hasSwitched.value).toBe(false)
    expect(windowMotionClasses.value).toEqual({
      'mp-tab-window--idle': true,
      'mp-tab-window--forward': false,
      'mp-tab-window--backward': false,
    })

    activeTab.value = 'directory'
    expect(hasSwitched.value).toBe(true)
    expect(direction.value).toBe('forward')
    expect(windowMotionClasses.value).toEqual({
      'mp-tab-window--idle': false,
      'mp-tab-window--forward': true,
      'mp-tab-window--backward': false,
    })

    activeTab.value = 'system'
    expect(direction.value).toBe('backward')
    expect(windowMotionClasses.value).toEqual({
      'mp-tab-window--idle': false,
      'mp-tab-window--forward': false,
      'mp-tab-window--backward': true,
    })
  })
})
