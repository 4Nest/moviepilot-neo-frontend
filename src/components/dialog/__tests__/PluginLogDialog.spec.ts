import type { Plugin } from '@/api/types'
import PluginLogDialog from '@/components/dialog/PluginLogDialog.vue'
import { screen } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { renderWithProviders } from '@tests/support/render'
import { defineComponent, h } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'

const plugin: Plugin = {
  id: 'MyPlugin',
  plugin_name: '示例插件',
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('PluginLogDialog', () => {
  it('传入固定 plugin:<id> scope 与兼容 logfile，并通过标题栏打开标准插件日志下载与新窗口链接', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    const user = userEvent.setup()

    const LoggingViewStub = defineComponent({
      name: 'LoggingView',
      props: {
        scope: String,
        logfile: String,
      },
      setup(props) {
        return () => h('div', { 'data-testid': 'plugin-logging-props' }, `${props.scope}|${props.logfile}`)
      },
    })

    await renderWithProviders(PluginLogDialog, {
      props: { plugin },
      global: { stubs: { LoggingView: LoggingViewStub, VDialogCloseBtn: true } },
    })

    const header = document.querySelector('.logging-dialog-header')
    expect(header?.querySelector('.logging-dialog-title')).not.toBeNull()
    expect(header?.textContent).toContain('示例插件')
    expect(header?.querySelectorAll('.logging-dialog-title__actions > button.logging-dialog-action')).toHaveLength(2)
    expect(await screen.findByTestId('plugin-logging-props')).toHaveTextContent('plugin:myplugin|plugins/myplugin.log')

    await user.click(screen.getByRole('button', { name: '下载' }))
    await user.click(screen.getByRole('button', { name: '在新窗口中打开' }))

    expect(open.mock.calls).toEqual([
      [expect.stringMatching(/system\/logging\/download\/plugin:myplugin$/), '_blank'],
      [
        expect.stringMatching(/system\/logging\?length=-1&logfile=plugins\/myplugin\.log&scope=plugin:myplugin$/),
        '_blank',
      ],
    ])
  })
})
