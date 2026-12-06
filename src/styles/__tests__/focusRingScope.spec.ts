import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cwd } from 'node:process'
import { describe, expect, it } from 'vitest'

describe('global focus-visible ring scope', () => {
  it('excludes negative tabindex, expansion titles, canvas nodes/edges, scrollbars and overlay containers from square outer outlines', () => {
    const commonStyles = readFileSync(resolve(cwd(), 'src/styles/common.scss'), 'utf8')

    expect(commonStyles).not.toContain(':is(a, button, summary, [tabindex]):focus-visible')
    expect(commonStyles).toContain("[tabindex^='-']")
    expect(commonStyles).toMatch(/button:not\([^)]*\.v-expansion-panel-title[^)]*\)/)
    expect(commonStyles).toMatch(
      /\[tabindex\]:not\([\s\S]*?\.vue-flow__node[\s\S]*?\.vue-flow__edge[\s\S]*?\.ps__thumb-x[\s\S]*?\.ps__thumb-y[\s\S]*?\)/,
    )
    expect(commonStyles).toMatch(
      /\.v-expansion-panel-title:focus-visible\s*\{[\s\S]*?outline-offset:\s*-2px;[\s\S]*?\}/,
    )
    expect(commonStyles).toMatch(
      /\.v-overlay__content:focus,\s*\.v-overlay__content:focus-visible,[\s\S]*?\.vue-flow__node:focus-visible,\s*\.vue-flow__edge:focus-visible,\s*\.ps__thumb-x:focus-visible,\s*\.ps__thumb-y:focus-visible,\s*\.progressive-card-grid:focus-visible,\s*\.slider-content:focus-visible\s*\{\s*outline: none;\s*\}/,
    )
  })

  it('keeps VSwitch dirty thumb and loader readable under light/white primary colors', () => {
    const commonStyles = readFileSync(resolve(cwd(), 'src/styles/common.scss'), 'utf8')

    expect(commonStyles).toMatch(
      /\.v-selection-control--dirty\s+\.v-switch__thumb\s*\{[\s\S]*?background-color:\s*rgb\(var\(--v-theme-on-primary\)\)\s*!important;/,
    )
    expect(commonStyles).toMatch(
      /\.v-switch__loader\s+\.v-progress-circular\s*\{[\s\S]*?color:\s*#363b4c\s*!important;/,
    )
    expect(commonStyles).toMatch(
      /\.v-selection-control--dirty\s+\.v-switch__loader\s+\.v-progress-circular\s*\{[\s\S]*?color:\s*rgb\(var\(--v-theme-primary\)\)\s*!important;/,
    )
  })

  it('keeps tabbed dialog body flexible and avoids matching local segmented tabs inside generic dialog bodies', () => {
    const commonStyles = readFileSync(resolve(cwd(), 'src/styles/common.scss'), 'utf8')

    expect(commonStyles).toMatch(
      /@media\s*\(width\s*>=\s*600px\)\s*\{\s*\.mp-tabbed-dialog__body\s*\{[\s\S]*?flex:\s*1 1 auto;[\s\S]*?min-block-size:\s*0;/,
    )
    expect(commonStyles).not.toMatch(/\.mp-tabbed-dialog__body\s*\{[^}]*flex:\s*0 0 auto;/)
    expect(commonStyles).not.toMatch(/\.mp-dialog-body:has\(\.v-tabs--horizontal\)\s*\{/)
    expect(commonStyles).toMatch(
      /\.mp-dialog-body:not\(\.mp-tabbed-dialog__body\):has\(\.v-tabs--horizontal:not\(\.v-tabs-pill,\s*\.mp-segmented-tabs\)\)/,
    )
  })

  it('keeps tooltip/snackbar contrast independent from on-primary and applies non-zero global tooltip openDelay', () => {
    const vuetifyVars = readFileSync(resolve(cwd(), 'src/@core/scss/libs/vuetify/_variables.scss'), 'utf8')
    const defaultsSrc = readFileSync(resolve(cwd(), 'src/plugins/vuetify/defaults.ts'), 'utf8')

    expect(vuetifyVars).not.toMatch(/\$tooltip-text-color:\s*rgb\(var\(--v-theme-on-primary\)\)/)
    expect(vuetifyVars).not.toMatch(/\$snackbar-color:\s*rgb\(var\(--v-theme-on-primary\)\)/)
    expect(defaultsSrc).toMatch(/VTooltip:\s*\{[\s\S]*?openDelay:\s*[1-9]\d*/)
  })
})
