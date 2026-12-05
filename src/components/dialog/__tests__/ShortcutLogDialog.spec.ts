import ShortcutLogDialog from '@/components/dialog/ShortcutLogDialog.vue'
import { screen } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { renderWithProviders } from '@tests/support/render'
import { defineComponent, h } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('ShortcutLogDialog', () => {
  it('按当前激活板块动态生成下载与新窗口链接，并支持板块切换实时同步', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    const user = userEvent.setup()

    const LoggingViewStub = defineComponent({
      name: 'LoggingView',
      emits: ['update:activeScope'],
      setup(_props, { emit }) {
        return () =>
          h('div', [
            h('button', { type: 'button', onClick: () => emit('update:activeScope', 'subscribe') }, '切到订阅板块'),
            h('button', { type: 'button', onClick: () => emit('update:activeScope', 'plugin:demo') }, '切到示例插件'),
          ])
      },
    })

    await renderWithProviders(ShortcutLogDialog, {
      props: { modelValue: true },
      global: { stubs: { LoggingView: LoggingViewStub, VDialogCloseBtn: true } },
    })

    // 网页模式使用共用可换行标题容器承载全部操作按钮，避免窄屏溢出裁切。
    const header = document.querySelector('.logging-dialog-header')
    expect(header?.querySelector('.logging-dialog-title')).not.toBeNull()
    expect(header?.querySelectorAll('.logging-dialog-title__actions > button.logging-dialog-action')).toHaveLength(2)

    // 默认 all 板块
    await user.click(await screen.findByRole('button', { name: '下载' }))
    await user.click(screen.getByRole('button', { name: '在新窗口中打开' }))

    // 切换到 subscribe 板块
    await user.click(screen.getByRole('button', { name: '切到订阅板块' }))
    expect(header?.textContent).toContain('订阅与追更')
    await user.click(screen.getByRole('button', { name: '下载' }))
    await user.click(screen.getByRole('button', { name: '在新窗口中打开' }))

    // 切换到具体插件 plugin:demo
    await user.click(screen.getByRole('button', { name: '切到示例插件' }))
    expect(header?.textContent).toContain('demo')
    await user.click(screen.getByRole('button', { name: '下载' }))
    await user.click(screen.getByRole('button', { name: '在新窗口中打开' }))

    expect(open.mock.calls).toEqual([
      [expect.stringMatching(/system\/logging\/download\/moviepilot$/), '_blank'],
      [expect.stringMatching(/system\/logging\?length=-1&scope=all$/), '_blank'],
      [expect.stringMatching(/system\/logging\/download\/scope:subscribe$/), '_blank'],
      [expect.stringMatching(/system\/logging\?length=-1&logfile=scopes\/subscribe\.log&scope=subscribe$/), '_blank'],
      [expect.stringMatching(/system\/logging\/download\/plugin:demo$/), '_blank'],
      [expect.stringMatching(/system\/logging\?length=-1&logfile=plugins\/demo\.log&scope=plugin:demo$/), '_blank'],
    ])
  })
})
