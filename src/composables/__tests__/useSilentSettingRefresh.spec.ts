import { useSilentSettingRefresh } from '@/composables/useSilentSettingRefresh'
import { flushPromises } from '@vue/test-utils'
import { renderWithProviders } from '@tests/support/render'
import { defineComponent, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  handler: undefined as ((context?: { silent?: boolean }) => Promise<void> | void) | undefined,
}))

vi.mock('@/composables/useKeepAliveRefresh', () => ({
  useKeepAliveRefresh: (handler: (context?: { silent?: boolean }) => Promise<void> | void) => {
    mocks.handler = handler
  },
}))

describe('useSilentSettingRefresh', () => {
  beforeEach(() => {
    mocks.handler = undefined
  })

  it('skips silent refresh while form is dirty and runs once clean or non-silent', async () => {
    const refresh = vi.fn()
    const dirty = ref(true)

    const Host = defineComponent({
      setup() {
        useSilentSettingRefresh(refresh, { isDirty: dirty })
        return () => null
      },
    })

    await renderWithProviders(Host)
    expect(mocks.handler).toBeTypeOf('function')

    // 脏态下静默刷新必须跳过，避免冲掉未保存修改
    await mocks.handler?.({ silent: true })
    await flushPromises()
    expect(refresh).not.toHaveBeenCalled()

    // 非静默刷新不受 isDirty 阻止
    await mocks.handler?.({ silent: false })
    expect(refresh).toHaveBeenCalledTimes(1)

    // 恢复干净态后静默刷新正常执行
    dirty.value = false
    await mocks.handler?.({ silent: true })
    expect(refresh).toHaveBeenCalledTimes(2)
  })
})
