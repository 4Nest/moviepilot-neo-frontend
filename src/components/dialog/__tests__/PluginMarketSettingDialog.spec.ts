import { readFileSync } from 'node:fs'
import { cwd } from 'node:process'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const dialogSource = readFileSync(resolve(cwd(), 'src/components/dialog/PluginMarketSettingDialog.vue'), 'utf8')

function getStyleRule(selector: string) {
  const ruleStart = dialogSource.indexOf(`${selector} {`)
  const ruleEnd = dialogSource.indexOf('\n}', ruleStart)

  expect(ruleStart).toBeGreaterThanOrEqual(0)
  expect(ruleEnd).toBeGreaterThan(ruleStart)

  return dialogSource.slice(ruleStart, ruleEnd)
}

describe('PluginMarketSettingDialog theme surfaces', () => {
  it('uses Quiet Workbench primitives for the view switch, list, textarea, and inline notes', () => {
    expect(dialogSource).toContain('mp-segmented plugin-market-mode-switch')
    expect(dialogSource).toContain('mp-segmented__btn plugin-market-mode-button')
    expect(dialogSource).toContain('plugin-market-list-wrap mp-well')
    expect(dialogSource).toContain('<VTextarea')
    expect(dialogSource).not.toContain('<textarea')
    expect(dialogSource).toContain('mp-inline-note mp-inline-note--error')
    expect(dialogSource).toContain('mp-inline-note mp-inline-note--warning')
    expect(getStyleRule('.plugin-market-textarea-field')).toContain('background-color: var(--mp-surface-recessed)')
  })

  it('uses plugin-source wording instead of exposing the Wiki implementation detail', () => {
    expect(dialogSource).toContain("t('dialog.pluginMarketSetting.syncSources')")
    expect(dialogSource).not.toContain("t('dialog.pluginMarketSetting.syncWiki')")
  })
})
