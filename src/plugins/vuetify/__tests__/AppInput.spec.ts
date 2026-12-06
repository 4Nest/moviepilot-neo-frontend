import { defineComponent } from 'vue'
import { screen } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { describe, expect, it } from 'vitest'

describe('AppInput desktop stable details slot', () => {
  it('marks desktop inputs with focus hints as mp-stable-details without injecting extra alert nodes', async () => {
    const Harness = defineComponent({
      template: `
        <div>
          <VTextField label="带提示字段" hint="聚焦时展示提示" hide-details="auto" />
          <VTextarea label="多行提示字段" hint="每行一条规则" />
          <VTextField label="无提示字段" />
          <VTextField label="隐藏提示字段" hint="不应展开" hide-details />
          <VTextField label="常驻提示字段" hint="始终展示" persistent-hint />
        </div>
      `,
    })

    await renderWithProviders(Harness)

    const withHintRoot = screen.getByLabelText('带提示字段').closest('.v-input')
    const textareaRoot = screen.getByLabelText('多行提示字段').closest('.v-input')
    const withoutHintRoot = screen.getByLabelText('无提示字段').closest('.v-input')
    const hiddenRoot = screen.getByLabelText('隐藏提示字段').closest('.v-input')
    const persistentRoot = screen.getByLabelText('常驻提示字段').closest('.v-input')

    // 带聚焦 hint 且未显式 hide-details 的控件附加 mp-stable-details 稳定高度占位类，且失焦不提前插入空 role="alert"
    expect(withHintRoot?.classList.contains('mp-stable-details')).toBe(true)
    expect(withHintRoot?.querySelector('.v-input__details')).toBeNull()

    expect(textareaRoot?.classList.contains('mp-stable-details')).toBe(true)
    expect(textareaRoot?.querySelector('.v-input__details')).toBeNull()

    // 无 hint 的紧凑字段维持原样，不额外撑高
    expect(withoutHintRoot?.classList.contains('mp-stable-details')).toBe(false)
    expect(withoutHintRoot?.querySelector('.v-input__details')).toBeNull()

    // 显式 hide-details="true" 严格保持隐藏
    expect(hiddenRoot?.classList.contains('mp-stable-details')).toBe(false)
    expect(hiddenRoot?.querySelector('.v-input__details')).toBeNull()

    // 已常驻 persistent-hint 的字段本身已恒定占位，不重复标记
    expect(persistentRoot?.classList.contains('mp-stable-details')).toBe(false)
    expect(persistentRoot?.querySelector('.v-input__details')).not.toBeNull()
  })

  it('uses clean stacked mobile fields without injecting "-" placeholder into empty text inputs', async () => {
    const Harness = defineComponent({
      template: `
        <div>
          <VTextField label="服务地址" hint="填写后端地址" />
          <VSelect label="下载模式" :items="['自动', '手动']" />
        </div>
      `,
    })

    const originalWidth = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 390 })
    window.dispatchEvent(new Event('resize'))
    try {
      await renderWithProviders(Harness)
      const textInput = screen.getByLabelText('服务地址') as HTMLInputElement
      expect(textInput.placeholder).not.toBe('-')
      const selectInput = screen.getByLabelText('下载模式') as HTMLInputElement
      expect(selectInput.placeholder).toBe('请选择')
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: originalWidth })
      window.dispatchEvent(new Event('resize'))
    }
  })
})
