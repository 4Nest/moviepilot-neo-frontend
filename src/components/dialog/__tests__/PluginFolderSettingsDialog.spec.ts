import DialogCloseBtn from '@/@core/components/DialogCloseBtn.vue'
import PluginFolderSettingsDialog from '@/components/dialog/PluginFolderSettingsDialog.vue'
import { fireEvent, screen } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { describe, expect, it, vi } from 'vitest'

describe('PluginFolderSettingsDialog', () => {
  it('renders localized action buttons and emits save with merged folder config', async () => {
    const onSave = vi.fn()
    await renderWithProviders(PluginFolderSettingsDialog, {
      global: {
        components: {
          VDialogCloseBtn: DialogCloseBtn,
        },
      },
      props: {
        folderConfig: {
          color: 'info',
          icon: 'mdi-folder-star',
          plugins: ['DemoPlugin'],
          showIcon: true,
        },
        modelValue: true,
        onSave,
      },
    })

    expect(screen.getByText('文件夹外观设置')).toBeInTheDocument()
    const saveButton = screen.getByRole('button', { name: '保存' })
    expect(saveButton).toBeInTheDocument()

    await fireEvent.click(saveButton)

    expect(onSave).toHaveBeenCalledOnce()
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        color: 'info',
        icon: 'mdi-folder-star',
        plugins: ['DemoPlugin'],
        showIcon: true,
      }),
    )
  })
})
