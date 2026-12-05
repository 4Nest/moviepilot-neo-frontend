import PreferencesSettingsStep from '@/views/setup/PreferencesSettingsStep.vue'
import { fireEvent, screen } from '@testing-library/vue'
import { renderWithProviders } from '@tests/support/render'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  apiGet: vi.fn(),
  updatePreferences: vi.fn(),
}))

vi.mock('@/api', () => ({
  default: {
    get: (...args: unknown[]) => mocks.apiGet(...args),
  },
}))

vi.mock('@/composables/useSetupWizard', () => ({
  useSetupWizard: () => ({
    updatePreferences: mocks.updatePreferences,
  }),
}))

describe('PreferencesSettingsStep rule sequence generation', () => {
  beforeEach(() => {
    mocks.apiGet.mockReset().mockResolvedValue({ success: true, data: { value: [] } })
    mocks.updatePreferences.mockReset()
  })

  it('drops empty clauses for free-priority preset when both Dolby and Blu-ray exclusions are disabled', async () => {
    await renderWithProviders(PreferencesSettingsStep)

    // 选择「免费优先」预设
    await fireEvent.click(await screen.findByRole('button', { name: /免费优先/ }))
    const initialRules = mocks.updatePreferences.mock.calls.at(-1)?.[1] as Array<{ rule_string: string }>
    expect(initialRules[0]?.rule_string).toBe(
      'SPECSUB & FREE & !BLU & !DOLBY > CNSUB & FREE & !BLU & !DOLBY > FREE & !BLU & !DOLBY > !BLU & !DOLBY',
    )

    // 关闭「排除杜比视界」与「排除蓝光原盘」，末项 !BLU & !DOLBY 应整体剔除不残留孤立子句
    const switches = screen.getAllByRole('checkbox')
    expect(switches).toHaveLength(2)
    await fireEvent.click(switches[0])
    await fireEvent.click(switches[1])

    const finalRules = mocks.updatePreferences.mock.calls.at(-1)?.[1] as Array<{ rule_string: string }>
    expect(finalRules[0]?.rule_string).toBe('SPECSUB & FREE > CNSUB & FREE > FREE')
    expect(finalRules[0]?.rule_string).not.toContain('!BLU')
    expect(finalRules[0]?.rule_string).not.toContain('!DOLBY')
  })
})
